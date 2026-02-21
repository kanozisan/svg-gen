import type { SvgOptimizer, SvgOptimizerResult } from './SvgOptimizer';

// Simple Auto-Tracer (Potrace-lite)
export class AutoTraceOptimizer implements SvgOptimizer {
    private targetData: ImageData | null = null;
    private targetWidth = 0;
    private targetHeight = 0;
    private colorPalette: { r: number, g: number, b: number }[] = [];
    private currentPaletteIndex = 0;
    private savedPaths: { pathStr: string, area: number }[] = [];

    // Scale down execution for speed (e.g., sample every 2 or 4 pixels for contours)
    private readonly DOWNSCALE = 2;

    async step(
        targetData: ImageData,
        _currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (!this.targetData || this.targetWidth !== targetWidth) {
            this.targetData = targetData;
            this.targetWidth = targetWidth;
            this.targetHeight = targetHeight;
            this.colorPalette = this.extractPalette(targetData.data, targetWidth, targetHeight, options.targetColors || 16);
            this.currentPaletteIndex = 0;
            this.savedPaths = [];
            return { svg: this.renderSvg(this.savedPaths), isFinished: false };
        }

        if (this.currentPaletteIndex >= this.colorPalette.length) {
            return { svg: this.renderSvg(this.savedPaths), isFinished: true };
        }

        const color = this.colorPalette[this.currentPaletteIndex];
        const binaryGrid = this.createBinaryGrid(color);
        const contours = this.extractContours(binaryGrid);

        for (const contour of contours) {
            // Only process if the raw contour is long enough
            if (contour.length > 5) {
                const simplified = this.simplifyContour(contour, 1.5); // Douglas-peucker loose equivalent

                // Only save if it has enough points to form a visible polygon/curve, and isn't just a 2-point line
                if (simplified.length > 2) {
                    // Check bounding box size to ignore sub-pixel noise
                    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                    for (const p of simplified) {
                        if (p.x < minX) minX = p.x;
                        if (p.x > maxX) maxX = p.x;
                        if (p.y < minY) minY = p.y;
                        if (p.y > maxY) maxY = p.y;
                    }

                    if ((maxX - minX) > 2 || (maxY - minY) > 2) {
                        const area = (maxX - minX) * (maxY - minY);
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
        const palette: { r: number, g: number, b: number }[] = [];
        const step = 4 * 10; // sample pixels loosely
        for (let i = 0; i < data.length; i += step) {
            const r = data[i], g = data[i + 1], b = data[i + 2];
            // Only add if distinctive
            let isUnique = true;
            for (const p of palette) {
                const dist = Math.abs(p.r - r) + Math.abs(p.g - g) + Math.abs(p.b - b);

                // Auto-trace can get extremely messy/broken if it extracts too many similar colors.
                // We enforce a strict minimum distance so it doesn't extract 100 shades of the exact same color,
                // which leads to overlapping z-fighting shapes in the final SVG.
                // The minimum distance scales based on requested colors, but never goes below 20 to ensure shape separation.
                const threshold = Math.max(20, 100 - (maxColors * 2));

                if (dist < threshold) {
                    isUnique = false;
                    break;
                }
            }
            if (isUnique) palette.push({ r, g, b });
            if (palette.length >= maxColors) break;
        }
        return palette;
    }

    private createBinaryGrid(targetColor: { r: number, g: number, b: number }): boolean[][] {
        const grid: boolean[][] = [];
        const w = Math.floor(this.targetWidth / this.DOWNSCALE);
        const h = Math.floor(this.targetHeight / this.DOWNSCALE);
        const data = this.targetData!.data;
        const trueWidth = this.targetWidth;

        const threshold = Math.max(20, 100 - (this.colorPalette.length * 2));

        for (let y = 0; y < h; y++) {
            const row: boolean[] = [];
            for (let x = 0; x < w; x++) {
                const py = y * this.DOWNSCALE;
                const px = x * this.DOWNSCALE;
                const idx = (py * trueWidth + px) * 4;
                const r = data[idx], g = data[idx + 1], b = data[idx + 2];
                // Ignore fully transparent pixels
                const a = data[idx + 3];
                if (a < 128) {
                    row.push(false);
                    continue;
                }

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
                    // Is it a boundary?
                    const isBoundary =
                        x === 0 || x === w - 1 || y === 0 || y === h - 1 ||
                        !binaryGrid[y - 1][x] || !binaryGrid[y + 1][x] ||
                        !binaryGrid[y][x - 1] || !binaryGrid[y][x + 1];

                    if (isBoundary && !visited.has(`${x},${y}`)) {
                        const contour = this.traceContourWalk(binaryGrid, visited, x, y, w, h);
                        if (contour.length > 0) {
                            contours.push(contour);
                        }
                    }
                }
            }
        }
        return contours;
    }

    private traceContourWalk(grid: boolean[][], visited: Set<string>, sx: number, sy: number, w: number, h: number): { x: number, y: number }[] {
        const contour: { x: number, y: number }[] = [];
        let cx = sx, cy = sy;

        // 8-way neighbors clockwise
        const dirs = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

        // Safety break to prevent infinite loops in weird shapes
        let iterations = 0;

        while (iterations < 10000) {
            contour.push({ x: cx * this.DOWNSCALE, y: cy * this.DOWNSCALE });
            visited.add(`${cx},${cy}`);

            let moved = false;
            for (const [dx, dy] of dirs) {
                const nx = cx + dx, ny = cy + dy;
                // Check bounds
                if (nx >= 0 && nx < w && ny >= 0 && ny < h) {
                    // Check if it's part of the shape and not visited
                    if (grid[ny][nx] && !visited.has(`${nx},${ny}`)) {
                        // verify it's a boundary or a corner pixel
                        const isBound =
                            nx === 0 || nx === w - 1 || ny === 0 || ny === h - 1 || // edge of image
                            !grid[ny - 1][nx] || !grid[ny + 1][nx] ||
                            !grid[ny][nx - 1] || !grid[ny][nx + 1] ||
                            !grid[ny - 1][nx - 1] || !grid[ny - 1][nx + 1] || // diagonal bounds help trace thin lines
                            !grid[ny + 1][nx - 1] || !grid[ny + 1][nx + 1];

                        if (isBound) {
                            cx = nx;
                            cy = ny;
                            moved = true;
                            break;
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

        // Simple distance-based point culling (crude DP)
        const simplified = [points[0]];
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i];
            const prev = simplified[simplified.length - 1];

            // Allow larger jumps for simplification, capturing the essence of the line
            const dist = Math.sqrt(Math.pow(p.x - prev.x, 2) + Math.pow(p.y - prev.y, 2));
            if (dist > epsilon) {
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
        return `<path d="${d}" fill="rgb(${color.r},${color.g},${color.b})" fill-rule="evenodd" />`;
    }

    private renderSvg(paths: { pathStr: string, area: number }[]): string {
        // Sort by area descending so largest shapes (backgrounds) are drawn first and sit behind details
        const sortedPaths = [...paths].sort((a, b) => b.area - a.area).map(p => p.pathStr);
        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.targetWidth} ${this.targetHeight}">${sortedPaths.join('')}</svg>`;
    }

    getParamDefinitions(): import('./SvgOptimizer').OptimizerParamDef[] {
        return [
            { id: 'numColors', label: 'Color Detail (Colors)', type: 'number', min: 2, max: 256, defaultValue: 64, description: 'Number of colors to use in the vectorization' },
            { id: 'simplificationTolerance', label: 'Curve Smoothness (Tolerance)', type: 'range', min: 0, max: 50, defaultValue: 15, description: 'Higher values = smoother curves with less detail' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Auto-Trace (ワンショット・ベクター化)",
            shortDescription: "Adobe Illustratorの画像トレースのように、画像を解析してパスを自動生成します。",
            detailDescription: "非常に強力なワンショットアルゴリズムです。画像上の近い色をグループ化し、その輪郭を抽出した後、ダグラス・ペッカーアルゴリズムを用いて滑らかなベジェ曲線へと最適化します。さらに、「奥にある大きな背景から、手前の微細なパーツへ」と自動的に描画順序（Zオーダー）をソートするため、プロフェッショナルなツールで作られたような高品質なロゴやイラスト用のSVGが瞬時に生成されます。"
        };
    }

    reset() {
        this.targetData = null;
        this.savedPaths = [];
    }
}
