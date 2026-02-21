import type { SvgOptimizer, SvgOptimizerResult } from './SvgOptimizer';

// Simple Auto-Tracer (Potrace-lite)
export class AutoTraceOptimizer implements SvgOptimizer {
    private targetData: ImageData | null = null;
    private targetWidth = 0;
    private targetHeight = 0;
    private colorPalette: { r: number, g: number, b: number }[] = [];
    private currentPaletteIndex = 0;
    private savedPaths: { pathStr: string, area: number }[] = [];
    private quantizedGrid: number[][] | null = null;

    // Scale down execution for speed (e.g., sample every 2 or 4 pixels for contours)
    private readonly DOWNSCALE = 1;

    async step(
        targetData: ImageData,
        _currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (!this.targetData || this.targetWidth !== targetWidth) {
            const blurRadius = options.blurRadius !== undefined ? options.blurRadius : 2;
            const processedData = blurRadius > 0 ? this.applyBlur(targetData.data, targetWidth, targetHeight, blurRadius) : targetData.data;

            this.targetData = { data: processedData, width: targetWidth, height: targetHeight } as ImageData;
            this.targetWidth = targetWidth;
            this.targetHeight = targetHeight;
            // Use correct parameter id "numColors"
            this.colorPalette = this.extractPalette(this.targetData.data, targetWidth, targetHeight, options.numColors || 64);
            this.quantizedGrid = this.createQuantizedGrid();
            this.currentPaletteIndex = 0;
            this.savedPaths = [];
            return { svg: this.renderSvg(this.savedPaths), isFinished: false };
        }

        if (this.currentPaletteIndex >= this.colorPalette.length || !this.quantizedGrid) {
            return { svg: this.renderSvg(this.savedPaths), isFinished: true };
        }

        const color = this.colorPalette[this.currentPaletteIndex];
        const binaryGrid = this.createBinaryGrid(this.currentPaletteIndex);
        const contours = this.extractContours(binaryGrid);

        const simplifyEpsilon = options.simplificationTolerance !== undefined ? options.simplificationTolerance : 15;
        const minArea = options.minArea !== undefined ? options.minArea : 5; // Default drop noise < 5px area

        for (const contour of contours) {
            // Processing nearly all contours to prevent missing details like text
            if (contour.length > 2) {
                const simplified = this.simplifyContour(contour, simplifyEpsilon);

                // Only save if it has enough points to form a visible polygon/curve
                if (simplified.length > 2) {
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    for (const p of simplified) {
                        if (p.x < minX) minX = p.x;
                        if (p.x > maxX) maxX = p.x;
                        if (p.y < minY) minY = p.y;
                        if (p.y > maxY) maxY = p.y;
                    }

                    // Drop shapes smaller than minArea to prevent SVG size explosion
                    const area = (maxX - minX) * (maxY - minY);
                    if (area >= minArea) {
                        this.savedPaths.push({
                            pathStr: this.pointsToSmoothSvgPath(simplified, color),
                            area: area
                        });
                    }
                }
            }
        }

        this.currentPaletteIndex++;

        return {
            svg: this.renderSvg(this.savedPaths),
            isFinished: this.currentPaletteIndex >= this.colorPalette.length
        };
    }

    private extractPalette(data: Uint8ClampedArray, _width: number, _height: number, maxColors: number): { r: number, g: number, b: number }[] {
        // Collect color frequencies across the entire image
        const colorCounts = new Map<number, { r: number, g: number, b: number, count: number }>();
        const step = 4 * 5; // Sample pixels to build frequency map

        for (let i = 0; i < data.length; i += step) {
            const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
            if (a < 128) continue; // Ignore transparent pixels

            // Quantize to 5-bits per channel for grouping similar shades
            const qr = r >> 3;
            const qg = g >> 3;
            const qb = b >> 3;
            const key = (qr << 10) | (qg << 5) | qb;

            const existing = colorCounts.get(key);
            if (existing) {
                existing.count++;
            } else {
                colorCounts.set(key, { r, g, b, count: 1 });
            }
        }

        // Sort colors by frequency descending
        const sortedColors = Array.from(colorCounts.values()).sort((a, b) => b.count - a.count);

        const palette: { r: number, g: number, b: number }[] = [];

        for (const c of sortedColors) {
            let isUnique = true;
            for (const p of palette) {
                const dist = Math.abs(p.r - c.r) + Math.abs(p.g - c.g) + Math.abs(p.b - c.b);

                // Enforce a minimum distance to prevent extracting nearly identical shades,
                // scaling down so higher maxColors allows for closer shades.
                const threshold = Math.max(15, 80 - (maxColors * 1.5));

                if (dist < threshold) {
                    isUnique = false;
                    break;
                }
            }
            if (isUnique) palette.push({ r: c.r, g: c.g, b: c.b });
            if (palette.length >= maxColors) break;
        }

        // Fallback if the image lacks colors
        if (palette.length === 0) palette.push({ r: 0, g: 0, b: 0 });

        return palette;
    }

