import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';
import { calculateError } from './imageUtils';

interface AmoebaShape {
    cx: number;
    cy: number;
    radii: number[];
    color: { r: number, g: number, b: number, a: number };
}

export class EvolutionaryBezierOptimizer implements SvgOptimizer {
    private bestShapes: AmoebaShape[] = [];
    private svgNamespace = 'http://www.w3.org/2000/svg';
    private currentError = Infinity;
    private canvas: HTMLCanvasElement;
    private ctx: CanvasRenderingContext2D;

    constructor() {
        this.canvas = document.createElement('canvas');
        this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
    }

    async step(
        targetData: ImageData,
        _currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (this.currentError === Infinity) {
            this.canvas.width = targetWidth;
            this.canvas.height = targetHeight;
        }

        const temperature = Math.max(0.1, 1.0 - (this.bestShapes.length / 500));

        let candidateShapes = JSON.parse(JSON.stringify(this.bestShapes));

        if (Math.random() < 0.2 || candidateShapes.length === 0) {
            candidateShapes.push(this.createAmoeba(targetWidth, targetHeight, targetData.data, temperature));
        } else {
            const index = Math.floor(Math.random() * candidateShapes.length);
            candidateShapes[index] = this.mutateAmoeba(candidateShapes[index], targetWidth, targetHeight, options.mutationRate, temperature);
        }

        const candidateSvg = this.renderSvg(candidateShapes, targetWidth, targetHeight);

        const img = new Image();
        const svgBlob = new Blob([candidateSvg], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);

        await new Promise((resolve) => {
            img.onload = resolve;
            img.src = url;
            img.onerror = resolve;
        });

        this.ctx.fillStyle = 'white';
        this.ctx.fillRect(0, 0, targetWidth, targetHeight);
        this.ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
        URL.revokeObjectURL(url);

        const candidateData = this.ctx.getImageData(0, 0, targetWidth, targetHeight);
        const candidateError = calculateError(targetData, candidateData);

        if (candidateError < this.currentError) {
            this.bestShapes = candidateShapes;
            this.currentError = candidateError;
        }

        return { svg: this.renderSvg(this.bestShapes, targetWidth, targetHeight), isFinished: false };
    }

    private createAmoeba(width: number, height: number, data: Uint8ClampedArray, temperature: number): AmoebaShape {
        const cx = Math.random() * width;
        const cy = Math.random() * height;

        const px = Math.floor(cx);
        const py = Math.floor(cy);
        let r = 0, g = 0, b = 0;
        if (px >= 0 && px < width && py >= 0 && py < height) {
            const idx = (py * width + px) * 4;
            r = data[idx];
            g = data[idx + 1];
            b = data[idx + 2];
        }

        // 6 points for the amoeba, creating smooth blob
        const numPoints = 6;
        const maxRadius = Math.max(10, Math.min(width, height) * 0.3 * temperature);
        const radii = [];
        for (let i = 0; i < numPoints; i++) {
            radii.push(Math.random() * maxRadius + 5);
        }

        return {
            cx, cy, radii,
            color: { r, g, b, a: Math.random() * 0.5 + 0.1 }
        };
    }

    private mutateAmoeba(shape: AmoebaShape, width: number, height: number, mutationRate: number, temperature: number): AmoebaShape {
        const s = { ...shape, radii: [...shape.radii], color: { ...shape.color } };
        const shift = Math.max(1, (mutationRate / 100) * 50 * temperature);

        const rValue = Math.random();

        if (rValue < 0.2) {
            s.cx = Math.max(0, Math.min(width, s.cx + (Math.random() * shift * 2 - shift)));
            s.cy = Math.max(0, Math.min(height, s.cy + (Math.random() * shift * 2 - shift)));
        } else if (rValue < 0.6) {
            const idx = Math.floor(Math.random() * s.radii.length);
            s.radii[idx] = Math.max(2, s.radii[idx] + (Math.random() * shift * 2 - shift));
        } else {
            s.color.a = Math.max(0.1, Math.min(1.0, s.color.a + (Math.random() * 0.2 - 0.1)));
        }

        return s;
    }

    private renderSvg(shapes: AmoebaShape[], width: number, height: number): string {
        const paths = shapes.map(s => {
            const points = [];
            for (let i = 0; i < s.radii.length; i++) {
                const angle = (i * 2 * Math.PI) / s.radii.length;
                points.push({
                    x: s.cx + Math.cos(angle) * s.radii[i],
                    y: s.cy + Math.sin(angle) * s.radii[i]
                });
            }

            // Create smooth quadratic bezier loop
            let d = `M ${(points[0].x + points[points.length - 1].x) / 2},${(points[0].y + points[points.length - 1].y) / 2} `;
            for (let i = 0; i < points.length; i++) {
                const p1 = points[i];
                const p2 = points[(i + 1) % points.length];
                const midX = (p1.x + p2.x) / 2;
                const midY = (p1.y + p2.y) / 2;
                d += `Q ${p1.x},${p1.y} ${midX},${midY} `;
            }
            d += 'Z';

            const fill = `rgba(${s.color.r},${s.color.g},${s.color.b},${s.color.a})`;
            return `<path d="${d}" fill="${fill}" />`;
        }).join('');

        return `<svg xmlns="${this.svgNamespace}" viewBox="0 0 ${width} ${height}">${paths}</svg>`;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [{
            id: 'mutationRate',
            label: 'Curve Mutation Amount (%)',
            type: 'range',
            min: 1,
            max: 100,
            defaultValue: 50,
            description: 'Controls the jiggle distance and shape shifting of the smoothed blobs per iteration'
        }];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Evolutionary Bezier (アメーバ・シェイプ)",
            shortDescription: "滑らかなベジェ曲線（アメーバのような形）を進化計算で変化させます。",
            detailDescription: "ランダムに生成された滑らかなベジェ曲線を、少しずつ「突然変異（コントロールポイントや色の微小な変更）」させながら評価する進化的アルゴリズムです。変異した結果、元の画像に近づけば（誤差が減れば）その形を採用し、ダメなら元の形に戻して再試行を繰り返します。結果として、ジャギーの無いツルツルとした美しいSVGが生成されます。"
        };
    }

    reset() {
        this.bestShapes = [];
        this.currentError = Infinity;
    }
}
