import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { svgToImageData, calculateError } from './imageUtils';

export class IterativeTraceOptimizer implements SvgOptimizer {
    private currentError: number | null = null;
    private savedPaths: string[] = [];
    private width = 0;
    private height = 0;

    async step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {
        this.width = targetWidth;
        this.height = targetHeight;

        const colorTolerance = options.colorTolerance ?? 30;
        const simplification = options.simplificationTolerance ?? 2.0;
        const minArea = options.minArea ?? 50;

        if (!currentSvg || this.currentError === null) {
            this.savedPaths = [];
            const avgColor = this.getAverageColor(targetData.data);
            const bgPath = `<rect width="100%" height="100%" fill="rgb(${avgColor.r},${avgColor.g},${avgColor.b})" />`;
            this.savedPaths.push(bgPath);
            const initSvg = this.renderSvg(this.savedPaths);
            const initImg = await svgToImageData(initSvg, targetWidth, targetHeight);
            this.currentError = calculateError(targetData, initImg);
            return { svg: initSvg, isFinished: false };
        }

        const currentImg = await svgToImageData(currentSvg, targetWidth, targetHeight);

        // Find the worst pixel by sampling a grid
        let bestError = 0;
        let bestPx = { x: -1, y: -1, r: 0, g: 0, b: 0 };

        // Grid scan to find max error
        const stepSize = 4;
        let maxPossibleError = 0;

        for (let y = 0; y < targetHeight; y += stepSize) {
            for (let x = 0; x < targetWidth; x += stepSize) {
                const idx = (y * targetWidth + x) * 4;
                const tr = targetData.data[idx];
                const tg = targetData.data[idx + 1];
                const tb = targetData.data[idx + 2];
                const ta = targetData.data[idx + 3];

                const cr = currentImg.data[idx];
                const cg = currentImg.data[idx + 1];
                const cb = currentImg.data[idx + 2];
                const ca = currentImg.data[idx + 3];

                // Calculate error including alpha differences
                let dist = 0;

                if (ta < 128 && ca < 128) {
                    continue; // Both transparent, no error
                } else if (ta < 128) {
                    // Target is transparent but current is not
                    dist = ca;
                } else if (ca < 128) {
                    // Target is solid but current is transparent
                    dist = ta;
                } else {
                    // Both solid, compare colors
                    dist = Math.abs(tr - cr) + Math.abs(tg - cg) + Math.abs(tb - cb);
                }

                if (dist > maxPossibleError) {
                    maxPossibleError = dist;
                }

                if (dist > bestError && ta >= 128) { // Only pick seed points that are solid in target
                    bestError = dist;
                    bestPx = { x, y, r: tr, g: tg, b: tb };
                }
            }
        }

        // If error is low, the image is matching well
        if (maxPossibleError < 20 || bestPx.x === -1) {
            return { svg: currentSvg, isFinished: true };
        }

        // 1. Flood fill to find the blob of this color
        const contour = this.traceContourBlobs(targetData, bestPx, colorTolerance);

        let candidatePaths = [...this.savedPaths];

        // 2. Filter tiny noises
        if (contour.length < 3) {
            this.addFallbackDot(candidatePaths, bestPx);
        } else {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const p of contour) {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
            }
            const area = (maxX - minX) * (maxY - minY);

            if (area < minArea) {
                this.addFallbackDot(candidatePaths, bestPx);
            } else {
                // 3. Simplify polygon using Ramer-Douglas-Peucker
                const simplified = this.simplifyClosedContour(contour, simplification);

                if (simplified.length >= 3) {
                    const pathStr = this.pointsToSvgPath(simplified, bestPx);
                    candidatePaths.push(pathStr);
                } else {
                    this.addFallbackDot(candidatePaths, bestPx);
                }
            }
        }

        // 4. Test fitness
        const candidateSvg = this.renderSvg(candidatePaths);
        const candidateRendered = await svgToImageData(candidateSvg, targetWidth, targetHeight);
        const candidateError = calculateError(targetData, candidateRendered);

