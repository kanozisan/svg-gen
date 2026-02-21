import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { svgToImageData, calculateError, computeEdgeMap } from './imageUtils';

type Rgba = { r: number; g: number; b: number; a: number };

interface Polygon {
    type: 'polygon';
    color: Rgba;
    cx: number;
    cy: number;
    points: number[][]; // absolute coords
}

export class EdgeGuidedPolygonOptimizer implements SvgOptimizer {
    private currentError: number | null = null;
    private shapes: Polygon[] = [];
    private edgeMap: Float32Array | null = null;
    private targetWidth = 0;

    async step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (!currentSvg || this.currentError === null || this.targetWidth !== targetWidth) {
            this.shapes = [];
            this.targetWidth = targetWidth;
            this.edgeMap = computeEdgeMap(targetData);

            const initSvg = this.renderSvg(this.shapes, targetWidth, targetHeight);
            const initImg = await svgToImageData(initSvg, targetWidth, targetHeight);
            this.currentError = calculateError(targetData, initImg);
            return { svg: initSvg, isFinished: false };
        }

        let candidateShapes = this.shapes.map(s => ({
            ...s,
            color: { ...s.color },
            points: [...s.points.map(p => [...p])]
        }));

        const opRand = Math.random();

        if (candidateShapes.length === 0 || opRand < 0.3) {
            // 30% Add new shape biased towards edges
            candidateShapes.push(this.createEdgeGuidedShape(targetData, targetWidth, targetHeight, options.polygonSize ?? 50, this.shapes.length));
        } else if (opRand < 0.9) {
            // 60% Mutate
            const idx = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes[idx] = this.mutateEdgeGuidedShape(candidateShapes[idx], targetData, targetWidth, targetHeight, options.polygonMovement ?? 50, this.shapes.length);
        } else {
            // 10% Remove
            const idx = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes.splice(idx, 1);
        }

        const candidateSvg = this.renderSvg(candidateShapes, targetWidth, targetHeight);
        const candidateImg = await svgToImageData(candidateSvg, targetWidth, targetHeight);
        const candidateError = calculateError(targetData, candidateImg);

        if (candidateError < this.currentError) {
            this.currentError = candidateError;
            this.shapes = candidateShapes;
            return { svg: candidateSvg, isFinished: false };
        }

