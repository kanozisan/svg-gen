import React, { useState, useEffect } from 'react'
import type { OptimizerParamDef, OptimizerMetadata } from '../optimizer/SvgOptimizer'

interface Props {
    algorithm: 'polygon' | 'guided_polygon' | 'edge_guided_polygon' | 'grid' | 'quadtree' | 'bezier' | 'auto_trace' | 'iterative_trace' | 'delaunay' | 'voronoi'
    setAlgorithm: (v: 'polygon' | 'guided_polygon' | 'edge_guided_polygon' | 'grid' | 'quadtree' | 'bezier' | 'auto_trace' | 'iterative_trace' | 'delaunay' | 'voronoi') => void
    algorithmMeta: OptimizerMetadata
    availableAlgorithms: { id: string, name: string }[]
    maxIterations: number
    setMaxIterations: (v: number) => void
    paramDefs: OptimizerParamDef[]
    optimizerParams: Record<string, any>
    setOptimizerParam: (id: string, value: any) => void
    delayEnabled: boolean
    setDelayEnabled: (v: boolean) => void
    delayMs: number
    setDelayMs: (v: number) => void
    isRunning: boolean
    onStart: () => void
    onPause: () => void
    onDownload: () => void
    hasTarget: boolean
    hasStarted: boolean
}