        if (candidateError < this.currentError) {
            this.currentError = candidateError;
            this.savedPaths = candidatePaths;
            return { svg: candidateSvg, isFinished: false };
        } else {
            // Unlikely to reject, but if we do, add a generic dot to avoid infinite loops on this bad pixel
            // AND ensure we actually improve, otherwise we get stuck picking the same bad pixel forever
            const fallbackPaths = [...this.savedPaths];
            this.addFallbackDot(fallbackPaths, bestPx);
            const fallbackSvg = this.renderSvg(fallbackPaths);
            const fallbackRendered = await svgToImageData(fallbackSvg, targetWidth, targetHeight);
            const fallbackError = calculateError(targetData, fallbackRendered);

            if (fallbackError < this.currentError) {
                this.currentError = fallbackError;
                this.savedPaths = fallbackPaths;
                return { svg: fallbackSvg, isFinished: false };
            }

            // Still worse? Force a tiny dot with slight randomness so we don't get stuck in a rut
            const forcedPaths = [...this.savedPaths];
            // slightly perturb color and position
            const rx = bestPx.x + (Math.random() * 4 - 2);
            const ry = bestPx.y + (Math.random() * 4 - 2);
            forcedPaths.push(`<circle cx="${rx}" cy="${ry}" r="3" fill="rgb(${bestPx.r},${bestPx.g},${bestPx.b})" opacity="0.8" />`);
            const forcedSvg = this.renderSvg(forcedPaths);
            const forcedRendered = await svgToImageData(forcedSvg, targetWidth, targetHeight);
            const forcedError = calculateError(targetData, forcedRendered);

            // Accept it anyway if it is 'close enough' to prevent total lockup, unless it makes it WAY worse
            if (forcedError - this.currentError < 500) {
                this.currentError = forcedError;
                this.savedPaths = forcedPaths;
                return { svg: forcedSvg, isFinished: false };
            }
        }

        // If literally nothing improves it, maybe try another spot instead of halting entirely
        // Adding a completely random dot far away
        const escapePaths = [...this.savedPaths];
        const ex = Math.floor(Math.random() * targetWidth);
        const ey = Math.floor(Math.random() * targetHeight);
        const ei = (ey * targetWidth + ex) * 4;
        const er = targetData.data[ei];
        const eg = targetData.data[ei + 1];
        const eb = targetData.data[ei + 2];
        const ea = targetData.data[ei + 3];
        if (ea > 128) {
            escapePaths.push(`<circle cx="${ex}" cy="${ey}" r="5" fill="rgb(${er},${eg},${eb})" opacity="0.5" />`);
            const escSvg = this.renderSvg(escapePaths);
            const escRendered = await svgToImageData(escSvg, targetWidth, targetHeight);
            this.currentError = calculateError(targetData, escRendered);
            this.savedPaths = escapePaths;
            return { svg: escSvg, isFinished: false };
        }