    private createQuantizedGrid(): number[][] {
        const grid: number[][] = [];
        const w = Math.floor(this.targetWidth / this.DOWNSCALE);
        const h = Math.floor(this.targetHeight / this.DOWNSCALE);
        const data = this.targetData!.data;
        const trueWidth = this.targetWidth;

        for (let y = 0; y < h; y++) {
            const row: number[] = [];
            for (let x = 0; x < w; x++) {
                const py = y * this.DOWNSCALE;
                const px = x * this.DOWNSCALE;
                const idx = (py * trueWidth + px) * 4;
                const r = data[idx], g = data[idx + 1], b = data[idx + 2];
                const a = data[idx + 3];

                if (a < 128) {
                    row.push(-1); // Transparent/Ignore
                    continue;
                }

                // Find closest palette index
                let bestIdx = 0;
                let minDist = Infinity;

                for (let i = 0; i < this.colorPalette.length; i++) {
                    const c = this.colorPalette[i];
                    const dist = Math.abs(r - c.r) + Math.abs(g - c.g) + Math.abs(b - c.b);
                    if (dist < minDist) {
                        minDist = dist;
                        bestIdx = i;
                    }
                }
                row.push(bestIdx);
            }
            grid.push(row);
        }
        return grid;
    }

    private createBinaryGrid(colorIndex: number): boolean[][] {
        const grid: boolean[][] = [];
        const qGrid = this.quantizedGrid!;
        const h = qGrid.length;
        const w = h > 0 ? qGrid[0].length : 0;

        for (let y = 0; y < h; y++) {
            const row: boolean[] = [];
            for (let x = 0; x < w; x++) {
                row.push(qGrid[y][x] === colorIndex);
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

        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                // Find an unvisited left-edge of a solid region
                if (binaryGrid[y][x] && !visited.has(`${x},${y}`) && (x === 0 || !binaryGrid[y][x - 1])) {
                    const contour = this.traceMooreContour(binaryGrid, visited, x, y, w, h);
                    if (contour.length > 2) {
                        contours.push(contour);
                    }
                }
            }
        }
        return contours;
    }

    private traceMooreContour(grid: boolean[][], visited: Set<string>, sx: number, sy: number, w: number, h: number): { x: number, y: number }[] {
        const contour: { x: number, y: number }[] = [];
        let cx = sx, cy = sy;

        // CW directions: W, NW, N, NE, E, SE, S, SW
        const dirs = [
            { dx: -1, dy: 0 },  // 0: W
            { dx: -1, dy: -1 }, // 1: NW
            { dx: 0, dy: -1 },  // 2: N
            { dx: 1, dy: -1 },  // 3: NE
            { dx: 1, dy: 0 },   // 4: E
            { dx: 1, dy: 1 },   // 5: SE
            { dx: 0, dy: 1 },   // 6: S
            { dx: -1, dy: 1 }   // 7: SW
        ];

        let backtrackDir = 0; // The known empty pixel is to the West
        let iterations = 0;

        while (iterations < 50000) {
            contour.push({ x: cx * this.DOWNSCALE, y: cy * this.DOWNSCALE });
            visited.add(`${cx},${cy}`);

            let foundNext = false;
            let checkDir = (backtrackDir + 1) % 8;

            for (let i = 0; i < 8; i++) {
                const currDir = (checkDir + i) % 8;
                const nx = cx + dirs[currDir].dx;
                const ny = cy + dirs[currDir].dy;

                if (nx >= 0 && nx < w && ny >= 0 && ny < h && grid[ny][nx]) {
                    cx = nx;
                    cy = ny;
                    backtrackDir = (currDir + 4) % 8;
                    foundNext = true;
                    break;
                }
            }

            if (!foundNext) break; // Isolated pixel
            if (cx === sx && cy === sy) break; // Reached start

            iterations++;
        }

        return contour;
    }

    private simplifyContour(points: { x: number, y: number }[], epsilon: number): { x: number, y: number }[] {
        if (points.length <= 2) return points;

        // Convert the "Curve Smoothness (Tolerance)" (0-50, default 15) to a much smaller practical epsilon
        // A true epsilon of 15 pixels would destroy the image. We map 15 to 1.5 pixels.
        const actualEpsilon = Math.max(0.1, epsilon * 0.1);

        // Simple distance-based point culling (crude DP)
        const simplified = [points[0]];
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i];
            const prev = simplified[simplified.length - 1];

