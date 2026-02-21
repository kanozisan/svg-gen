export const loadImageData = async (url: string): Promise<{ imageData: ImageData; width: number; height: number }> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'Anonymous';
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return reject(new Error('Failed to get 2d context'));
            ctx.drawImage(img, 0, 0);
            resolve({ imageData: ctx.getImageData(0, 0, img.width, img.height), width: img.width, height: img.height });
        };
        img.onerror = reject;
        img.src = url;
    });
};

export const svgToImageData = async (svgString: string, width: number, height: number): Promise<ImageData> => {
    return new Promise((resolve, reject) => {
        const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return reject(new Error('Failed to get 2d context'));
            ctx.fillStyle = 'white'; // default background
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);
            URL.revokeObjectURL(url);
            resolve(ctx.getImageData(0, 0, width, height));
        };
        img.onerror = (e) => {
            URL.revokeObjectURL(url);
            reject(e);
        };
        img.src = url;
    });
};

/**
 * Calculates Root Mean Square Error between two image datasets.
 * A lower score means the images are more similar.
 */
export const calculateError = (img1: ImageData, img2: ImageData): number => {
    const data1 = img1.data;
    const data2 = img2.data;
    let sum = 0;
    // Simple RGB comparison (ignoring alpha as we render on white background)
    for (let i = 0; i < data1.length; i += 4) {
        const r = data1[i] - data2[i];
        const g = data1[i + 1] - data2[i + 1];
        const b = data1[i + 2] - data2[i + 2];
        sum += r * r + g * g + b * b;
    }
    return Math.sqrt(sum / (data1.length / 4));
};

/**
 * Computes a grayscale edge map using a Sobel filter.
 * Returns a Float32Array of the same length as pixels (width * height),
 * where each value is the edge magnitude.
 */
export const computeEdgeMap = (img: ImageData): Float32Array => {
    const { width, height, data } = img;
    const edges = new Float32Array(width * height);

    // Convert to grayscale first to simplify edge detection
    const gray = new Float32Array(width * height);
    for (let i = 0; i < width * height; i++) {
        const r = data[i * 4];
        const g = data[i * 4 + 1];
        const b = data[i * 4 + 2];
        gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    // Sobel kernels
    const kX = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
    const kY = [-1, -2, -1, 0, 0, 0, 1, 2, 1];

    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            let sumX = 0;
            let sumY = 0;

            // Apply 3x3 kernel
            for (let ky = -1; ky <= 1; ky++) {
                for (let kx = -1; kx <= 1; kx++) {
                    const pixel = gray[(y + ky) * width + (x + kx)];
                    const weightIdx = (ky + 1) * 3 + (kx + 1);
                    sumX += pixel * kX[weightIdx];
                    sumY += pixel * kY[weightIdx];
                }
            }

            const magnitude = Math.sqrt(sumX * sumX + sumY * sumY);
            edges[y * width + x] = magnitude;
        }
    }

    // Normalize
    let maxMag = 0;
    for (let i = 0; i < edges.length; i++) {
        if (edges[i] > maxMag) maxMag = edges[i];
    }
    if (maxMag > 0) {
        for (let i = 0; i < edges.length; i++) {
            edges[i] /= maxMag;
        }
    }

    return edges;
};
