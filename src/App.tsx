import { useState, useRef, useEffect } from 'react'
import ControlPanel from './components/ControlPanel'
import { LocalHeuristicOptimizer } from './optimizer/LocalHeuristicOptimizer'
import { DotGridOptimizer } from './optimizer/DotGridOptimizer'
import { GuidedPolygonOptimizer } from './optimizer/GuidedPolygonOptimizer'
import { EdgeGuidedPolygonOptimizer } from './optimizer/EdgeGuidedPolygonOptimizer'
import { QuadtreeOptimizer } from './optimizer/QuadtreeOptimizer'
import { EvolutionaryBezierOptimizer } from './optimizer/EvolutionaryBezierOptimizer'
import { AutoTraceOptimizer } from './optimizer/AutoTraceOptimizer'
import { IterativeTraceOptimizer } from './optimizer/IterativeTraceOptimizer'
import { DelaunayTriangulationOptimizer } from './optimizer/DelaunayTriangulationOptimizer'
import { VoronoiBezierOptimizer } from './optimizer/VoronoiBezierOptimizer'
import { loadImageData } from './optimizer/imageUtils'
import './index.css'

const optimizers = {
  polygon: new LocalHeuristicOptimizer(),
  guided_polygon: new GuidedPolygonOptimizer(),
  edge_guided_polygon: new EdgeGuidedPolygonOptimizer(),
  grid: new DotGridOptimizer(),
  quadtree: new QuadtreeOptimizer(),
  bezier: new EvolutionaryBezierOptimizer(),
  auto_trace: new AutoTraceOptimizer(),
  iterative_trace: new IterativeTraceOptimizer(),
  voronoi: new VoronoiBezierOptimizer(),
  delaunay: new DelaunayTriangulationOptimizer()
}