            const dist = Math.sqrt(Math.pow(p.x - prev.x, 2) + Math.pow(p.y - prev.y, 2));
            if (dist > actualEpsilon) {
                simplified.push(p);
            }
        }

        // Always include the last point to close the loop
        simplified.push(points[points.length - 1]);

        // Final pass: if the contour is basically a straight line back and forth, reject it
        if (simplified.length < 3) return [];

        return simplified;
    }

    private pointsToSmoothSvgPath(points: { x: number, y: number }[], color: { r: number, g: number, b: number }): string {
        let d = `M ${(points[0].x + points[points.length - 1].x) / 2},${(points[0].y + points[points.length - 1].y) / 2} `;
        for (let i = 0; i < points.length; i++) {
            const p1 = points[i];
            const p2 = points[(i + 1) % points.length];
            const midX = (p1.x + p2.x) / 2;
            const midY = (p1.y + p2.y) / 2;
            d += `Q ${p1.x},${p1.y} ${midX},${midY} `;
        }
        d += 'Z';

        // Add a slight stroke of the same color to expand the shape slightly and cover up any small gaps 
        // that arise from simplification paths not perfectly matching adjacent shapes
        // We use shape-rendering="crispEdges" on the svg to reduce anti-aliasing artifacts if needed,
        // but stroke works well.
        return `<path d="${d}" fill="rgb(${color.r},${color.g},${color.b})" stroke="rgb(${color.r},${color.g},${color.b})" stroke-width="1.5" stroke-linejoin="round" />`;
    }

    private applyBlur(data: Uint8ClampedArray, width: number, height: number, radius: number): Uint8ClampedArray {
        const blurred = new Uint8ClampedArray(data.length);

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const idx = (y * width + x) * 4;

                if (data[idx + 3] < 12) { // Allow slightly translucent pixels to just be ignored
                    blurred[idx] = data[idx];
                    blurred[idx + 1] = data[idx + 1];
                    blurred[idx + 2] = data[idx + 2];
                    blurred[idx + 3] = data[idx + 3];
                    continue;
                }

                let r = 0, g = 0, b = 0, a = 0, count = 0;

                for (let dy = -radius; dy <= radius; dy++) {
                    const ny = y + dy;
                    if (ny < 0 || ny >= height) continue;
                    for (let dx = -radius; dx <= radius; dx++) {
                        const nx = x + dx;
                        if (nx < 0 || nx >= width) continue;

                        const nIdx = (ny * width + nx) * 4;
                        if (data[nIdx + 3] >= 12) {
                            r += data[nIdx];
                            g += data[nIdx + 1];
                            b += data[nIdx + 2];
                            a += data[nIdx + 3];
                            count++;
                        }
                    }
                }

                if (count > 0) {
                    blurred[idx] = r / count;
                    blurred[idx + 1] = g / count;
                    blurred[idx + 2] = b / count;
                    blurred[idx + 3] = a / count;
                } else {
                    blurred[idx] = data[idx];
                    blurred[idx + 1] = data[idx + 1];
                    blurred[idx + 2] = data[idx + 2];
                    blurred[idx + 3] = data[idx + 3];
                }
            }
        }
        return blurred;
    }

    private renderSvg(paths: { pathStr: string, area: number }[]): string {
        // Sort by area descending so largest shapes (backgrounds) are drawn first and sit behind details
        const sortedPaths = [...paths].sort((a, b) => b.area - a.area);
        console.log(`AutoTrace finished generating SVG with ${sortedPaths.length} paths.`);
        if (sortedPaths.length > 0) {
            console.log("Top 5 areas:", sortedPaths.slice(0, 5).map(p => Math.round(p.area)));
        }
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.targetWidth} ${this.targetHeight}">${sortedPaths.map(p => p.pathStr).join('')}</svg>`;
    }

    getParamDefinitions(): import('./SvgOptimizer').OptimizerParamDef[] {
        return [
            { id: 'numColors', label: 'Color Detail (Colors)', type: 'number', min: 2, max: 256, defaultValue: 64, description: 'Number of colors to use in the vectorization' },
            { id: 'simplificationTolerance', label: 'Curve Smoothness (Tolerance)', type: 'range', min: 0, max: 50, defaultValue: 15, description: 'Higher values = smoother curves with less detail' },
            { id: 'blurRadius', label: 'Pre-Blur (Despeckle)', type: 'range', min: 0, max: 10, defaultValue: 2, description: 'Blurs the image before tracing to remove noise and combine regions' },
            { id: 'minArea', label: 'Noise Reduction (Min Area)', type: 'range', min: 0, max: 200, defaultValue: 2, description: 'Drops small isolated speckles (pixels) to clean up image' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Auto-Trace (ワンショット・ベクター化)",
            shortDescription: "Adobe Illustratorの画像トレースのように、画像を解析してパスを自動生成します。",
            detailDescription: "非常に強力なワンショットアルゴリズムです。画像全体から出現頻度に基づき最適なパレットを抽出・量子化し、事前ぼかし（Pre-Blur）でディザリングなどのノイズを低減します。領域のエッジはムーア近傍探索にて正確に捉えられ、カスタムの距離ベースアルゴリズムで滑らかに最適化されるとともに、微細なノイズ（Min Area）も除去されます。最後に「奥にある大きな背景から、手前の微細なパーツへ」と描画順序（Zオーダー）を自動ソートするため、高品質なイラスト用SVGが瞬時に生成されます。"
        };
    }

    reset() {
        this.targetData = null;
        this.savedPaths = [];
        this.quantizedGrid = null;
    }
}
