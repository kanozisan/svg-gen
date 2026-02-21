import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { svgToImageData, calculateError } from './imageUtils';

type Rgba = { r: number; g: number; b: number; a: number };

interface Polygon {
    type: 'polygon';
    color: Rgba;
    cx: number;
    cy: number;
    points: number[][]; // relative to cx, cy or absolute
}

export class GuidedPolygonOptimizer implements SvgOptimizer {
    private currentError: number | null = null;
    private shapes: Polygon[] = [];

    async step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (!currentSvg || this.currentError === null) {
            this.shapes = [];
            const initSvg = this.renderSvg(this.shapes, targetWidth, targetHeight);
            const initImg = await svgToImageData(initSvg, targetWidth, targetHeight);
            this.currentError = calculateError(targetData, initImg);
            return { svg: initSvg, isFinished: false };
        }

        let candidateShapes = this.shapes.map(s => ({
            ...s,
            color: { ...s.color }, // FIX deep copy bug!
            points: [...s.points.map(p => [...p])]
        }));
        const opRand = Math.random();

        if (candidateShapes.length === 0 || opRand < 0.3) {
            // 30% Add new smart polygon
            candidateShapes.push(this.createGuidedShape(targetData, targetWidth, targetHeight, options.mutationRate, this.shapes.length));
        } else if (opRand < 0.9) {
            // 60% Mutate existing polygon smartly
            const idx = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes[idx] = this.mutateGuidedShape(candidateShapes[idx], targetData, targetWidth, targetHeight, options.mutationRate, this.shapes.length);
        } else {
            // 10% Remove poor shapes
            const idx = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes.splice(idx, 1);
        }

        const candidateSvg = this.renderSvg(candidateShapes, targetWidth, targetHeight);
        const candidateImg = await svgToImageData(candidateSvg, targetWidth, targetHeight);
        const candidateError = calculateError(targetData, candidateImg);

        // Accept if it reduces image error (Hill Climbing)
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
            // As temperature drops (time goes on), shapes become more transparent to blend.
            // Early shapes are mostly opaque to block out colors instantly.
            a: Math.max(0.15, temperature * 0.9 + (Math.random() * 0.1))
        };
    }

    private createGuidedShape(targetData: ImageData, width: number, height: number, mutationRate: number, shapesCount: number): Polygon {
        // Temperature goes from 1.0 (start) down to 0.05 (late)
        const temperature = Math.max(0.05, 1.0 - (shapesCount / 800));

        // Pick a random focal point
        const cx = Math.random() * width;
        const cy = Math.random() * height;

        // Sample exact color from original image at the focal point
        const color = this.sampleColor(targetData, cx, cy, width, temperature);

        // Coarse-to-fine: Max radius scales with temperature
        // Start massive (up to 40% of screen) to fill solid background colors, ending tiny (2% of screen)
        const maxRadius = Math.max(6, Math.min(width, height) * (mutationRate / 100) * 0.4 * temperature);
        const size = Math.random() * maxRadius + 4;

        const numVertices = Math.floor(Math.random() * 4) + 3; // 3 to 6 vertices
        const points: number[][] = [];

        // Generate convex polygons by ordering the angles
        for (let i = 0; i < numVertices; i++) {
            const angle = (i / numVertices) * Math.PI * 2 + (Math.random() * 0.5);
            const r = size * (0.5 + Math.random() * 0.5);
            points.push([
                cx + Math.cos(angle) * r,
                cy + Math.sin(angle) * r
            ]);
        }

        return { type: 'polygon', color, cx, cy, points };
    }

    private mutateGuidedShape(shape: Polygon, targetData: ImageData, width: number, height: number, rate: number, shapesCount: number): Polygon {
        const temperature = Math.max(0.05, 1.0 - (shapesCount / 800));

        const s = {
            ...shape,
            color: { ...shape.color }, // FIX deep copy bug!
            points: shape.points.map(p => [...p])
        };
        const maxShift = Math.max(1, Math.min(width, height) * (rate / 100) * 0.1 * temperature);

        const shift = (val: number, bound: number) => {
            let n = val + (Math.random() - 0.5) * maxShift;
            return Math.max(0, Math.min(bound, n));
        };

        const r = Math.random();

        if (r < 0.3) {
            // 30% chance to just slightly move the whole polygon and re-sample the color
            s.cx = shift(s.cx, width);
            s.cy = shift(s.cy, height);

            // Re-sample color based on new center to ensure it matches the image!
            const newColor = this.sampleColor(targetData, s.cx, s.cy, width, temperature);
            s.color = { ...newColor, a: s.color.a }; // keep old opacity

            // shift all points relative to the movement
            const dx = s.cx - shape.cx;
            const dy = s.cy - shape.cy;
            s.points = s.points.map(p => [p[0] + dx, p[1] + dy]);

        } else if (r < 0.6) {
            // 30% chance to mutate vertices for shape fitting
            s.points = s.points.map(p => [shift(p[0], width), shift(p[1], height)]);
        } else {
            // 40% chance to tweak opacity or slight color deviation
            s.color.a = Math.max(0.01, Math.min(1, s.color.a + (Math.random() - 0.5) * 0.2));
            s.color.r = Math.floor(shift(s.color.r, 255));
            s.color.g = Math.floor(shift(s.color.g, 255));
            s.color.b = Math.floor(shift(s.color.b, 255));
        }

        return s;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [{
            id: 'mutationRate',
            label: 'Mutation Rate',
            type: 'range',
            min: 1,
            max: 100,
            defaultValue: 20,
            description: 'Higher values = larger leaps in shape evolution (good for early stages). Lower values = fine-tuning.'
        }];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Smart Guided Polygons (スポイト進化)",
            shortDescription: "ランダムに置いたポリゴンの色を、元の画像から直接スポイトして正確な色で塗ります。",
            detailDescription: "従来の進化計算（Random Polygons）を賢く改良したアルゴリズムです。ポリゴンを変異させるときに、元の画像における「ポリゴンの中心座標」の色をサンプリング（スポイト）して塗りつぶします。ランダムな色を試す無駄が省けるため、キャンバス上に素早く正確な色面が広がっていきます。"
        };
    }

    reset() {
        this.currentError = null;
        this.shapes = [];
    }
}
