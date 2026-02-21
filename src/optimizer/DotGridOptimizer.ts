import type { SvgOptimizer, OptimizerParamDef, SvgOptimizerResult } from './SvgOptimizer';

export class DotGridOptimizer implements SvgOptimizer {
    private rects: string[] = [];
    private filled = new Set<string>();
    private gridSize = 10;
    private width = 0;
    private cols = 0;
    private rows = 0;

    async step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult> {

        // Initialize or reset if size changed
        if (this.rects.length === 0 || !currentSvg || this.width !== targetWidth || this.gridSize !== options.gridSize) {
            this.width = targetWidth;

            // Use the parameter defined in getParamDefinitions
            this.gridSize = options.gridSize ?? 10;

            this.cols = Math.ceil(targetWidth / this.gridSize);
            this.rows = Math.ceil(targetHeight / this.gridSize);
            this.filled.clear();
            this.rects = [];
        }

        const totalCells = this.cols * this.rows;
        if (this.filled.size >= totalCells) {
            return { svg: currentSvg, isFinished: true }; // Done drawing
        }

        // Process a batch of cells randomly
        const batchSize = Math.min(20, totalCells - this.filled.size);
        for (let i = 0; i < batchSize; i++) {
            let x, y, key;
            // Find a random empty cell
            do {
                x = Math.floor(Math.random() * this.cols);
                y = Math.floor(Math.random() * this.rows);
                key = `${x},${y}`;
            } while (this.filled.has(key));

            this.filled.add(key);

            const px = x * this.gridSize;
            const py = y * this.gridSize;

            // Sample center pixel of the grid block from the original image
            const cx = Math.min(px + Math.floor(this.gridSize / 2), targetWidth - 1);
            const cy = Math.min(py + Math.floor(this.gridSize / 2), targetHeight - 1);

            const idx = (cy * targetWidth + cx) * 4;
            const r = targetData.data[idx];
            const g = targetData.data[idx + 1];
            const b = targetData.data[idx + 2];

            const color = `rgb(${r},${g},${b})`;

            // Calculate size based on dotSize parameter (percentage)
            const dotScale = (options.dotSize ?? 80) / 100;
            const actualSize = this.gridSize * dotScale;
            const offset = (this.gridSize - actualSize) / 2;

            // Check if we should draw circles or squares
            const isCircle = options.isCircle ?? true;
            const rx = isCircle ? actualSize / 2 : 0;

            this.rects.push(`<rect x="${px + offset}" y="${py + offset}" width="${Math.max(1, actualSize)}" height="${Math.max(1, actualSize)}" fill="${color}" rx="${rx}" />`);
        }

        // Wrap the dots in an SVG container
        return {
            svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${targetWidth} ${targetHeight}" style="background: #111;">${this.rects.join('')}</svg>`,
            isFinished: this.filled.size >= totalCells
        };
    }

    getParamDefinitions(): OptimizerParamDef[] {
        return [
            { id: 'gridSize', label: 'Grid Size (px)', type: 'number', min: 4, max: 100, defaultValue: 10, description: 'Size of each grid cell' },
            { id: 'dotSize', label: 'Dot Scale (%)', type: 'number', min: 10, max: 200, defaultValue: 80, description: 'Size of dot relative to grid cell' },
            { id: 'isCircle', label: 'Round Dots (円形)', type: 'checkbox', defaultValue: true, description: 'If checked, renders circles. If unchecked, renders squares.' }
        ];
    }

    getMeta(): import('./SvgOptimizer').OptimizerMetadata {
        return {
            name: "Dot Grid (Pixel Art)",
            shortDescription: "均等なグリッド状にドットを配置し、レトロなドット絵風のアートを生成します。",
            detailDescription: "対象画像をマス目（グリッド）状に分割し、順番にドットを打っていくシンプルなアルゴリズムです。ピクセルアートやモザイク画のような表現に最適です。指定したグリッドサイズに従って画像をスキャンし、すべてのマス目を埋め終わると自動的に生成が停止します。"
        };
    }

    reset() {
        this.rects = [];
        this.filled.clear();
    }
}