        return { svg: currentSvg, isFinished: false }; // Don't give up fully, try again next tick
    }

    private addFallbackDot(paths: string[], px: { x: number, y: number, r: number, g: number, b: number }) {
        // slightly larger fallback dot so it actually covers the bad pixel
        paths.push(`<circle cx="${px.x}" cy="${px.y}" r="3" fill="rgb(${px.r},${px.g},${px.b})" />`);
    }

    private getAverageColor(data: Uint8ClampedArray): { r: number, g: number, b: number } {
        let r = 0, g = 0, b = 0, count = 0;

        // Sample border pixels instead of full image average for a better background color guess
        // as backgrounds are usually on the edges
        const width = this.width;
        const height = this.height;

        for (let y = 0; y < height; y += 10) {
            for (let x = 0; x < width; x += 10) {
                // Only sample edges or near edges
                if (x > 10 && x < width - 10 && y > 10 && y < height - 10) continue;

                const i = (y * width + x) * 4;
                if (data[i + 3] > 128) {
                    r += data[i];
                    g += data[i + 1];
                    b += data[i + 2];
                    count++;
                }
            }
        }

        if (count === 0) return { r: 255, g: 255, b: 255 };
        return { r: Math.floor(r / count), g: Math.floor(g / count), b: Math.floor(b / count) };
    }

    private traceContourBlobs(targetData: ImageData, seedPx: { x: number, y: number, r: number, g: number, b: number }, tolerance: number): { x: number, y: number }[] {
        const w = this.width;
        const h = this.height;
        const mask = new Uint8Array(w * h);
        const data = targetData.data;

        // Flood fill to create mask
        const queue: number[] = [seedPx.y * w + seedPx.x];
        mask[seedPx.y * w + seedPx.x] = 1;

        let leftMost = seedPx.x;
        let topMostY = seedPx.y;

        const dirs = [-w, w, -1, 1]; // Up, Down, Left, Right

        while (queue.length > 0) {
            const idx = queue.pop()!;
            const cx = idx % w;

            for (const d of dirs) {
                const nIdx = idx + d;
                const nx = nIdx % w;
                const ny = Math.floor(nIdx / w);

                if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
                if (d === -1 && cx === 0) continue;
                if (d === 1 && cx === w - 1) continue;

                if (mask[nIdx] === 0) {
                    const pIdx = nIdx * 4;
                    const r = data[pIdx], g = data[pIdx + 1], b = data[pIdx + 2], a = data[pIdx + 3];
                    if (a > 128) {
                        const dist = Math.abs(r - seedPx.r) + Math.abs(g - seedPx.g) + Math.abs(b - seedPx.b);
                        if (dist <= tolerance) {
                            mask[nIdx] = 1;
                            queue.push(nIdx);
                            // Track leftmost pixel for boundary trace start
                            if (nx < leftMost || (nx === leftMost && ny < topMostY)) {
                                leftMost = nx;
                                topMostY = ny;
                            }
                        } else {
                            mask[nIdx] = 2; // Visited but out of color bounds
                        }
                    } else {
                        mask[nIdx] = 2; // Visited but transparent
                    }
                }
            }
        }

        return this.mooreNeighborhoodTrace(mask, w, h, leftMost, topMostY);
    }

    private mooreNeighborhoodTrace(mask: Uint8Array, w: number, h: number, startX: number, startY: number): { x: number, y: number }[] {
        const contour: { x: number, y: number }[] = [];
        const dirs = [
            { dx: 0, dy: -1 }, // N
            { dx: 1, dy: -1 }, // NE
            { dx: 1, dy: 0 },  // E
            { dx: 1, dy: 1 },  // SE
            { dx: 0, dy: 1 },  // S
            { dx: -1, dy: 1 }, // SW
            { dx: -1, dy: 0 }, // W
            { dx: -1, dy: -1 } // NW
        ];

        let cx = startX;
        let cy = startY;
        let dir = 0; // Starts facing North

        let iterations = 0;
        const maxIter = w * h * 2; // Safety limit

        while (iterations < maxIter) {
            contour.push({ x: cx, y: cy });

            let moved = false;
            let checkDir = (dir + 6) % 8; // CCW relative to current
            for (let i = 0; i < 8; i++) {
                const currDir = (checkDir + i) % 8;
                const nx = cx + dirs[currDir].dx;
                const ny = cy + dirs[currDir].dy;

                if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                    if (mask[ny * w + nx] === 1) {
                        cx = nx;
                        cy = ny;
                        dir = currDir;
                        moved = true;
                        break;
                    }
                }
            }

            if (!moved || (cx === startX && cy === startY && iterations > 0)) {
                break;
            }
            iterations++;
        }

        return contour;
    }

    private simplifyClosedContour(points: { x: number, y: number }[], epsilon: number): { x: number, y: number }[] {
        if (points.length < 3) return points;

        // Find the farthest point from start to split the closed loop
        let maxDist = 0;
        let splitIdx = 0;
        for (let i = 1; i < points.length; i++) {
            const d = Math.pow(points[i].x - points[0].x, 2) + Math.pow(points[i].y - points[0].y, 2);
            if (d > maxDist) { maxDist = d; splitIdx = i; }
        }

        const half1 = this.applyRamerDouglasPeucker(points.slice(0, splitIdx + 1), epsilon);
        const half2 = this.applyRamerDouglasPeucker(points.slice(splitIdx), epsilon);

        return half1.slice(0, -1).concat(half2);
    }

    private applyRamerDouglasPeucker(points: { x: number, y: number }[], epsilon: number): { x: number, y: number }[] {
        if (points.length <= 2) return points;

        let dmax = 0;
        let index = 0;
        const end = points.length - 1;

        for (let i = 1; i < end; i++) {
            const d = this.perpendicularDistance(points[i], points[0], points[end]);
            if (d > dmax) {
                index = i;
                dmax = d;
            }
        }

        if (dmax > epsilon) {
            const recResults1 = this.applyRamerDouglasPeucker(points.slice(0, index + 1), epsilon);
            const recResults2 = this.applyRamerDouglasPeucker(points.slice(index, end + 1), epsilon);
            return recResults1.slice(0, recResults1.length - 1).concat(recResults2);
        } else {
            return [points[0], points[end]];
        }
    }

    private perpendicularDistance(pt: { x: number, y: number }, lineStart: { x: number, y: number }, lineEnd: { x: number, y: number }): number {
        const dx = lineEnd.x - lineStart.x;
        const dy = lineEnd.y - lineStart.y;

        const mag = Math.sqrt(dx * dx + dy * dy);
        if (mag > 0) {
            return Math.abs(dx * (lineStart.y - pt.y) - dy * (lineStart.x - pt.x)) / mag;
        }
        return Math.sqrt(Math.pow(pt.x - lineStart.x, 2) + Math.pow(pt.y - lineStart.y, 2));
    }

    private pointsToSvgPath(points: { x: number, y: number }[], color: { r: number, g: number, b: number }): string {
        let d = `M ${points[0].x},${points[0].y} `;
        for (let i = 1; i < points.length; i++) {
            d += `L ${points[i].x},${points[i].y} `;
        }
        d += 'Z';
        // Use a slight stroke of the same color to avoid anti-aliasing seams between SVGs
        return `<path d="${d}" fill="rgb(${color.r},${color.g},${color.b})" stroke="rgb(${color.r},${color.g},${color.b})" stroke-width="1.0" stroke-linejoin="round" />`;
    }

    private renderSvg(paths: string[]): string {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.width} ${this.height}">${paths.join('')}</svg>`;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            { id: 'colorTolerance', label: 'Color Match Tolerance', type: 'range', min: 0, max: 100, defaultValue: 30, description: 'Tolerance for color variations when tracing areas' },
            { id: 'simplificationTolerance', label: 'Curve Simplification', type: 'range', min: 0, max: 10, defaultValue: 2.0, description: 'Higher values = smoother, flatter curves' },
            { id: 'minArea', label: 'Min Shape Area', type: 'number', min: 10, max: 500, defaultValue: 50, description: 'Ignore micro-noise areas below this size' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Iterative Trace (高品質塗りつぶし)",
            shortDescription: "未描画の隙間を見つけ出し、輪郭を正確にトレースして領域を埋めます。",
            detailDescription: "現在のSVGと元画像を比較し、誤差が最も大きい色の塊（領域）を見つけ出します。その領域と同じ色を持つ部分を「バケツ塗り（フラッドフィル）」のように探し出し、周囲の輪郭を正確に抽出し、ポリゴン化して追加します。イラストなどの平坦な色面が多い画像に対して最も精緻な再現度を誇ります。"
        };
    }

    reset() {
        this.currentError = null;
        this.savedPaths = [];
    }
}
