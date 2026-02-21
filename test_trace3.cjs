const fs = require('fs');
const { PNG } = require('pngjs');

async function debugAutoTrace() {
    const imgPath = './images/nico2.png';
    const dataObj = fs.readFileSync(imgPath);
    const png = PNG.sync.read(dataObj);
    const w = png.width;
    const h = png.height;
    const data = png.data;

    console.log(`Loaded nico2.png: ${w}x${h}`);

    // Simulate palette extraction
    const colorCounts = new Map();
    const step = 4 * 5;
    let transparentCount = 0;
    for (let i = 0; i < data.length; i += step) {
        if (data[i + 3] < 128) {
            transparentCount++;
            continue;
        }
        const qr = data[i] >> 3, qg = data[i + 1] >> 3, qb = data[i + 2] >> 3;
        const key = (qr << 10) | (qg << 5) | qb;
        const existing = colorCounts.get(key);
        if (existing) existing.count++;
        else colorCounts.set(key, { r: data[i], g: data[i + 1], b: data[i + 2], count: 1 });
    }

    console.log(`Transparent pixels sampled: ${transparentCount}`);

    const sortedColors = Array.from(colorCounts.values()).sort((a, b) => b.count - a.count);
    const palette = [];
    const maxColors = 32;
    for (const c of sortedColors) {
        let isUnique = true;
        for (const p of palette) {
            const dist = Math.abs(p.r - c.r) + Math.abs(p.g - c.g) + Math.abs(p.b - c.b);
            const threshold = Math.max(15, 80 - (maxColors * 1.5));
            if (dist < threshold) { isUnique = false; break; }
        }
        if (isUnique) palette.push({ r: c.r, g: c.g, b: c.b });
        if (palette.length >= maxColors) break;
    }

    console.log(`Palette extracted: ${palette.length} colors`);

    // Quantized grid
    const qGrid = Array.from({ length: h }, () => new Array(w).fill(-1));
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            if (data[idx + 3] < 128) continue;
            let bestIdx = 0, minDist = Infinity;
            for (let i = 0; i < palette.length; i++) {
                const c = palette[i];
                const dist = Math.abs(data[idx] - c.r) + Math.abs(data[idx + 1] - c.g) + Math.abs(data[idx + 2] - c.b);
                if (dist < minDist) { minDist = dist; bestIdx = i; }
            }
            qGrid[y][x] = bestIdx;
        }
    }

    // Trace Moore
    function traceMooreContour(grid, visited, sx, sy, w, h) {
        const contour = [];
        let cx = sx, cy = sy;
        const dirs = [
            { dx: -1, dy: 0 }, { dx: -1, dy: -1 }, { dx: 0, dy: -1 }, { dx: 1, dy: -1 },
            { dx: 1, dy: 0 }, { dx: 1, dy: 1 }, { dx: 0, dy: 1 }, { dx: -1, dy: 1 }
        ];
        let backtrackDir = 0;
        let iterations = 0;

        while (iterations < 50000) {
            contour.push({ x: cx, y: cy });
            visited.add(`${cx},${cy}`);
            let foundNext = false, checkDir = (backtrackDir + 1) % 8;
            for (let i = 0; i < 8; i++) {
                const currDir = (checkDir + i) % 8;
                const nx = cx + dirs[currDir].dx;
                const ny = cy + dirs[currDir].dy;
                if (nx >= 0 && nx < w && ny >= 0 && ny < h && grid[ny][nx]) {
                    cx = nx; cy = ny;
                    backtrackDir = (currDir + 4) % 8;
                    foundNext = true;
                    break;
                }
            }
            if (!foundNext || (cx === sx && cy === sy)) break;
            iterations++;
        }
        return contour;
    }

    function simplifyContour(points, epsilon) {
        if (points.length <= 2) return points;
        const simplified = [points[0]];
        for (let i = 1; i < points.length - 1; i++) {
            const p = points[i];
            const prev = simplified[simplified.length - 1];
            const dist = Math.sqrt(Math.pow(p.x - prev.x, 2) + Math.pow(p.y - prev.y, 2));
            if (dist > epsilon) simplified.push(p);
        }
        simplified.push(points[points.length - 1]);
        if (simplified.length < 3) return [];
        return simplified;
    }

    // Extract
    const paths = [];
    for (let i = 0; i < palette.length; i++) {
        const grid = Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => qGrid[y][x] === i));
        const visited = new Set();
        let colorPathsAdded = 0;

        for (let y = 1; y < h - 1; y++) {
            for (let x = 1; x < w - 1; x++) {
                if (grid[y][x] && !visited.has(`${x},${y}`) && !grid[y][x - 1]) {
                    const contour = traceMooreContour(grid, visited, x, y, w, h);
                    if (contour.length > 2) {
                        const simplified = simplifyContour(contour, 1.5);
                        if (simplified.length > 2) {
                            let minX = w, minY = h, maxX = 0, maxY = 0;
                            simplified.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
                            const area = (maxX - minX) * (maxY - minY);
                            if (area >= 10) {
                                let d = `M ${(simplified[0].x + simplified[simplified.length - 1].x) / 2},${(simplified[0].y + simplified[simplified.length - 1].y) / 2} `;
                                for (let j = 0; j < simplified.length; j++) {
                                    const p1 = simplified[j];
                                    const p2 = simplified[(j + 1) % simplified.length];
                                    const midX = (p1.x + p2.x) / 2;
                                    const midY = (p1.y + p2.y) / 2;
                                    d += `Q ${p1.x},${p1.y} ${midX},${midY} `;
                                }
                                d += 'Z';
                                const pathStr = `<path d="${d}" fill="rgb(${palette[i].r},${palette[i].g},${palette[i].b})" stroke="rgb(${palette[i].r},${palette[i].g},${palette[i].b})" stroke-width="1.5" stroke-linejoin="round" />`;
                                paths.push({ colorIdx: i, rgb: palette[i], area: area, len: contour.length, str: pathStr });
                                colorPathsAdded++;
                            }
                        }
                    }
                }
            }
        }
        console.log(`Color ${i} rgb(${palette[i].r},${palette[i].g},${palette[i].b}): Added ${colorPathsAdded} paths`);
    }

    // Sort and analyze
    paths.sort((a, b) => b.area - a.area);
    console.log("Top 10 largest paths:");
    paths.slice(0, 10).forEach((p, idx) => {
        console.log(`#${idx}: ColorIdx=${p.colorIdx} RGB=${p.rgb.r},${p.rgb.g},${p.rgb.b} Area=${p.area} Length=${p.len}`);
    });

    fs.writeFileSync('test_output.svg', `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${paths.map(p => p.str).join('')}</svg>`);
    console.log("Wrote test_output.svg");
}

debugAutoTrace();