        return { svg: currentSvg, isFinished: false };
    }

    private renderSvg(shapes: Polygon[], width: number, height: number): string {
        const inner = shapes.map(s => {
            const fill = `rgba(${s.color.r},${s.color.g},${s.color.b},${s.color.a})`;
            const pts = s.points.map(p => `${p[0]},${p[1]}`).join(' ');
            return `<polygon points="${pts}" fill="${fill}" />`;
        }).join('');

        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${inner}</svg>`;
    }

    private sampleColor(targetData: ImageData, x: number, y: number, width: number, temperature: number): Rgba {
        const cx = Math.max(0, Math.min(Math.floor(x), width - 1));
        const cy = Math.max(0, Math.min(Math.floor(y), targetData.height - 1));
        const idx = (cy * width + cx) * 4;
        return {
            r: targetData.data[idx],
            g: targetData.data[idx + 1],
            b: targetData.data[idx + 2],
            a: Math.max(0.15, temperature * 0.9 + (Math.random() * 0.1))
        };
    }

    private getRandomEdgePoint(width: number, height: number, temperature: number): { x: number, y: number } {
        if (!this.edgeMap) return { x: Math.random() * width, y: Math.random() * height };

        // Rejection sampling based on edge magnitude
        // Early on (high temp) we don't care much about edges. 
        // Later on (low temp) we strictly demand high edge magnitude.
        const edgeThresholdMultiplier = 1.0 - temperature;

        for (let tries = 0; tries < 20; tries++) {
            const x = Math.floor(Math.random() * width);
            const y = Math.floor(Math.random() * height);
            const mag = this.edgeMap[y * width + x];

            // If random value is less than edge magnitude (scaled by threshold preference), accept it
            if (Math.random() < mag * edgeThresholdMultiplier + (1 - edgeThresholdMultiplier)) {
                return { x, y };
            }
        }

        // Fallback
        return { x: Math.random() * width, y: Math.random() * height };
    }

    private createEdgeGuidedShape(targetData: ImageData, width: number, height: number, polygonSize: number, shapesCount: number): Polygon {
        const temperature = Math.max(0.05, 1.0 - (shapesCount / 800));

        // Focal point is heavily biased towards edges later in the generation
        const { x: cx, y: cy } = this.getRandomEdgePoint(width, height, temperature);
        const color = this.sampleColor(targetData, cx, cy, width, temperature);

        const maxRadius = Math.max(4, Math.min(width, height) * (polygonSize / 100) * 0.4 * temperature);
        const size = Math.random() * maxRadius + 2;

        const numVertices = Math.floor(Math.random() * 4) + 3;
        const points: number[][] = [];

        for (let i = 0; i < numVertices; i++) {
            const angle = (i / numVertices) * Math.PI * 2 + (Math.random() * 0.5);
            // Bias vertices towards other edges if possible
            let rx = cx + Math.cos(angle) * size * (0.5 + Math.random() * 0.5);
            let ry = cy + Math.sin(angle) * size * (0.5 + Math.random() * 0.5);
            points.push([rx, ry]);
        }

        return { type: 'polygon', color, cx, cy, points };
    }

    private mutateEdgeGuidedShape(shape: Polygon, targetData: ImageData, width: number, height: number, polygonMovement: number, shapesCount: number): Polygon {
        const temperature = Math.max(0.05, 1.0 - (shapesCount / 800));

        const s = {
            ...shape,
            color: { ...shape.color },
            points: shape.points.map(p => [...p])
        };
        const maxShift = Math.max(1, Math.min(width, height) * (polygonMovement / 100) * 0.1 * temperature);

        const shift = (val: number, bound: number) => {
            let n = val + (Math.random() - 0.5) * maxShift;
            return Math.max(0, Math.min(bound, n));
        };

        const r = Math.random();

        if (r < 0.3) {
            // Shift whole polygon
            s.cx = shift(s.cx, width);
            s.cy = shift(s.cy, height);
            const newColor = this.sampleColor(targetData, s.cx, s.cy, width, temperature);
            s.color = { ...newColor, a: s.color.a };

            const dx = s.cx - shape.cx;
            const dy = s.cy - shape.cy;
            s.points = s.points.map(p => [p[0] + dx, p[1] + dy]);

        } else if (r < 0.6) {
            // Mutate vertices, potentially pushing them towards edges
            s.points = s.points.map(p => {
                let px = shift(p[0], width);
                let py = shift(p[1], height);
                return [px, py];
            });
        } else {
            // Mutate color
            s.color.a = Math.max(0.01, Math.min(1, s.color.a + (Math.random() - 0.5) * 0.2));
            s.color.r = Math.floor(shift(s.color.r, 255));
            s.color.g = Math.floor(shift(s.color.g, 255));
            s.color.b = Math.floor(shift(s.color.b, 255));
        }

        return s;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            {
                id: 'polygonSize',
                label: 'Polygon Size (%)',
                type: 'range',
                min: 1,
                max: 100,
                defaultValue: 50,
                description: 'Controls the starting size of the edge-guided polygons.'
            },
            {
                id: 'polygonMovement',
                label: 'Polygon Movement (%)',
                type: 'range',
                min: 1,
                max: 100,
                defaultValue: 50,
                description: 'Controls the volatility and movement distance of vertices per iteration.'
            }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Edge-Guided Polygons (輪郭追従ポリゴン)",
            shortDescription: "ソーベル・フィルタによるエッジ検出を用いて、画像の輪郭部分にポリゴンを集中させます。",
            detailDescription: "「Smart Guided Polygons」を進化させたアルゴリズムです。生成を開始する前に元画像の輪郭（エッジマップ）を計算しておきます。新しいポリゴンを配置したり形を変形させたりする際、リジェクション・サンプリングという手法を用いて、「直線の輪郭・境界線」に向かって強く引き寄せられるように制御します。結果として輪郭がバシッと決まったシャープなベクター画が生成されます。"
        };
    }

    reset() {
        this.currentError = null;
        this.shapes = [];
        this.edgeMap = null;
    }
}
