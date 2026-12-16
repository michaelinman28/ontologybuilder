import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { ImportDialog } from './ImportDialog'
import { CommentsList } from './Comments'
import { HistoryDialog } from './HistoryDialog'
import { Menu, MenuHeading, MenuItem } from './Menu'
import { ReasonButton } from './ReasonerPanel'
import { CollabDialogs } from './CompareDialog'
import { openCompareChooser, openMerge } from '../lib/compareState'
import { modelFileName, parseModelFile, toModelFile } from '../lib/modelFile'
import { continueStep, installUndoKeys, redo, undo, useHistory } from '../lib/history'
import { DisplayLanguage, Search } from './Search'
import { languagesUsed } from '../lib/annotations'
import { useReactFlow } from '@xyflow/react'
import { toSavedModel, useStore } from '../store'
import { toTurtle } from '../lib/turtle'
import { DEFAULT_SHACL_OPTIONS, toShacl, type ShaclOptions } from '../lib/shacl'
import { toLocalName } from '../lib/names'
import { SAMPLES, type SampleInfo } from '../lib/samples'

// the data check (CSV, JSON-LD and SHACL code) loads when it's first opened
const VocabularyDialog = lazy(() => import('./VocabularyDialog').then((m) => ({ default: m.VocabularyDialog })))
const DataFileDialog = lazy(() => import('./DataFileDialog').then((m) => ({ default: m.DataFileDialog })))

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

type OutputId = 'owl' | 'shacl' | 'docs'
type OwlFormat = 'turtle' | 'rdfxml' | 'jsonld' | 'ntriples' | 'manchester'

const OUTPUTS: { id: OutputId; label: string; ext: string; mime: string; title: string }[] = [
  { id: 'owl', label: 'OWL 2', ext: 'ttl', mime: 'text/turtle', title: 'The ontology: what the classes and properties mean' },
  {
    id: 'shacl',
    label: 'SHACL shapes',
    ext: 'shapes.ttl',
    mime: 'text/turtle',
    title: 'Rules for checking data against the model: required values, types, counts, keys',
  },
  {
    id: 'docs',
    label: 'HTML documentation',
    ext: 'html',
    mime: 'text/html',
    title: 'A web page describing the model, for people who don’t use this tool: every class, property and individual, with a diagram',
  },
]

/** The OWL file's syntaxes: every one states the same axioms (the reasoner's tests read each back with the OWL API). */
const OWL_FORMATS: { id: OwlFormat; label: string; ext: string; mime: string; title: string }[] = [
  { id: 'turtle', label: 'Turtle', ext: 'ttl', mime: 'text/turtle', title: 'The most readable RDF syntax, which most tools read' },
  { id: 'rdfxml', label: 'RDF/XML', ext: 'owl', mime: 'application/rdf+xml', title: 'The OWL exchange syntax every tool reads, and Protégé’s default' },
  { id: 'manchester', label: 'Manchester', ext: 'omn', mime: 'text/plain', title: 'OWL’s readable syntax, as Protégé shows axioms: Patient SubClassOf: hasRecord some Record' },
  { id: 'jsonld', label: 'JSON-LD', ext: 'jsonld', mime: 'application/ld+json', title: 'RDF as JSON, for web applications' },
  { id: 'ntriples', label: 'N-Triples', ext: 'nt', mime: 'application/n-triples', title: 'One statement per line, for triple stores and line-by-line diffs' },
]

type DocsOptions = { diagram: boolean }

/** A short fingerprint of a text, to tell versions of the docs page apart. */
function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

/** The output's text; the other OWL syntaxes are written from the Turtle by code loaded when first asked for. */
async function render(id: OutputId, shacl: ShaclOptions, format: OwlFormat, docs: DocsOptions): Promise<string> {
  const { meta, nodes, edges } = useStore.getState()
  if (id === 'shacl') return toShacl(meta, nodes, edges, shacl)
  if (id === 'docs') return (await import('../lib/htmlDocs')).toHtmlDocs(meta, nodes, edges, { diagram: docs.diagram })
  const turtle = toTurtle(meta, nodes, edges)
  if (format === 'turtle') return turtle
  if (format === 'manchester') return (await import('../lib/manchester')).toManchester(turtle)
  const f = await import('../lib/formats')
  return format === 'rdfxml' ? f.toRdfXml(turtle) : format === 'ntriples' ? f.toNTriples(turtle) : f.toJsonLd(turtle)
}

