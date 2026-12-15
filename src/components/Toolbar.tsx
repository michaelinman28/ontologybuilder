import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ImportDialog } from './ImportDialog'
import { ReasonButton } from './ReasonerPanel'
import { continueStep, installUndoKeys, redo, undo, useHistory } from '../lib/history'
import { DisplayLanguage, Search } from './Search'
import { languagesUsed } from '../lib/annotations'
import { useReactFlow } from '@xyflow/react'
import { toSavedModel, useStore } from '../store'
import { toTurtle } from '../lib/turtle'
import { DEFAULT_SHACL_OPTIONS, toShacl, type ShaclOptions } from '../lib/shacl'
import { toLocalName } from '../lib/names'
import { SAMPLES, type SampleInfo } from '../lib/samples'
import type { SavedModel } from '../types'

// the data check (CSV, JSON-LD and SHACL code) loads when it's first opened
const DataFileDialog = lazy(() => import('./DataFileDialog').then((m) => ({ default: m.DataFileDialog })))

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function isSavedModel(x: unknown): x is SavedModel {
  if (typeof x !== 'object' || x === null) return false
  const m = x as Record<string, unknown>
  return m.version === 1 && Array.isArray(m.nodes) && Array.isArray(m.edges) && typeof m.meta === 'object'
}

type OutputId = 'owl' | 'shacl'

const OUTPUTS: { id: OutputId; label: string; ext: string; mime: string; title: string }[] = [
  { id: 'owl', label: 'OWL 2 (Turtle)', ext: 'ttl', mime: 'text/turtle', title: 'The ontology: what the classes and properties mean' },
  {
    id: 'shacl',
    label: 'SHACL shapes',
    ext: 'shapes.ttl',
    mime: 'text/turtle',
    title: 'Rules for checking data against the model: required values, types, counts, keys',
  },
]

function render(id: OutputId, shacl: ShaclOptions): string {
  const { meta, nodes, edges } = useStore.getState()
  return id === 'shacl' ? toShacl(meta, nodes, edges, shacl) : toTurtle(meta, nodes, edges)
}