const ControlPanel: React.FC<Props> = ({
    algorithm,
    setAlgorithm,
    algorithmMeta,
    availableAlgorithms,
    maxIterations,
    setMaxIterations,
    paramDefs,
    optimizerParams,
    setOptimizerParam,
    delayEnabled,
    setDelayEnabled,
    delayMs,
    setDelayMs,
    isRunning,
    onStart,
    onPause,
    onDownload,
    hasTarget,
    hasStarted
}) => {
    const [isDetailExpanded, setIsDetailExpanded] = useState(false);

    // Close the accordion when algorithm changes
    useEffect(() => {
        setIsDetailExpanded(false);
    }, [algorithm]);

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
            <div className="control-group">
                <label>Algorithm</label>
                <select
                    value={algorithm}
                    onChange={(e) => setAlgorithm(e.target.value as any)}
                    disabled={isRunning}
                    style={{ padding: '0.75rem', borderRadius: '0.5rem', background: 'var(--panel-bg)', color: 'white', border: '1px solid var(--panel-border)', fontSize: '1rem' }}
                >
                    {availableAlgorithms.map(alg => (
                        <option key={alg.id} value={alg.id}>{alg.name}</option>
                    ))}
                </select>

                <div style={{ marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                    <p style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', margin: 0, lineHeight: 1.4 }}>
                        {algorithmMeta.shortDescription}
                    </p>

                    <div>
                        <button
                            className="btn btn-secondary"
                            style={{
                                padding: '0.15rem 0.4rem',
                                fontSize: '0.75rem',
                                background: 'transparent',
                                border: '1px solid var(--panel-border)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.25rem'
                            }}
                            onClick={() => setIsDetailExpanded(!isDetailExpanded)}
                        >
                            {isDetailExpanded ? '▲ 閉じる' : '▼ Learn More (詳細)'}
                        </button>
                    </div>

                    {isDetailExpanded && (
                        <div style={{
                            padding: '0.75rem',
                            marginTop: '0.25rem',
                            background: 'rgba(255, 255, 255, 0.05)',
                            borderRadius: '0.5rem',
                            border: '1px solid var(--panel-border)',
                            fontSize: '0.8rem',
                            color: 'var(--text-secondary)',
                            lineHeight: 1.5
                        }}>
                            {algorithmMeta.detailDescription}
                        </div>
                    )}
                </div>
            </div>

            {algorithm !== 'auto_trace' && algorithm !== 'quadtree' && algorithm !== 'delaunay' && algorithm !== 'voronoi' && (
                <div className="control-group">
                    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        Max Iterations
                        <input
                            type="number"
                            min="10"
                            max="10000"
                            value={maxIterations}
                            onChange={(e) => setMaxIterations(Number(e.target.value))}
                            disabled={isRunning}
                            style={{ width: '80px', padding: '0.2rem', background: 'var(--panel-bg)', color: 'white', border: '1px solid var(--panel-border)', borderRadius: '0.25rem' }}
                        />
                    </label>
                    <input
                        type="range"
                        min="10"
                        max="10000"
                        step="10"
                        value={maxIterations}
                        onChange={(e) => setMaxIterations(Number(e.target.value))}
                        disabled={isRunning}
                    />
                </div>
            )}

            {/* Dynamic UI injected from the Optimizers */}
            {paramDefs.map(def => (
                <div className="control-group" key={def.id} style={{ marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', marginBottom: '0.5rem' }}>
                        <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontWeight: 500 }}>
                            {def.label}
                            {def.type === 'number' && (
                                <input
                                    type="number"
                                    min={def.min}
                                    max={def.max}
                                    step={def.step || 1}
                                    value={optimizerParams[def.id] ?? def.defaultValue}
                                    onChange={(e) => setOptimizerParam(def.id, Number(e.target.value))}
                                    disabled={isRunning}
                                    style={{ width: '80px', padding: '0.2rem', background: 'var(--panel-bg)', color: 'white', border: '1px solid var(--panel-border)', borderRadius: '0.25rem' }}
                                />
                            )}
                            {def.type === 'checkbox' && (
                                <input
                                    type="checkbox"
                                    checked={!!optimizerParams[def.id]}
                                    onChange={(e) => setOptimizerParam(def.id, e.target.checked)}
                                    disabled={isRunning}
                                />
                            )}
                            {def.type === 'range' && (
                                <span>{optimizerParams[def.id] ?? def.defaultValue}</span>
                            )}
                        </label>
                        {def.description && (
                            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', lineHeight: 1.3 }}>
                                {def.description}
                            </span>
                        )}
                    </div>
                    {def.type === 'range' && (
                        <input
                            type="range"
                            min={def.min}
                            max={def.max}
                            step={def.step || 1}
                            value={optimizerParams[def.id] ?? def.defaultValue}
                            onChange={(e) => setOptimizerParam(def.id, Number(e.target.value))}
                            disabled={isRunning}
                            style={{ width: '100%' }}
                        />
                    )}
                </div>
            ))}

            <div className="control-group">
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer' }}>
                    <input
                        type="checkbox"
                        checked={delayEnabled}
                        onChange={(e) => setDelayEnabled(e.target.checked)}
                        disabled={isRunning}
                    />
                    Delay Iterations (Video Mode)
                </label>
            </div>

            {delayEnabled && (
                <div className="control-group">
                    <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        Delay (ms)
                        <input
                            type="number"
                            min="1"
                            max="2000"
                            value={delayMs}
                            onChange={(e) => setDelayMs(Number(e.target.value))}
                            disabled={isRunning}
                            style={{ width: '80px', padding: '0.2rem', background: 'var(--panel-bg)', color: 'white', border: '1px solid var(--panel-border)', borderRadius: '0.25rem' }}
                        />
                    </label>
                    <input
                        type="range"
                        min="1"
                        max="2000"
                        step="10"
                        value={delayMs}
                        onChange={(e) => setDelayMs(Number(e.target.value))}
                        disabled={isRunning}
                    />
                </div>
            )}

            <div style={{ display: 'flex', gap: '0.5rem', flexDirection: 'column', marginTop: '1rem' }}>
                {!isRunning ? (
                    <button
                        className="btn btn-primary"
                        onClick={onStart}
                        disabled={!hasTarget || maxIterations === 0}
                    >
                        {hasStarted ? 'Resume' : 'Start Generation'}
                    </button>
                ) : (
                    <button className="btn btn-danger" onClick={onPause}>
                        Pause
                    </button>
                )}

                <button
                    className="btn btn-success"
                    onClick={onDownload}
                    disabled={!hasStarted}
                >
                    <svg style={{ width: '20px', height: '20px' }} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                    </svg>
                    Download SVG
                </button>
            </div>
        </div>
    )
}

export default ControlPanel
