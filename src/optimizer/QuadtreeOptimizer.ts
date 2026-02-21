import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';

type Rgba = { r: number; g: number; b: number; a: number };

interface QuadNode {
    x: number;
    y: number;
    w: number;
    h: number;
    color: Rgba;
    error: number; // Sum of Squared Errors
}

export class QuadtreeOptimizer implements SvgOptimizer {
    private leafNodes: QuadNode[] = [];
    private targetData: ImageData | null = null;
    private targetWidth = 0;
    private targetHeight = 0;

    async step(
        targetData: ImageData,
        _currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        if (this.leafNodes.length === 0 || this.targetWidth !== targetWidth) {
            this.targetData = targetData;
            this.targetWidth = targetWidth;
            this.targetHeight = targetHeight;
            const root = this.createNode(0, 0, targetWidth, targetHeight);
            this.leafNodes = [root];
            return { svg: this.renderSvg(this.leafNodes), isFinished: false };
        }

        // Determine how many splits per step based on mutation rate (1 to 50 splits)
        // Determine how many splits per step based on splitsPerStep parameter (1 to 50 splits)
        // High splitsPerStep = splits faster per iteration visually.
        const splitsPerStep = Math.max(1, Math.floor(options.splitsPerStep ?? 25));
        let finished = true;

        for (let i = 0; i < splitsPerStep; i++) {
            // Find node with highest error to split
            let maxErrorIdx = -1;
            let maxError = -1;

            // Simple array scan is performant enough for thousands of nodes in JS
            for (let j = 0; j < this.leafNodes.length; j++) {
                const node = this.leafNodes[j];
                // Only split if error is significant and size is > 2 pixels
                if (node.error > 1000 && node.w > 2 && node.h > 2) {
                    if (node.error > maxError) {
                        maxError = node.error;
                        maxErrorIdx = j;
                    }
                }
            }

            if (maxErrorIdx !== -1) {
                finished = false; // We found something to split
                const nodeToSplit = this.leafNodes.splice(maxErrorIdx, 1)[0];

                const w2 = Math.floor(nodeToSplit.w / 2);
                const h2 = Math.floor(nodeToSplit.h / 2);
                const w2_rem = nodeToSplit.w - w2;
                const h2_rem = nodeToSplit.h - h2;

                const nw = this.createNode(nodeToSplit.x, nodeToSplit.y, w2, h2);
                const ne = this.createNode(nodeToSplit.x + w2, nodeToSplit.y, w2_rem, h2);
                const sw = this.createNode(nodeToSplit.x, nodeToSplit.y + h2, w2, h2_rem);
                const se = this.createNode(nodeToSplit.x + w2, nodeToSplit.y + h2, w2_rem, h2_rem);

                this.leafNodes.push(nw, ne, sw, se);
            } else {
                break; // Nothing left to split
            }
        }

        return { svg: this.renderSvg(this.leafNodes), isFinished: finished };
    }

    private createNode(x: number, y: number, w: number, h: number): QuadNode {
        const data = this.targetData!.data;
        const width = this.targetWidth;

        // 1. Calculate average color
        let sumR = 0, sumG = 0, sumB = 0;
        let count = 0;

        for (let py = y; py < y + h; py++) {
            for (let px = x; px < x + w; px++) {
                const idx = (py * width + px) * 4;
                sumR += data[idx];
                sumG += data[idx + 1];
                sumB += data[idx + 2];
                count++;
            }
        }

        const avgR = sumR / count;
        const avgG = sumG / count;
        const avgB = sumB / count;

        // 2. Calculate variance (Sum of Squared Errors)
        let error = 0;
        for (let py = y; py < y + h; py++) {
            for (let px = x; px < x + w; px++) {
                const idx = (py * width + px) * 4;
                const dr = data[idx] - avgR;
                const dg = data[idx + 1] - avgG;
                const db = data[idx + 2] - avgB;
                error += (dr * dr + dg * dg + db * db);
            }
        }

        return {
            x, y, w, h,
            color: { r: Math.round(avgR), g: Math.round(avgG), b: Math.round(avgB), a: 1 },
            error: error
        };
    }

    private renderSvg(nodes: QuadNode[]): string {
        const inner = nodes.map(n => {
            const fill = `rgb(${n.color.r},${n.color.g},${n.color.b})`;
            return `<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" fill="${fill}" />`;
        }).join('');

        return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.targetWidth} ${this.targetHeight}">${inner}</svg>`;
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            { id: 'minSize', label: 'Min Square Size (px)', type: 'number', min: 2, max: 50, defaultValue: 4, description: 'Smallest allowed square size' },
            { id: 'maxSplitsPerStep', label: 'Splits Per Step', type: 'range', min: 1, max: 100, defaultValue: 25, description: 'How many squares to divide per iteration' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Quadtree Subdivision (数学的分割)",
            shortDescription: "画像の色分散を計算し、複雑な部分だけを自動的に細かく四角形に分割していきます。",
            detailDescription: "完全に計算ベースの（ランダム要素のない）アルゴリズムです。画像を4つの正方形（象限）に分割し、それぞれのエリア内における「色のばらつき（分散値）」を計算します。もし分散値が高ければ（＝色々な色が混ざっていれば）さらに4つに分割し、色が均一なエリアなら分割をストップします。非常に高速に収束し、モダンなモザイクアート風の仕上がりになります。"
        };
    }

    reset() {
        this.leafNodes = [];
        this.targetData = null;
    }
}