export function Toolbar() {
  const meta = useStore((s) => s.meta)
  const load = useStore((s) => s.load)
  const clear = useStore((s) => s.clear)
  const autoOrganize = useStore((s) => s.autoOrganize)
  const [samplesOpen, setSamplesOpen] = useState(false)
  const loadSample = (smp: SampleInfo) => {
    setSamplesOpen(false)
    load(smp.model)
    const fit = () => fitView({ padding: 0.15, duration: 300 })
    if (!smp.organize) {
      setTimeout(fit, 150)
      return
    }
    // let the canvas measure the new shapes first, then lay them out as part of the same undo step
    setTimeout(async () => {
      continueStep()
      await autoOrganize()
      // wait for the new positions to render before zooming to fit
      setTimeout(fit, 200)
    }, 120)
  }
  const { fitView } = useReactFlow()
  const fileRef = useRef<HTMLInputElement>(null)
  const [tab, setTab] = useState<OutputId | null>(null)
  const [copied, setCopied] = useState(false)
  const [importing, setImporting] = useState(false)
  // 'closed' keeps the dialog (and its results) while it's hidden
  const [dataFile, setDataFile] = useState<'none' | 'open' | 'closed'>('none')
  const base = toLocalName(meta.name, false)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const languages = useMemo(() => languagesUsed(meta, nodes, edges), [meta, nodes, edges])
  const current = OUTPUTS.find((o) => o.id === tab)
  const [shaclOptions, setShaclOptions] = useState<ShaclOptions>(DEFAULT_SHACL_OPTIONS)
  const text = tab ? render(tab, shaclOptions) : ''
  const shaclOption = (key: keyof ShaclOptions, label: string, title: string) => (
    <label className="check" title={title}>
      <input type="checkbox" checked={shaclOptions[key]} onChange={(e) => setShaclOptions({ ...shaclOptions, [key]: e.target.checked })} />
      {label}
    </label>
  )

  const onImport = async (f: File | undefined) => {
    if (!f) return
    try {
      const parsed: unknown = JSON.parse(await f.text())
      if (!isSavedModel(parsed)) throw new Error('Not an Ontology Modeler file')
      load(parsed)
      setTimeout(() => fitView({ padding: 0.15, duration: 200 }), 150)
    } catch (err) {
      alert(`Could not import: ${(err as Error).message}`)
    }
  }

  const canUndo = useHistory((h) => h.past.length > 0)
  const canRedo = useHistory((h) => h.future.length > 0)
  useEffect(() => installUndoKeys(), [])

  return (
    <header className="toolbar">
      <div className="brand">
        Ontology Modeler <span className="model-name">· {meta.name}</span>
      </div>
      <div className="undo-redo">
        <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={undo}>
          ↶
        </button>
        <button className="icon-btn" title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={redo}>
          ↷
        </button>
      </div>
      <div className="toolbar-mid">
        <Search />
        <DisplayLanguage languages={languages} />
      </div>
      <div className="actions">
        <button className="primary" title="The ontology as OWL 2 (Turtle)" onClick={() => setTab('owl')}>
          Export…
        </button>
        <button title="Download the model as JSON" onClick={() => download(`${base}.json`, JSON.stringify(toSavedModel(), null, 2), 'application/json')}>
          Save
        </button>
        <button title="Open a model saved as JSON" onClick={() => fileRef.current?.click()}>
          Open
        </button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
        <ReasonButton />
        <button title="Check a data file (Turtle, RDF/XML, JSON-LD or CSV) against the model's rules" onClick={() => setDataFile('open')}>
          Check data…
        </button>
        <button title="Import an OWL ontology (Turtle or RDF/XML)" onClick={() => setImporting(true)}>
          Import…
        </button>
        <div className="sample-picker">
          <button title="Load an example model (you can undo this)" onClick={() => setSamplesOpen((o) => !o)}>
            Sample ▾
          </button>
          {samplesOpen && (
            <>
              <div className="cm-backdrop" onMouseDown={() => setSamplesOpen(false)} />
              <div className="sample-menu">
                {SAMPLES.map((smp) => (
                  <button key={smp.id} className="sample-item" onClick={() => loadSample(smp)}>
                    <b>{smp.label}</b>
                    <span className="muted">{smp.description}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <button className="danger-outline" onClick={() => confirm('Remove everything from the canvas? (You can undo this.)') && clear()}>
          Clear
        </button>
      </div>

      {current && (
        <div className="modal-backdrop" onClick={() => setTab(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div className="tabs">
                {OUTPUTS.map((o) => (
                  <button key={o.id} title={o.title} className={o.id === tab ? 'tab active' : 'tab'} onClick={() => setTab(o.id)}>
                    {o.label}
                  </button>
                ))}
              </div>
              <div>
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(text)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1200)
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button onClick={() => download(`${base}.${current.ext}`, text, current.mime)}>Download</button>
                <button onClick={() => setTab(null)}>Close</button>
              </div>
            </div>
            {tab === 'shacl' && (
              <div className="export-options">
                <span className="muted">
                  SHACL checks data as it is stated (closed world). Validate it together with the OWL file, whose subclass
                  statements decide which shapes apply.
                </span>
                {shaclOption('restrictions', 'Check class restrictions', 'Every Ward partOf some Building: a Ward with no partOf value is reported')}
                {shaclOption('keys', 'Check keys are unique', 'Uses SPARQL constraints (SHACL-SPARQL), which most validators support')}
                {shaclOption('closed', 'Closed: no other properties', 'Members may use only the properties their classes name (plus labels and annotations)')}
              </div>
            )}
            <pre>{text}</pre>
          </div>
        </div>
      )}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      {dataFile !== 'none' && (
        <Suspense fallback={null}>
          <DataFileDialog open={dataFile === 'open'} onClose={() => setDataFile('closed')} />
        </Suspense>
      )}
    </header>
  )
}
