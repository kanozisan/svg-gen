import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { svgToImageData, calculateError } from './imageUtils';

type Rgba = { r: number; g: number; b: number; a: number };

interface BaseShape {
    color: Rgba;
}
interface Polygon extends BaseShape { type: 'polygon'; points: number[][]; }

interface Circle extends BaseShape { type: 'circle'; cx: number; cy: number; r: number; }
interface Rect extends BaseShape { type: 'rect'; x: number; y: number; w: number; h: number; }

type Shape = Circle | Rect | Polygon;

export class LocalHeuristicOptimizer implements SvgOptimizer {
    private currentError: number | null = null;
    private shapes: Shape[] = [];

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

        // Clone shapes array and objects for mutation
        let candidateShapes = this.shapes.map(s => ({ ...s }));

        // Choose an operation: Add (30%), Mutate (60%), Remove (10%)
        const opRand = Math.random();

        if (candidateShapes.length === 0 || opRand < 0.3) {
            // Add new shape
            candidateShapes.push(this.createRandomShape(targetWidth, targetHeight, options.mutationRate));
        } else if (opRand < 0.9) {
            // Mutate existing shape
            const idx = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes[idx] = this.mutateShape(candidateShapes[idx], targetWidth, targetHeight, options.mutationRate);
        } else {
            // Remove a shape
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

    private renderSvg(shapes: Shape[], width: number, height: number): string {
        const inner = shapes.map(s => {
            const fill = `rgba(${s.color.r},${s.color.g},${s.color.b},${s.color.a})`;
            if (s.type === 'circle') {
                return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="${fill}" />`;
            } else if (s.type === 'rect') {
                return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${fill}" />`;
            } else if (s.type === 'polygon') {
                const pts = s.points.map(p => `${p[0]},${p[1]}`).join(' ');
                return `<polygon points="${pts}" fill="${fill}" />`;
            }
            return '';
        }).join('');

        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${inner}</svg>`;
    }

    private createRandomShape(width: number, height: number, mutationRate: number): Shape {
        // 90% chance to be a polygon, 5% circle, 5% rect (mostly polygon)
        const types: Shape['type'][] = ['polygon', 'polygon', 'polygon', 'polygon', 'polygon', 'polygon', 'polygon', 'polygon', 'circle', 'rect'];
        const type = types[Math.floor(Math.random() * types.length)];
        const color = { r: this.rand(256), g: this.rand(256), b: this.rand(256), a: Math.random() * 0.4 + 0.1 };
        const scale = (mutationRate / 100) * 0.5 + 0.05;

        if (type === 'circle') {
            return {
                type, color,
                cx: this.rand(width), cy: this.rand(height),
                r: this.rand(Math.min(width, height) * scale)
            };
        } else if (type === 'rect') {
            return {
                type, color,
                x: this.rand(width), y: this.rand(height),
                w: this.rand(width * scale * 2), h: this.rand(height * scale * 2)
            };
        } else { // polygon
            const px = this.rand(width);
            const py = this.rand(height);
            const s = Math.min(width, height) * scale * 2;

            // Randomize number of vertices between 3 and 7 for organic shapes
            const numVertices = Math.floor(Math.random() * 5) + 3;
            const points = Array.from({ length: numVertices }).map(() => [
                px + (Math.random() - 0.5) * s,
                py + (Math.random() - 0.5) * s
            ]);

            return {
                type: 'polygon', color,
                points
            };
        }
    }

    private mutateShape(shape: Shape, width: number, height: number, rate: number): Shape {
        const s = { ...shape }; // clone
        // Scale mutation intensity by the rate. Max shift is e.g. 20% of canvas
        const maxShift = Math.max(1, Math.min(width, height) * (rate / 100) * 0.2);

        const shift = (val: number, bound: number) => {
            let n = val + (Math.random() - 0.5) * maxShift;
            return Math.max(0, Math.min(bound, n));
        };

        // 20% chance to only mutate colors
        if (Math.random() < 0.2) {
            s.color = {
                r: Math.floor(shift(s.color.r, 255)),
                g: Math.floor(shift(s.color.g, 255)),
                b: Math.floor(shift(s.color.b, 255)),
                a: Math.max(0.01, Math.min(1, s.color.a + (Math.random() - 0.5) * 0.1))
            };
            return s;
        }

        if (s.type === 'circle') {
            s.cx = shift(s.cx, width);
            s.cy = shift(s.cy, height);
            s.r = Math.max(1, shift(s.r, Math.min(width, height)));
        } else if (s.type === 'rect') {
            s.x = shift(s.x, width);
            s.y = shift(s.y, height);
            s.w = Math.max(1, shift(s.w, width));
            s.h = Math.max(1, shift(s.h, height));
        } else if (s.type === 'polygon') {
            s.points = s.points.map(p => [shift(p[0], width), shift(p[1], height)]);
        }

        return s;
    }

    private rand(max: number) {
        return Math.floor(Math.random() * max);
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
            name: "Random Polygons / Legacy (完全ランダム進化)",
            shortDescription: "完全にランダムにポリゴンを配置・変形・色付けし、偶然の一致を待ちます。",
            detailDescription: "最もシンプルで原始的な山登り法（Hill Climbing）アルゴリズムです。画面上にランダムなポリゴンを置き、頂点の位置も色もデタラメに変化（突然変異）させます。もし偶然、元の画像に近づけばその変異を採用し、遠ざかれば破棄します。収束には非常に時間がかかりますが、時には思いがけない抽象劇なアートを生み出します。"
        };
    }

    reset() {
        this.currentError = null;
        this.shapes = [];
    }
}
