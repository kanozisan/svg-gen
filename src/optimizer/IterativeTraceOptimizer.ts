import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { svgToImageData, calculateError } from './imageUtils';

export class IterativeTraceOptimizer implements SvgOptimizer {
    private currentError: number | null = null;
    private savedPaths: string[] = [];
    private readonly DOWNSCALE = 2; // For performance when extracting contours

    async step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        // Use targetColors as tolerance, mapping e.g. 1-100 to 10-150 distance threshold
        const tolerance = Math.max(10, Math.min(200, (options.targetColors || 40) * 1.5));

        if (!currentSvg || this.currentError === null) {
            this.savedPaths = [];
            // Start with a solid background of the average color to reduce initial error
            const avgColor = this.getAverageColor(targetData.data);
            const bgPath = `<rect width="100%" height="100%" fill="rgb(${avgColor.r},${avgColor.g},${avgColor.b})" />`;
            this.savedPaths.push(bgPath);
            const initSvg = this.renderSvg(this.savedPaths, targetWidth, targetHeight);
            const initImg = await svgToImageData(initSvg, targetWidth, targetHeight);
            this.currentError = calculateError(targetData, initImg);
            return { svg: initSvg, isFinished: false };
        }

        // 1. Identify where the current SVG is wrong
        const currentImg = await svgToImageData(currentSvg, targetWidth, targetHeight);

        // Find a pixel with high error (randomly sample rather than scan whole image for speed)
        let bestError = 0;
        let targetColor = { r: 0, g: 0, b: 0 };

        for (let i = 0; i < 200; i++) { // Sample 200 random points
            const x = Math.floor(Math.random() * targetWidth);
            const y = Math.floor(Math.random() * targetHeight);
            const idx = (y * targetWidth + x) * 4;

            const tr = targetData.data[idx];
            const tg = targetData.data[idx + 1];
            const tb = targetData.data[idx + 2];

            const cr = currentImg.data[idx];
            const cg = currentImg.data[idx + 1];
            const cb = currentImg.data[idx + 2];

            const dist = Math.abs(tr - cr) + Math.abs(tg - cg) + Math.abs(tb - cb);

            if (dist > bestError) {
                bestError = dist;
                targetColor = { r: tr, g: tg, b: tb };
            }
        }

        // If even the worst error is tiny, we are done making meaningful progress
        if (bestError < 20) {
            return { svg: currentSvg, isFinished: true };
        }

        // 2. Trace the target color starting from this bad spot
        const threshold = tolerance; // The new color tolerance
        const binaryGrid = this.createBinaryGrid(targetData, targetWidth, targetHeight, targetColor, threshold);

        // 3. Extract contours (we only want the one containing our start point, but extracting all and finding it is safer)
        const contours = this.extractContours(binaryGrid);

        let candidatePaths = [...this.savedPaths];
        let addedPath = false;

        for (const contour of contours) {
            if (contour.length > 5) {
                const simplified = this.simplifyContour(contour, 1.5);
                if (simplified.length > 2) {

                    // Basic bounding box check
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    for (const p of simplified) {
                        if (p.x < minX) minX = p.x;
                        if (p.x > maxX) maxX = p.x;
                        if (p.y < minY) minY = p.y;
                        if (p.y > maxY) maxY = p.y;
                    }

                    // Ignore tiny single-pixel noise clumps
                    if ((maxX - minX) > 2 || (maxY - minY) > 2) {
                        candidatePaths.push(this.pointsToSmoothSvgPath(simplified, targetColor));
                        addedPath = true;
                    }
                }
            }
        }

        if (!addedPath) {
            return { svg: currentSvg, isFinished: false }; // Tried but failed to geometry
        }

        // 4. Test fitness
        const candidateSvg = this.renderSvg(candidatePaths, targetWidth, targetHeight);
        const candidateRendered = await svgToImageData(candidateSvg, targetWidth, targetHeight);
        const candidateError = calculateError(targetData, candidateRendered);

        if (candidateError < this.currentError) {
            this.currentError = candidateError;
            this.savedPaths = candidatePaths;
            return { svg: candidateSvg, isFinished: false };
        }

