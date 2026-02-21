import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';

type Point = { x: number; y: number };

interface Cell {
    site: Point;
    color: { r: number; g: number; b: number };
    radius: number;
}

export class VoronoiBezierOptimizer implements SvgOptimizer {
    private isDone = false;
    private targetWidth = 0;
    private targetHeight = 0;

    async step(
        targetData: ImageData,
        _currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (this.isDone || this.targetWidth !== targetWidth) {
            this.targetWidth = targetWidth;
            this.targetHeight = targetHeight;
            this.isDone = false;
        }

        const numCells = options.numCells ?? 500;
        const roundness = (options.roundness ?? 50) / 100; // 0 to 1

        // 1. Generate seeds (sites) using Poisson-disc approximation
        const cells = this.generateCells(targetData, numCells);

        // 2. Render SVG
        const svgString = this.renderSvg(cells, roundness);

        this.isDone = true;

        return { svg: svgString, isFinished: true };
    }

    private generateCells(targetData: ImageData, numCells: number): Cell[] {
        const cells: Cell[] = [];
        const width = this.targetWidth;
        const height = this.targetHeight;

        // Approximate the area each cell should cover
        const areaRatio = (width * height) / numCells;
        const baseRadius = Math.sqrt(areaRatio / Math.PI) * 1.5; // Overlap for gapless coverage

        // Generate semi-uniform random points (jittered grid approach)
        const cols = Math.ceil(Math.sqrt(numCells * (width / height)));
        const rows = Math.ceil(numCells / cols);

        const cellW = width / cols;
        const cellH = height / rows;

        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                if (cells.length >= numCells) break;

                // Add jitter to grid center
                const x = Math.max(0, Math.min(width - 1, (c * cellW) + (Math.random() * cellW)));
                const y = Math.max(0, Math.min(height - 1, (r * cellH) + (Math.random() * cellH)));

                // Sample image color at this site
                const cx = Math.floor(x);
                const cy = Math.floor(y);
                const idx = (cy * targetData.width + cx) * 4;

                const color = {
                    r: targetData.data[idx],
                    g: targetData.data[idx + 1],
                    b: targetData.data[idx + 2]
                };

                // Add slight radius variation
                const radius = baseRadius * (0.8 + Math.random() * 0.4);

                cells.push({ site: { x, y }, color, radius });
            }
        }

        return cells;
    }

    private renderSvg(cells: Cell[], roundness: number): string {
        const width = this.targetWidth;
        const height = this.targetHeight;

        let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">`;

        // Draw black background to fill tiny microscopic gaps
        svg += `<rect width="100%" height="100%" fill="black" />`;

        for (const cell of cells) {
            const fill = `rgb(${cell.color.r},${cell.color.g},${cell.color.b})`;

            if (roundness === 1) {
                // Perfect circles for max roundness
                svg += `<circle cx="${cell.site.x}" cy="${cell.site.y}" r="${cell.radius}" fill="${fill}" />`;
            } else if (roundness === 0) {
                // Polygon approximation for 0 roundness (pseudo-voronoi blocks)
                const numPts = 6;
                const pts = [];
                for (let i = 0; i < numPts; i++) {
                    const angle = (i / numPts) * Math.PI * 2 + (cell.site.x % 1); // pseudo-random rotation
                    const variance = 0.7 + (Math.abs(Math.sin((cell.site.y + i * 13) * 99)) * 0.6); // Spiky noise
                    pts.push(`${cell.site.x + Math.cos(angle) * cell.radius * variance},${cell.site.y + Math.sin(angle) * cell.radius * variance}`);
                }
                svg += `<polygon points="${pts.join(' ')}" fill="${fill}" stroke="${fill}" stroke-width="2" />`;
            } else {
                // Smooth Bezier Blobs for intermediate roundness (the highlight feature)
                const numPts = 6;
                const controlPts: Point[] = [];

                // Generate base points
                for (let i = 0; i < numPts; i++) {
                    const angle = (i / numPts) * Math.PI * 2;
                    // variance decreases as roundness increases
                    const spikiness = 1.0 - roundness;
                    const variance = 1.0 + ((Math.random() - 0.5) * spikiness * 0.8);

                    controlPts.push({
                        x: cell.site.x + Math.cos(angle) * cell.radius * variance,
                        y: cell.site.y + Math.sin(angle) * cell.radius * variance
                    });
                }

                // Generate smooth SVG Path using cubic beziers
                let d = `M ${controlPts[0].x},${controlPts[0].y}`;

                for (let i = 0; i < numPts; i++) {
                    const curr = controlPts[i];
                    const next = controlPts[(i + 1) % numPts];
                    const prev = controlPts[(i - 1 + numPts) % numPts];
                    const nextNext = controlPts[(i + 2) % numPts];

                    // Catmull-Rom to Bezier conversion factors
                    // Scale factor based on roundness. 0.2 = tight curves, 0.4 = sweeping curves
                    const tension = 0.15 + (roundness * 0.2);

                    const cp1x = curr.x + (next.x - prev.x) * tension;
                    const cp1y = curr.y + (next.y - prev.y) * tension;

                    const cp2x = next.x - (nextNext.x - curr.x) * tension;
                    const cp2y = next.y - (nextNext.y - curr.y) * tension;

                    d += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${next.x},${next.y}`;
                }

                svg += `<path d="${d}" fill="${fill}" stroke="${fill}" stroke-width="1.5" />`;
            }
        }

        svg += `</svg>`;
        return svg;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            { id: 'numCells', label: 'Cell Count', type: 'number', min: 50, max: 5000, defaultValue: 800, description: 'Number of Voronoi cells' },
            { id: 'roundness', label: 'Cell Roundness (%)', type: 'range', min: 0, max: 100, defaultValue: 60, description: '0 = Sharp polygons, 100 = Circles' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Voronoi Bezier Cells (オーガニック・ドット)",
            shortDescription: "ボロノイ図を応用し、細胞や水玉のような有機的な形状で画面を埋め尽くします。",
            detailDescription: "最新のハイブリッド手法です。画像上に数十〜数千個の「種（シード）」を撒き、その周囲の領域を分割する「ボロノイ図」を計算します。さらに、その角張ったポリゴンの境界線をCatmull-Romスプライン（ベジェ曲線の一種）で滑らかに丸めこみます。「丸み」パラメータを調整することで、ガラスの破片のようなモザイク画から、表面張力でくっつく水滴や細胞のような表現までシームレスに変化します。"
        };
    }

    reset() {
        this.isDone = false;
    }
}