export function Toolbar() {
  const meta = useStore((s) => s.meta)
  const load = useStore((s) => s.load)
  const clear = useStore((s) => s.clear)
  const autoOrganize = useStore((s) => s.autoOrganize)
  const historyOpen = useStore((s) => s.historyDialog)
  const setHistoryOpen = useStore((s) => s.setHistoryDialog)
  const commentsPanel = useStore((s) => s.commentsPanel)
  const setCommentsPanel = useStore((s) => s.setCommentsPanel)
  const openThreads = useStore((s) => s.comments.filter((t) => !t.resolved).length)
  const reason = useStore((s) => s.reason)
  const reasoning = useStore((s) => s.reasoning)
  const select = useStore((s) => s.select)
  /** the Versions menu's commands (also in ⋯ More on narrow screens) */
  const versionItems = (close: () => void) => (
    <>
      <MenuItem title="Compare the canvas with another version, or merge someone else's changes in" onClick={() => (close(), openCompareChooser())}>
        Compare or merge…
      </MenuItem>
      <MenuItem title="Save a named version of the model, or go back to an earlier one" onClick={() => (close(), setHistoryOpen(true))}>
        History…
      </MenuItem>
    </>
  )
  const loadSample = (smp: SampleInfo) => {
    load(smp.model)
    const fit = () => fitView({ padding: 0.15, duration: 300 })
    if (!smp.organize) {
      setTimeout(fit, 150)
      return
    }
    // let the canvas measure the new shapes first, then lay them out as part of the same undo step
    setTimeout(async () => {
      // continue the step when the layout is ready: loading the layout code and laying out can take longer than
      // the undo grouping window, which made the layout an undo step of its own
      await autoOrganize(continueStep)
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
  const vocabularyDialog = useStore((s) => s.vocabularyDialog)
  const setVocabularyDialog = useStore((s) => s.setVocabularyDialog)
  const base = toLocalName(meta.name, false)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const languages = useMemo(() => languagesUsed(meta, nodes, edges), [meta, nodes, edges])
  const [shaclOptions, setShaclOptions] = useState<ShaclOptions>(DEFAULT_SHACL_OPTIONS)
  const [owlFormat, setOwlFormat] = useState<OwlFormat>('turtle')
  const [docsOptions, setDocsOptions] = useState<DocsOptions>({ diagram: true })
  const output = OUTPUTS.find((o) => o.id === tab)
  const owlInfo = OWL_FORMATS.find((f) => f.id === owlFormat)!
  const current = output && (tab === 'owl' ? { ...output, ext: owlInfo.ext, mime: owlInfo.mime } : output)
  // the text is kept with the output and options it was written for: just after switching to another output, the
  // previous one's text must not be shown or downloaded as this one (the Turtle as the HTML preview, say)
  const outputKey = JSON.stringify([tab, owlFormat, shaclOptions, docsOptions])
  const [rendered, setRendered] = useState({ key: '', text: '' })
  const text = rendered.key === outputKey ? rendered.text : ''
  const [renderError, setRenderError] = useState('')
  useEffect(() => {
    if (!tab) return
    let stale = false
    render(tab, shaclOptions, owlFormat, docsOptions).then(
      (t) => {
        if (stale) return
        setRendered({ key: outputKey, text: t })
        setRenderError('')
      },
      (e: Error) => !stale && setRenderError(e.message),
    )
    return () => {
      stale = true
    }
  }, [tab, shaclOptions, owlFormat, docsOptions, meta, nodes, edges])
  const shaclOption = (key: keyof ShaclOptions, label: string, title: string) => (
    <label className="check" title={title}>
      <input type="checkbox" checked={shaclOptions[key]} onChange={(e) => setShaclOptions({ ...shaclOptions, [key]: e.target.checked })} />
      {label}
    </label>
  )

  const onImport = async (f: File | undefined) => {
    if (!f) return
    try {
      const parsed = parseModelFile(await f.text())
      load(parsed)
      // a file the Git merge driver couldn't fully merge: settle its conflicts
      if (parsed.conflicts?.length) openMerge({ kind: 'conflicts', conflicts: parsed.conflicts, label: f.name })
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
        <button className="primary" title="The ontology as OWL 2 (Turtle), SHACL shapes or HTML documentation" onClick={() => setTab('owl')}>
          Export…
        </button>
        <Menu label="File ▾" title="Open, save, import, samples" className="file-menu">
          {(close) => (
            <>
              <MenuItem title="Open a model saved as JSON" onClick={() => (close(), fileRef.current?.click())}>
                Open…
              </MenuItem>
              <MenuItem
                title="Download the model as JSON (written so Git can compare and merge versions)"
                onClick={() => (close(), download(modelFileName(base), toModelFile(toSavedModel()), 'application/json'))}
              >
                Save
              </MenuItem>
              <MenuItem title="Import an OWL ontology (Turtle or RDF/XML)" onClick={() => (close(), setImporting(true))}>
                Import OWL…
              </MenuItem>
              <MenuHeading>Samples (you can undo loading one)</MenuHeading>
              {SAMPLES.map((smp) => (
                <MenuItem key={smp.id} className="sample-item" onClick={() => (close(), loadSample(smp))}>
                  <b>{smp.label}</b>
                  <span className="muted">{smp.description}</span>
                </MenuItem>
              ))}
              <MenuHeading />
              <MenuItem className="danger" onClick={() => (close(), confirm('Remove everything from the canvas? (You can undo this.)') && clear())}>
                Clear canvas
              </MenuItem>
            </>
          )}
        </Menu>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
        <span className="tb-hide-600">
          <ReasonButton />
        </span>
        <button className="tb-hide-1180" title="Check a data file (Turtle, RDF/XML, JSON-LD or CSV) against the model's rules" onClick={() => setDataFile('open')}>
          Check data…
        </button>
        <button className="tb-hide-1180" title="Reuse classes and properties from FOAF, schema.org, PROV-O and other vocabularies" onClick={() => setVocabularyDialog(true)}>
          Vocabularies…
        </button>
        <Menu label="Versions ▾" title="Compare with or merge another version; named versions" className="tb-hide-900">
          {(close) => versionItems(close)}
        </Menu>
        <button className="comments-btn" title="Review comments on the model and its elements" onClick={() => setCommentsPanel(true)}>
          💬<span className="tb-label"> Comments</span>
          {openThreads ? <span className="tb-count"> ({openThreads})</span> : null}
        </button>
        <Menu label="⋯" title="More commands" ariaLabel="More" className="tb-more">
          {(close) => (
            <>
              <MenuItem className="tb-show-600" disabled={reasoning} onClick={() => (close(), select(''), void reason())}>
                ⚙ Reason
              </MenuItem>
              <MenuItem className="tb-show-1180" onClick={() => (close(), setDataFile('open'))}>
                Check data…
              </MenuItem>
              <MenuItem className="tb-show-1180" onClick={() => (close(), setVocabularyDialog(true))}>
                Vocabularies…
              </MenuItem>
              <MenuHeading className="tb-show-900" />
              <span className="tb-show-900">{versionItems(close)}</span>
            </>
          )}
        </Menu>
      </div>
      {historyOpen && <HistoryDialog onClose={() => setHistoryOpen(false)} />}
      {commentsPanel && <CommentsList onClose={() => setCommentsPanel(false)} />}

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
                  disabled={!text}
                  onClick={() => {
                    navigator.clipboard.writeText(text)
                    setCopied(true)
                    setTimeout(() => setCopied(false), 1200)
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button disabled={!text} onClick={() => download(`${base}.${current.ext}`, text, current.mime)}>
                  Download
                </button>
                <button onClick={() => setTab(null)}>Close</button>
              </div>
            </div>
            {tab === 'owl' && (
              <div className="export-options">
                <span>Syntax</span>
                <div className="segmented">
                  {OWL_FORMATS.map((f) => (
                    <button key={f.id} title={f.title} className={f.id === owlFormat ? 'active' : ''} onClick={() => setOwlFormat(f.id)}>
                      {f.label}
                    </button>
                  ))}
                </div>
                <span className="muted">{owlInfo.title}. Each syntax states the same axioms.</span>
              </div>
            )}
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
            {tab === 'docs' && (
              <div className="export-options">
                <span className="muted">
                  One self-contained page (no scripts, nothing loaded from the web): send it, put it on an intranet or print it.
                  Download it to keep it.
                </span>
                <label className="check" title="A diagram of the classes and their links, drawn from the canvas">
                  <input type="checkbox" checked={docsOptions.diagram} onChange={(e) => setDocsOptions({ diagram: e.target.checked })} />
                  Diagram
                </label>
              </div>
            )}
            {renderError ? (
              <div className="import-error">Couldn't write it: {renderError}</div>
            ) : tab === 'docs' ? (
              // sandboxed with no permissions: the page runs no scripts and can't reach the app. A new frame for each
              // version of the page: a sandboxed frame doesn't reliably show a changed srcdoc
              text && <iframe key={text.length + ':' + hash(text)} className="docs-preview" title="HTML documentation preview" sandbox="" srcDoc={text} />
            ) : (
              <pre>{text}</pre>
            )}
          </div>
        </div>
      )}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      <CollabDialogs />
      {vocabularyDialog && (
        <Suspense fallback={null}>
          <VocabularyDialog onClose={() => setVocabularyDialog(false)} />
        </Suspense>
      )}
      {dataFile !== 'none' && (
        <Suspense fallback={null}>
          <DataFileDialog open={dataFile === 'open'} onClose={() => setDataFile('closed')} />
        </Suspense>
      )}
    </header>
  )
}