        // Rejected mutation
        return { svg: currentSvg, isFinished: false };
    }

    private getAverageColor(data: Uint8ClampedArray): { r: number, g: number, b: number } {
        let r = 0, g = 0, b = 0, count = 0;
        for (let i = 0; i < data.length; i += 16) { // sample every 4th pixel
            if (data[i + 3] > 128) {
                r += data[i];
                g += data[i + 1];
                b += data[i + 2];
                count++;
            }
        }
        if (count === 0) return { r: 255, g: 255, b: 255 };
        return { r: Math.floor(r / count), g: Math.floor(g / count), b: Math.floor(b / count) };
    }

    private createBinaryGrid(targetData: ImageData, trueWidth: number, targetHeight: number, targetColor: { r: number, g: number, b: number }, threshold: number): boolean[][] {
        const grid: boolean[][] = [];
        const w = Math.floor(trueWidth / this.DOWNSCALE);
        const h = Math.floor(targetHeight / this.DOWNSCALE);
        const data = targetData.data;

        for (let y = 0; y < h; y++) {
            const row: boolean[] = [];
            for (let x = 0; x < w; x++) {
                const py = y * this.DOWNSCALE;
                const px = x * this.DOWNSCALE;
                const idx = (py * trueWidth + px) * 4;
                const r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];

                if (a < 128) { row.push(false); continue; }
                const dist = Math.abs(r - targetColor.r) + Math.abs(g - targetColor.g) + Math.abs(b - targetColor.b);
                row.push(dist < threshold);
            }
            grid.push(row);
        }
        return grid;
    }

    private extractContours(binaryGrid: boolean[][]): { x: number, y: number }[][] {
        const h = binaryGrid.length;
        if (h === 0) return [];
        const w = binaryGrid[0].length;
        const visited = new Set<string>();
        const contours: { x: number, y: number }[][] = [];

        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                if (binaryGrid[y][x]) {
                    const isBoundary =
                        x === 0 || x === w - 1 || y === 0 || y === h - 1 ||
                        !binaryGrid[y - 1][x] || !binaryGrid[y + 1][x] ||
                        !binaryGrid[y][x - 1] || !binaryGrid[y][x + 1];

                    if (isBoundary && !visited.has(`${x},${y}`)) {
                        const contour = this.traceContourWalk(binaryGrid, visited, x, y, w, h);
                        if (contour.length > 0) contours.push(contour);
                    }
                }
            }
        }
        return contours;
    }

    private traceContourWalk(grid: boolean[][], visited: Set<string>, sx: number, sy: number, w: number, h: number): { x: number, y: number }[] {
        const contour: { x: number, y: number }[] = [];
        let cx = sx, cy = sy;
        const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
        let iterations = 0;

        while (iterations < 10000) {
            contour.push({ x: cx * this.DOWNSCALE, y: cy * this.DOWNSCALE });
            visited.add(`${cx},${cy}`);

            let moved = false;
            for (const [dx, dy] of dirs) {
                const nx = cx + dx, ny = cy + dy;
                if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                    if (grid[ny][nx] && !visited.has(`${nx},${ny}`)) {
                        const isBound =
                            nx === 0 || nx === w - 1 || ny === 0 || ny === h - 1 ||
                            !grid[ny - 1][nx] || !grid[ny + 1][nx] ||
                            !grid[ny][nx - 1] || !grid[ny][nx + 1] ||
                            !grid[ny - 1][nx - 1] || !grid[ny - 1][nx + 1] ||
                            !grid[ny + 1][nx - 1] || !grid[ny + 1][nx + 1];

                        if (isBound) {
                            cx = nx; cy = ny; moved = true; break;
                        }
                    }
                }
            }
            if (!moved) break;
            iterations++;
        }
        return contour;
    }

    private simplifyContour(points: { x: number, y: number }[], epsilon: number): { x: number, y: number }[] {
        if (points.length <= 2) return points;
        const simplified = [points[0]];
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i];
            const prev = simplified[simplified.length - 1];
            const dist = Math.sqrt(Math.pow(p.x - prev.x, 2) + Math.pow(p.y - prev.y, 2));
            if (dist > epsilon) simplified.push(p);
        }
        simplified.push(points[points.length - 1]);
        if (simplified.length < 3) return [];
        return simplified;
    }

    private pointsToSmoothSvgPath(points: { x: number, y: number }[], color: { r: number, g: number, b: number }): string {
        let d = `M ${(points[0].x + points[points.length - 1].x) / 2},${(points[0].y + points[points.length - 1].y) / 2} `;
        for (let i = 0; i < points.length; i++) {
            const p1 = points[i];
            const p2 = points[(i + 1) % points.length];
            d += `Q ${p1.x},${p1.y} ${(p1.x + p2.x) / 2},${(p1.y + p2.y) / 2} `;
        }
        d += 'Z';
        return `<path d="${d}" fill="rgb(${color.r},${color.g},${color.b})" fill-rule="evenodd" />`;
    }

    private renderSvg(paths: string[], width: number, height: number): string {
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${paths.join('')}</svg>`;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            { id: 'simplificationTolerance', label: 'Curve Smoothness', type: 'range', min: 0, max: 20, defaultValue: 4, description: 'Higher values = smoother curves' },
            { id: 'minArea', label: 'Min Shape Size', type: 'number', min: 10, max: 1000, defaultValue: 50, description: 'Ignore details smaller than this area' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Iterative Trace (マルチパス・ベクター化)",
            shortDescription: "画像の「まだ描かれていない隙間」を賢く探し出して、何度もトレースを繰り返します。",
            detailDescription: "現在生成されているSVGと元の画像を比較し、「最も色が合っていない（誤差が大きい）部分」を特定。その部分の本来の色をスポイトで吸い取り、その隙間にぴったり合うベクター形状を新たにトレースして追加する、という工程を繰り返します。確実にキャンバス全体が埋まるため、再現性の高い結果が得られます。"
        };
    }

    reset() {
        this.currentError = null;
        this.savedPaths = [];
    }
}
