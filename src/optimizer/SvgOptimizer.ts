export type OptimizerParamType = 'range' | 'number' | 'checkbox';

export interface OptimizerParamDef {
    id: string;
    label: string;
    type: OptimizerParamType;
    min?: number;
    max?: number;
    step?: number;
    defaultValue: any;
    description?: string;
}

export interface OptimizerMetadata {
    name: string;
    shortDescription: string;
    detailDescription: string;
}

export interface SvgOptimizerResult {
    svg: string;
    isFinished: boolean; // True if the algorithm has naturally concluded
}

export interface SvgOptimizer {
    /**
     * Performs one iteration of optimization
     * @param targetData The pixel data of the target image
     * @param currentSvg The current best SVG string
     * @param targetWidth The width of the target image
     * @param targetHeight The height of the target image
     * @param options Optimization parameters
     * @returns A promise that resolves to the new SVG string and completion status
     */
    step(
        targetData: ImageData,
        currentSvg: string,
        targetWidth: number,
        targetHeight: number,
        options: Record<string, any>
    ): Promise<SvgOptimizerResult>;

    /**
     * Returns the metadata (name, descriptions) for this optimizer.
     */
    getMeta(): OptimizerMetadata;

    /**
     * Resets the optimizer's internal state
     */
    reset(): void;
}
