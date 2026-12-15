import { useState } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useStore } from '../store'
// the importer (and its RDF parser) is loaded only when a file is read, keeping it out of the main bundle
import type { ImportReport } from '../lib/importOwl'
import type { SavedModel } from '../types'

type Result = { model: SavedModel; report: ImportReport; source: string }

/** Read an OWL ontology (file or pasted text), show what it contains, then replace the model with it. */
export function ImportDialog({ onClose }: { onClose: () => void }) {
  const load = useStore((s) => s.load)
  const { fitView } = useReactFlow()
  const [text, setText] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')

  const read = async (source: string, content: string) => {
    setError('')
    setResult(null)
    try {
      const { importOwl } = await import('../lib/importOwl')
      const { model, report } = importOwl(content)
      setResult({ model, report, source })
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const apply = () => {
    if (!result) return
    load(result.model)
    onClose()
    setTimeout(() => fitView({ padding: 0.15, duration: 300 }), 200)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Import OWL ontology</h2>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="import-body">
          <p className="muted">
            Turtle (.ttl), N-Triples (.nt) or RDF/XML (.owl, .rdf — Protégé's default). Classes, subclasses, data and object
            properties with cardinalities, keys, enumerations, characteristics, disjointness and annotations come across.
          </p>
          <label className="file-pick">
            <input
              type="file"
              accept=".ttl,.owl,.rdf,.nt,.xml,.n3,text/turtle,application/rdf+xml"
              onChange={async (e) => {
                const f = e.target.files?.[0]
                if (f) read(f.name, await f.text())
              }}
            />
          </label>
          <details>
            <summary>…or paste the ontology</summary>
            <textarea rows={8} value={text} placeholder="@prefix ex: <https://example.org/onto#> ." onChange={(e) => setText(e.target.value)} />
            <button className="secondary small" disabled={!text.trim()} onClick={() => read('pasted text', text)}>
              Read pasted text
            </button>
          </details>

          {error && <div className="import-error">Couldn't read it: {error}</div>}

          {result && (
            <div className="import-result">
              <h3>
                {result.model.meta.name} <span className="muted">from {result.source}</span>
              </h3>
              <div className="import-counts">
                {result.report.counts.map((c) => (
                  <div key={c.label}>
                    <b>{c.n}</b> {c.label.toLowerCase()}
                  </div>
                ))}
              </div>
              {result.report.notes.length > 0 && (
                <ul className="import-notes">
                  {result.report.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              )}
              <div className="import-actions">
                <button className="primary" onClick={apply}>
                  Replace current model
                </button>
                <span className="muted">You can undo this with Ctrl+Z.</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
