const fs = require('fs');

const optimizerCode = fs.readFileSync('./src/optimizer/AutoTraceOptimizer.ts', 'utf8');
console.log("Reading AutoTraceOptimizer...");