function App() {
  const [algorithm, setAlgorithm] = useState<'polygon' | 'guided_polygon' | 'edge_guided_polygon' | 'grid' | 'quadtree' | 'bezier' | 'auto_trace' | 'iterative_trace' | 'voronoi' | 'delaunay'>('delaunay')
  const [targetImage, setTargetImage] = useState<string | null>(null)
  const [targetImageData, setTargetImageData] = useState<{ data: ImageData, width: number, height: number } | null>(null)
  const [generatedSvg, setGeneratedSvg] = useState<string>('')
  const [iterations, setIterations] = useState<number>(0)
  const [maxIterations, setMaxIterations] = useState<number>(5000)

  const [optimizerParams, setOptimizerParams] = useState<Record<string, any>>(() => {
    const params: Record<string, any> = {};
    optimizers['delaunay'].getParamDefinitions().forEach(d => params[d.id] = d.defaultValue);
    return params;
  });

  const [isRunning, setIsRunning] = useState<boolean>(false)
  const [delayEnabled, setDelayEnabled] = useState<boolean>(false)
  const [delayMs, setDelayMs] = useState<number>(50)

  const stateRef = useRef({ iterations, maxIterations, optimizerParams, targetImageData, currentSvg: generatedSvg, algorithm, delayEnabled, delayMs })

  useEffect(() => {
    stateRef.current = { iterations, maxIterations, optimizerParams, targetImageData, currentSvg: generatedSvg, algorithm, delayEnabled, delayMs }
  }, [iterations, maxIterations, optimizerParams, targetImageData, generatedSvg, algorithm, delayEnabled, delayMs])

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) {
      const url = URL.createObjectURL(file)
      setTargetImage(url)
      setGeneratedSvg('')
      setIterations(0)
      setIsRunning(false)
      optimizers[algorithm].reset()

      try {
        const { imageData, width, height } = await loadImageData(url)
        // Cap max dimensions for performance to avoid laggy canvas renders
        const scale = width > 600 || height > 600 ? Math.min(600 / width, 600 / height) : 1

        if (scale < 1) {
          const img = new Image()
          img.src = url
          await new Promise((resolve) => { img.onload = resolve })
          const canvas = document.createElement('canvas')
          canvas.width = Math.floor(width * scale)
          canvas.height = Math.floor(height * scale)
          const ctx = canvas.getContext('2d', { willReadFrequently: true })
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
            setTargetImageData({ data: ctx.getImageData(0, 0, canvas.width, canvas.height), width: canvas.width, height: canvas.height })
          }
        } else {
          setTargetImageData({ data: imageData, width, height })
        }
      } catch (err) {
        console.error("Failed to parse image data", err)
        alert("Failed to read image data")
      }
    }
  }

  const handleStart = () => {
    if (!targetImageData) return
    setIsRunning(true)
  }

  const handlePause = () => {
    setIsRunning(false)
  }

  useEffect(() => {
    if (!isRunning) return

    let cancel = false

    const runLoop = async () => {
      // Loop execution bounds
      const { targetImageData, currentSvg, iterations, maxIterations, optimizerParams, algorithm, delayEnabled, delayMs } = stateRef.current
      if (!targetImageData || iterations >= maxIterations || cancel) {
        setIsRunning(false)
        return
      }

      // If delay is enabled, process 1 step per frame. Otherwise blast 5 per frame.
      const steps = delayEnabled ? 1 : Math.min(5, maxIterations - iterations)
      let newSvg = currentSvg
      let isDone = false
      let actualSteps = steps

      for (let i = 0; i < steps; i++) {
        const result = await optimizers[algorithm].step(
          targetImageData.data,
          newSvg,
          targetImageData.width,
          targetImageData.height,
          optimizerParams
        )
        newSvg = result.svg
        if (result.isFinished) {
          isDone = true
          actualSteps = i + 1
          break
        }
      }

      if (!cancel) {
        setGeneratedSvg(newSvg)
        if (isDone) {
          setIsRunning(false)
          // Adjust iterations to match what was actually done if we stopped early
          setIterations(prev => prev + actualSteps)
        } else {
          setIterations(prev => prev + steps)
          if (delayEnabled && delayMs > 0) {
            setTimeout(() => requestAnimationFrame(runLoop), delayMs)
          } else {
            requestAnimationFrame(runLoop)
          }
        }
      }
    }

    runLoop()

    return () => { cancel = true }
  }, [isRunning])

  const handleDownload = () => {
    if (!generatedSvg) return
    const blob = new Blob([generatedSvg], { type: 'image/svg+xml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'generated-art.svg'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  return (
    <div className="app-container">
      <header className="header">
        <h1>SVG Art Generator</h1>
        <p>Evolve geometric shapes intelligently using local heuristics.</p>
      </header>

      <main className="main-content">
        {/* Left Side: Controls */}
        <aside className="glass-panel">
          {!targetImage ? (
            <div className="file-upload">
              <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
              </svg>
              <p style={{ marginTop: '1rem', color: 'var(--text-primary)', fontWeight: 500 }}>Upload Target Image</p>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>PNG, JPG up to 5MB</p>
              <input type="file" accept="image/png, image/jpeg, image/webp" onChange={handleFileUpload} />
            </div>
          ) : (
            <>
              <ControlPanel
                algorithm={algorithm}
                setAlgorithm={(alg: 'polygon' | 'guided_polygon' | 'edge_guided_polygon' | 'grid' | 'quadtree' | 'bezier' | 'auto_trace' | 'iterative_trace' | 'delaunay' | 'voronoi') => {
                  if (!optimizers[alg]) {
                    console.warn(`Invalid algorithm selected: ${alg}`);
                    return;
                  }
                  setAlgorithm(alg);
                  setGeneratedSvg('');
                  setIterations(0);
                  setIsRunning(false);
                  optimizers[alg].reset();

                  // Load defaults for new algorithm
                  const newParams: Record<string, any> = {};
                  optimizers[alg].getParamDefinitions().forEach(d => newParams[d.id] = d.defaultValue);
                  setOptimizerParams(newParams);
                }}
                algorithmMeta={optimizers[algorithm].getMeta()}
                availableAlgorithms={Object.entries(optimizers).map(([id, opt]) => ({ id, name: opt.getMeta().name }))}
                maxIterations={maxIterations}
                setMaxIterations={setMaxIterations}
                paramDefs={optimizers[algorithm].getParamDefinitions()}
                optimizerParams={optimizerParams}
                setOptimizerParam={(id, val) => setOptimizerParams(prev => ({ ...prev, [id]: val }))}
                delayEnabled={delayEnabled}
                setDelayEnabled={setDelayEnabled}
                delayMs={delayMs}
                setDelayMs={setDelayMs}
                isRunning={isRunning}
                onStart={handleStart}
                onPause={handlePause}
                onDownload={handleDownload}
                hasTarget={!!targetImage}
                hasStarted={!!generatedSvg}
              />
              <div className="stats">
                <div className="stat-box">
                  <span className="stat-label">Iterations</span>
                  <span className="stat-value">{iterations}</span>
                </div>
                <div className="stat-box">
                  <span className="stat-label">Progress</span>
                  <span className="stat-value">{((iterations / maxIterations) * 100).toFixed(1)}%</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '1rem', marginTop: 'auto' }}>
                <button
                  className="btn btn-secondary"
                  onClick={() => { setGeneratedSvg(''); setIterations(0); optimizers[algorithm].reset(); }}
                  disabled={isRunning}
                  style={{ flex: 1 }}
                >
                  Restart
                </button>
                <button
                  className="btn btn-secondary"
                  onClick={() => { setTargetImage(null); setTargetImageData(null); optimizers[algorithm].reset(); }}
                  disabled={isRunning}
                  style={{ flex: 1 }}
                >
                  Change Image
                </button>
              </div>
            </>
          )}
        </aside>

        {/* Right Side: Previews */}
        <section className="glass-panel">
          <div className="preview-grid">
            <div className="preview-box">
              <h2>Target Image</h2>
              <div className="canvas-container">
                {targetImage ? (
                  <img src={targetImage} alt="Target" draggable={false} />
                ) : (
                  <p style={{ color: 'var(--text-secondary)' }}>Waiting for upload...</p>
                )}
              </div>
            </div>

            <div className="preview-box">
              <h2>Generated SVG</h2>
              <div className="canvas-container" style={{ background: generatedSvg ? 'white' : 'rgba(0,0,0,0.2)' }}>
                {generatedSvg ? (
                  <div dangerouslySetInnerHTML={{ __html: generatedSvg }} className="svg-wrapper" />
                ) : (
                  <p style={{ color: 'var(--text-secondary)' }}>No SVG generated yet</p>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  )
}

export default App
