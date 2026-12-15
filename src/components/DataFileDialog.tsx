import { useEffect, useMemo, useState } from 'react'
import type { Quad } from 'n3'
import { useStore } from '../store'
import { isClass } from '../lib/model'
import { toLocalName } from '../lib/names'
import { fileProblemTip, type Fix } from '../lib/fixTips'
import {
  checkQuads,
  columnOptions,
  columnTargetKey,
  csvToQuads,
  detectDataFormat,
  FORMAT_LABELS,
  guessClass,
  jsonLdContext,
  parseCsv,
  problemsCsv,
  readRdf,
  suggestMapping,
  type CsvMapping,
  type DataFormat,
  type FileCheck,
  type FileProblem,
  type Table,
} from '../lib/dataFile'
import { applyFix } from './ReasonerPanel'

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

type Source = { name: string; format: DataFormat }
const SHOWN = 100

/**
 * Check a data file against the model's rules. It stays mounted while hidden, so the results are still there
 * after a one-click fix takes you to the canvas; it checks again whenever the model changes.
 */
export function DataFileDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const classes = useMemo(() => nodes.filter(isClass).sort((a, b) => a.data.label.localeCompare(b.data.label)), [nodes])

  const [source, setSource] = useState<Source | null>(null)
  const [quads, setQuads] = useState<Quad[] | null>(null)
  const [table, setTable] = useState<Table | null>(null)
  const [mapping, setMapping] = useState<CsvMapping | null>(null)
  const [closed, setClosed] = useState(false)
  const [result, setResult] = useState<(FileCheck & { notes: string[] }) | null>(null)
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [pasted, setPasted] = useState('')
  const [pasteFormat, setPasteFormat] = useState<DataFormat | 'auto'>('auto')

  const read = async (name: string, text: string, format: DataFormat) => {
    setError('')
    setResult(null)
    setQuads(null)
    setTable(null)
    setMapping(null)
    setSource({ name, format })
    try {
      if (format === 'csv') {
        const t = parseCsv(text)
        const cls = guessClass(name, t.headers, nodes, edges)
        if (!cls) throw new Error('The model has no classes for the rows to belong to.')
        setTable(t)
        setMapping(suggestMapping(t, cls, nodes, edges))
      } else {
        setQuads(await readRdf(text, format))
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  // check (again) when the file, the column mapping, the option or the model changes
  useEffect(() => {
    if (!quads && !(table && mapping)) return
    let stale = false
    const timer = setTimeout(async () => {
      setChecking(true)
      try {
        const rows = table && mapping ? csvToQuads(table, mapping, meta, nodes, edges) : null
        const check = await checkQuads(rows?.quads ?? quads!, meta, nodes, edges, { closed, rowsOf: rows?.rowsOf })
        if (!stale) {
          setResult({ ...check, notes: rows?.notes ?? [] })
          setError('')
        }
      } catch (e) {
        if (!stale) setError((e as Error).message)
      } finally {
        if (!stale) setChecking(false)
      }
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [quads, table, mapping, closed, meta, nodes, edges])

  const groups = useMemo(() => {
    const out = new Map<string, FileProblem[]>()
    for (const p of result?.problems ?? []) out.set(p.focus, [...(out.get(p.focus) ?? []), p])
    return [...out.values()]
  }, [result])

  const base = toLocalName(meta.name, false)
  const fix = (f: Fix) => {
    applyFix(f)
    if (f.kind === 'select') onClose()
  }

  return (
    <div className={open ? 'modal-backdrop' : 'modal-backdrop hidden'} onClick={onClose}>
      <div className="modal import-modal data-file-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Check a data file</h2>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="import-body">
          <p className="muted">
            Check data from elsewhere against the model's rules — required values, how many, value types and lists, keys,
            restrictions — without adding it to the canvas. Turtle, N-Triples, RDF/XML and JSON-LD use the model's names
            ({meta.baseIri.replace(/[#/]+$/, '')}#…); a CSV's columns are matched to a class's properties. The file can
            refer to the canvas's individuals. Nothing leaves this computer. For JSON, start from the JSON-LD context
            template: with it, write <code>"type": "ClassName"</code>, <code>"id": "{meta.prefix || 'ex'}:Name"</code> and links
            as plain names.
          </p>
          <label className="file-pick">
            <input
              type="file"
              accept=".ttl,.nt,.n3,.rdf,.owl,.xml,.jsonld,.json,.csv,.tsv,text/turtle,application/ld+json,text/csv"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (!f) return
                const text = await f.text()
                read(f.name, text, detectDataFormat(f.name, text))
                e.target.value = ''
              }}
            />
          </label>
          <details>
            <summary>…or paste the data</summary>
            <textarea rows={7} value={pasted} placeholder={'id,name,birthDate\nAnaSilva,Ana Silva,1990-04-02'} onChange={(e) => setPasted(e.target.value)} />
            <div className="row-gap">
              <select value={pasteFormat} onChange={(e) => setPasteFormat(e.target.value as DataFormat | 'auto')}>
                <option value="auto">Format: detect</option>
                {(Object.keys(FORMAT_LABELS) as DataFormat[]).map((f) => (
                  <option key={f} value={f}>
                    {FORMAT_LABELS[f]}
                  </option>
                ))}
              </select>
              <button className="secondary small" disabled={!pasted.trim()} onClick={() => read('pasted data', pasted, pasteFormat === 'auto' ? detectDataFormat('', pasted) : pasteFormat)}>
                Check pasted data
              </button>
            </div>
          </details>
          <div className="row-gap muted">
            Templates:
            <button className="link" onClick={() => download(`${base}.context.jsonld`, JSON.stringify(jsonLdContext(meta, nodes, edges), null, 2), 'application/ld+json')}>
              JSON-LD context
            </button>
            {mapping && (
              <button
                className="link"
                onClick={() => {
                  const cls = classes.find((c) => c.id === mapping.classId)
                  const headers = columnOptions(mapping.classId, nodes, edges)
                    .filter((o) => o.target.kind !== 'ignore')
                    .map((o) => (o.target.kind === 'data' || o.target.kind === 'link' ? o.target.name : o.target.kind))
                  download(`${toLocalName(cls?.data.label ?? 'rows', false)}.csv`, headers.join(',') + '\n', 'text/csv')
                }}
              >
                CSV columns for this class
              </button>
            )}
          </div>

          {error && <div className="import-error">Couldn't check it: {error}</div>}

          {table && mapping && (
            <div className="csv-mapping">
              <h3>
                {source?.name} <span className="muted">· {table.rows.length} rows</span>
              </h3>
              <label className="row-gap">
                Each row is a
                <select
                  value={mapping.classId}
                  onChange={(e) => setMapping(suggestMapping(table, e.target.value, nodes, edges))}
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.data.label}
                    </option>
                  ))}
                </select>
              </label>
              <table>
                <thead>
                  <tr>
                    <th>Column</th>
                    <th>First value</th>
                    <th>Holds</th>
                  </tr>
                </thead>
                <tbody>
                  {table.headers.map((h, i) => {
                    const options = columnOptions(mapping.classId, nodes, edges)
                    const current = columnTargetKey(mapping.columns[i])
                    return (
                      <tr key={i} className={mapping.columns[i].kind === 'ignore' ? 'skipped' : undefined}>
                        <td>{h || <i className="muted">(no name)</i>}</td>
                        <td className="muted">{table.rows.find((r) => r[i]?.trim())?.[i]}</td>
                        <td>
                          <select
                            value={options.some((o) => o.key === current) ? current : 'ignore'}
                            onChange={(e) => {
                              const t = options.find((o) => o.key === e.target.value)!.target
                              setMapping({ ...mapping, columns: mapping.columns.map((c, j) => (j === i ? t : t.kind === 'id' && c.kind === 'id' ? { kind: 'ignore' } : c)) })
                            }}
                          >
                            {options.map((o) => (
                              <option key={o.key} value={o.key}>
                                {o.label}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              <p className="muted">A cell can hold several values separated by “|”. A link column names other individuals: rows of other files, or the canvas's.</p>
            </div>
          )}

          {(quads || mapping) && (
            <label className="check" title="Statements whose property isn't in the model — often a misspelled name (RDF, RDFS, OWL, SKOS and Dublin Core are allowed)">
              <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
              Report properties the model doesn't name
            </label>
          )}

          {checking && !result && <p className="muted checking">checking…</p>}
          {result && (
            <div className="file-result">
              <p className={result.conforms ? 'ok' : undefined}>
                {result.conforms ? 'Every individual meets the model’s rules: ' : ''}
                {result.individuals} individual{result.individuals === 1 ? '' : 's'} ({result.statements} statements) from{' '}
                {source?.name ?? 'the file'}, {result.typed} in a model class, checked in {result.elapsedMs} ms
                {checking && <span className="muted checking"> · checking…</span>}
              </p>
              {result.typed === 0 && result.individuals > 0 && (
                <p className="field-msg">
                  None of them is stated to be in one of the model's classes, so no rules apply. Use the model's class names
                  ({meta.baseIri.replace(/[#/]+$/, '')}#ClassName) — the JSON-LD context does this for JSON.
                </p>
              )}
              {result.notes.length > 0 && (
                <ul className="import-notes">
                  {result.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
              {!result.conforms && (
                <div className="inf-group error">
                  <h4 className="row-gap">
                    {result.problems.length} problem{result.problems.length === 1 ? '' : 's'} in {groups.length} individual
                    {groups.length === 1 ? '' : 's'}
                    <button className="link" onClick={() => download(`${base}-problems.csv`, problemsCsv(result.problems, nodes), 'text/csv')}>
                      Download as CSV
                    </button>
                  </h4>
                  <ul>
                    {groups.slice(0, SHOWN).map((g) => (
                      <li key={g[0].focus} className="problem-group">
                        <b>{g[0].focus}</b>
                        {g[0].rows && <span className="muted"> · row {g[0].rows.join(', ')}</span>}
                        <ul>
                          {g.map((p, i) => (
                            <li key={i} className={`problem ${p.severity.toLowerCase()}`}>
                              <FileProblemText p={p} onFix={fix} />
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                  {groups.length > SHOWN && <p className="muted">…and {groups.length - SHOWN} more individuals: download the list to see them all.</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function FileProblemText({ p, onFix }: { p: FileProblem; onFix: (f: Fix) => void }) {
  const [open, setOpen] = useState(false)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const tip = useMemo(() => (open ? fileProblemTip(p, { nodes, edges }) : null), [open, p, nodes, edges])
  const valueLabel = p.valueNode ? nodes.find((n) => n.id === p.valueNode)?.data.label : p.value
  return (
    <>
      {p.property && <code>{p.inverse ? `(${p.property} of)` : p.property}</code>}
      {valueLabel && (
        <span className="muted">
          {' '}
          = <q>{valueLabel}</q>
        </span>
      )}
      <div className="problem-msg">{p.message}</div>
      {!tip ? (
        <button className="link why-btn" onClick={() => setOpen(true)}>
          How to fix?
        </button>
      ) : (
        <div className="fix-tip">
          {tip.text}
          {tip.fixes.length > 0 && (
            <div className="fixes">
              {tip.fixes.map((f, i) => (
                <button key={i} className={f.kind === 'select' ? 'link' : 'fix-btn'} onClick={() => onFix(f)}>
                  {f.label}
                </button>
              ))}
            </div>
          )}
          <button className="link why-btn" onClick={() => setOpen(false)}>
            Hide
          </button>
        </div>
      )}
    </>
  )
}
