import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { computeEdgeMap } from './imageUtils';

type Point = { x: number; y: number };
type Triangle = [Point, Point, Point];

export class DelaunayTriangulationOptimizer implements SvgOptimizer {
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

        const numVertices = options.numVertices ?? 1000;
        const edgeBias = (options.edgeBias ?? 80) / 100;

        // 1. Generate Vertices Points
        const points = this.generatePoints(targetData, numVertices, edgeBias);

        // 2. Delaunay Triangulation (Bowyer-Watson)
        const triangles = this.bowyerWatson(points);

        // 3. Color mapping
        const svgString = this.renderSvg(triangles, targetData);

        this.isDone = true; // One-shot process

        return { svg: svgString, isFinished: true };
    }

    private generatePoints(targetData: ImageData, numVertices: number, edgeBias: number): Point[] {
        const points: Point[] = [];
        const width = this.targetWidth;
        const height = this.targetHeight;

        // Add corners and edges to ensure full screen coverage
        points.push({ x: 0, y: 0 }, { x: width, y: 0 }, { x: 0, y: height }, { x: width, y: height });
        points.push({ x: width / 2, y: 0 }, { x: width / 2, y: height }, { x: 0, y: height / 2 }, { x: width, y: height / 2 });

        const edgeMap = computeEdgeMap(targetData);
        let currentPts = points.length;

        // Generate points prioritizing edges based on edgeBias
        for (let tries = 0; tries < numVertices * 10 && currentPts < numVertices; tries++) {
            const x = Math.floor(Math.random() * width);
            const y = Math.floor(Math.random() * height);
            const mag = edgeMap[y * width + x];

            // Accept point if it passes edge rejection, OR if we override it by randomness (1 - edgeBias)
            if (Math.random() < mag || Math.random() > edgeBias) {
                points.push({ x, y });
                currentPts++;
            }
        }

        return points;
    }

    // A lightweight implementation of Bowyer-Watson for JS/TS
    private bowyerWatson(points: Point[]): Triangle[] {
        // Super triangle that encompasses all points
        const w = this.targetWidth;
        const h = this.targetHeight;
        const max = Math.max(w, h); // Super triangle needs to be much larger
        const superTriangle: Triangle = [
            { x: -max * 2, y: -max * 2 },
            { x: max * 4, y: -max * 2 },
            { x: -max * 2, y: max * 4 }
        ];

        let triangles: Triangle[] = [superTriangle];

        for (const pt of points) {
            const badTriangles: Triangle[] = [];

            // Find all triangles that are no longer valid due to the insertion
            for (const t of triangles) {
                if (this.isPointInCircumcircle(pt, t)) {
                    badTriangles.push(t);
                }
            }

            // Find the boundary of the polygonal hole
            const polygon: [Point, Point][] = [];
            for (const t of badTriangles) {
                const edges: [Point, Point][] = [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]];
                for (const edge of edges) {
                    // If edge is not shared by any other triangle in badTriangles
                    let isShared = false;
                    for (const otherT of badTriangles) {
                        if (t === otherT) continue;
                        if (this.hasEdge(otherT, edge)) {
                            isShared = true;
                            break;
                        }
                    }
                    if (!isShared) {
                        polygon.push(edge);
                    }
                }
            }

            // Remove bad triangles from the triangulation
            triangles = triangles.filter(t => !badTriangles.includes(t));

            // Re-triangulate the polygonal hole
            for (const edge of polygon) {
                triangles.push([edge[0], edge[1], pt]);
            }
        }

        // Remove any triangles that share vertices with the super triangle
        return triangles.filter(t => !this.sharesVertex(t, superTriangle));
    }

    private isPointInCircumcircle(pt: Point, t: Triangle): boolean {
        // Uses the determinant method for circumcircle test
        const [a, b, c] = t;
        const ax = a.x - pt.x; const ay = a.y - pt.y;
        const bx = b.x - pt.x; const by = b.y - pt.y;
        const cx = c.x - pt.x; const cy = c.y - pt.y;

        const det = (
            (ax * ax + ay * ay) * (bx * cy - cx * by) -
            (bx * bx + by * by) * (ax * cy - cx * ay) +
            (cx * cx + cy * cy) * (ax * by - bx * ay)
        );
        return det > 0;
    }

    private hasEdge(t: Triangle, edge: [Point, Point]): boolean {
        const [p1, p2, p3] = t;
        const edges = [[p1, p2], [p2, p3], [p3, p1]];
        return edges.some(e =>
            (e[0].x === edge[0].x && e[0].y === edge[0].y && e[1].x === edge[1].x && e[1].y === edge[1].y) ||
            (e[0].x === edge[1].x && e[0].y === edge[1].y && e[1].x === edge[0].x && e[1].y === edge[0].y)
        );
    }

    private sharesVertex(t1: Triangle, t2: Triangle): boolean {
        return t1.some(p1 => t2.some(p2 => p1.x === p2.x && p1.y === p2.y));
    }

    private renderSvg(triangles: Triangle[], targetData: ImageData): string {
        const width = this.targetWidth;
        const height = this.targetHeight;

        let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">`;

        for (const t of triangles) {
            // Sample the centroid for performance
            let cx = Math.floor((t[0].x + t[1].x + t[2].x) / 3);
            let cy = Math.floor((t[0].y + t[1].y + t[2].y) / 3);
            cx = Math.max(0, Math.min(width - 1, cx));
            cy = Math.max(0, Math.min(height - 1, cy));

            const idx = (cy * width + cx) * 4;
            const r = targetData.data[idx];
            const g = targetData.data[idx + 1];
            const b = targetData.data[idx + 2];

            // To prevent small rendering gaps between adjacent triangles, use stroke-width
            const fill = `rgb(${r},${g},${b})`;
            const pts = `${t[0].x},${t[0].y} ${t[1].x},${t[1].y} ${t[2].x},${t[2].y}`;
            svg += `<polygon points="${pts}" fill="${fill}" stroke="${fill}" stroke-width="1.5" stroke-linejoin="round" />`;
        }

        svg += `</svg>`;
        return svg;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            {
                id: 'numVertices',
                label: 'Mesh Detail (Vertices)',
                type: 'number',
                min: 100,
                max: 5000,
                step: 100,
                defaultValue: 1000,
                description: 'Number of points'
            },
            {
                id: 'edgeBias',
                label: 'Edge Sensitivity (%)',
                type: 'range',
                min: 0,
                max: 100,
                defaultValue: 80,
                description: 'Higher targets edges'
            }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Edge-Guided Delaunay (ステンドグラス)",
            shortDescription: "画像の輪郭を検知し、エッジに集中した美しいステンドグラス風のメッシュを生成します。",
            detailDescription: "ソーベル・フィルタを使って画像の輪郭（エッジ）を検知し、何も無い平坦な領域には少なく、コントラストの強い境界線には密集するように頂点を配置します。その後、ボウヤー・ワトソン法によるドロネー写真測量（三角形の自動分割）を行い、色鮮やかなクリスタル状、あるいはローポリゴン・アート風の美しいベクター画像を生成します。"
        };
    }

    reset() {
        this.isDone = false;
    }
}
