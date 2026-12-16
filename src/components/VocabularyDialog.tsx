import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { isClass } from '../lib/model'
import { uid } from '../lib/names'
import type { Vocabulary, VocabularyTerm } from '../types'
import { CATALOG, catalogEntry, freePrefix, fromCatalog, RESERVED_PREFIXES, termsOf } from '../lib/vocabularies'
import { vocabularyFromFile } from '../lib/vocabularyFile'

const KIND_LABEL: Record<VocabularyTerm['kind'], string> = { class: 'Class', objectProperty: 'Link', dataProperty: 'Data' }

/** How many places name a term of the vocabulary (prefix:…). */
function usesOf(prefix: string, json: string): number {
  return json.split(`"${prefix}:`).length - 1
}

/** The Vocabularies dialog: outside vocabularies the model uses, adding more, and browsing their terms. */
export function VocabularyDialog({ onClose }: { onClose: () => void }) {
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const setMeta = useStore((s) => s.setMeta)
  const addOutsideClass = useStore((s) => s.addOutsideClass)
  const updateClass = useStore((s) => s.updateClass)
  const vocabularies = meta.vocabularies ?? []
  const json = useMemo(() => JSON.stringify([nodes.map((n) => n.data), edges.map((e) => e.data)]), [nodes, edges])
  const selectedClass = nodes.find((n) => n.selected && isClass(n))

  const [browse, setBrowse] = useState(vocabularies[0]?.prefix ?? '')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const [manual, setManual] = useState({ prefix: '', namespace: '' })

  const taken = [meta.prefix || 'ex', ...RESERVED_PREFIXES, ...vocabularies.map((v) => v.prefix)]
  const add = (v: Vocabulary) => {
    setError('')
    setMeta({ vocabularies: [...vocabularies, v] })
    setBrowse(v.prefix)
  }
  const update = (prefix: string, patch: Partial<Vocabulary>) =>
    setMeta({ vocabularies: vocabularies.map((v) => (v.prefix === prefix ? { ...v, ...patch } : v)) })
  const remove = (prefix: string) => {
    setMeta({ vocabularies: vocabularies.filter((v) => v.prefix !== prefix) })
    if (browse === prefix) setBrowse('')
  }

  const browsing = vocabularies.find((v) => v.prefix === browse)
  const q = query.trim().toLowerCase()
  const terms = (browsing ? termsOf(browsing) : []).filter(
    (t) => !q || t.local.toLowerCase().includes(q) || t.label?.toLowerCase().includes(q) || t.comment?.toLowerCase().includes(q),
  )
  const onCanvas = new Set(nodes.filter(isClass).map((n) => n.data.label.trim()))
  const ownProps = new Set(selectedClass && isClass(selectedClass) ? selectedClass.data.dataProperties.map((p) => p.name.trim()) : [])

  const addManual = () => {
    const prefix = manual.prefix.trim()
    const namespace = manual.namespace.trim()
    if (!/^[A-Za-z][\w-]*$/.test(prefix)) return setError('A prefix is a short name: letters, digits, - or _, starting with a letter.')
    if (taken.includes(prefix)) return setError(`The prefix ${prefix}: is taken.`)
    if (!/^[a-z][a-z0-9+.-]*:\S+[#/]$/i.test(namespace)) return setError('A namespace is an IRI ending in # or /, e.g. http://xmlns.com/foaf/0.1/')
    const known = catalogEntry(namespace)
    add({ prefix, namespace, ...(known ? { title: known.title, ...(known.ontology ? { ontology: known.ontology, imported: true } : {}) } : {}) })
    setManual({ prefix: '', namespace: '' })
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal import-modal vocab-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>Vocabularies</h2>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="import-body">
          <p className="muted">
            Reuse classes and properties from standard vocabularies instead of making your own. A name written{' '}
            <code>prefix:Name</code> — <code>foaf:Person</code>, <code>schema:name</code> — is that vocabulary's term: it keeps
            its IRI, it's drawn greyed with a dashed border, and the export uses it without restating its definition. Use it
            as a class, a superclass, a link's name or a data property's name.
          </p>

          <h3>In this model</h3>
          {vocabularies.length === 0 && <p className="muted">None yet: add one below.</p>}
          {vocabularies.length > 0 && (
            <table className="vocab-table">
              <thead>
                <tr>
                  <th>Prefix</th>
                  <th>Vocabulary</th>
                  <th title="Write owl:imports for it in the export">Import</th>
                  <th>Used</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {vocabularies.map((v) => {
                  const used = usesOf(v.prefix, json)
                  return (
                    <tr key={v.prefix} className={browse === v.prefix ? 'current' : ''}>
                      <td>
                        <code>{v.prefix}:</code>
                      </td>
                      <td>
                        <button className="link" onClick={() => setBrowse(v.prefix)} title="Browse its terms">
                          {v.title ?? v.prefix}
                        </button>
                        <div className="muted small">{v.namespace}</div>
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          disabled={!v.ontology}
                          checked={!!v.imported && !!v.ontology}
                          title={v.ontology ? `owl:imports <${v.ontology}>` : 'No ontology IRI known for it'}
                          onChange={(e) => update(v.prefix, { imported: e.target.checked })}
                        />
                      </td>
                      <td>{used || '—'}</td>
                      <td>
                        <button
                          className="link danger"
                          disabled={used > 0}
                          title={used ? `${used} name(s) in the model use ${v.prefix}:; rename or delete them first` : 'Remove it'}
                          onClick={() => remove(v.prefix)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          <h3>Add a vocabulary</h3>
          <div className="vocab-catalog">
            {CATALOG.filter((c) => !vocabularies.some((v) => v.namespace === c.namespace)).map((c) => (
              <button
                key={c.prefix}
                className="vocab-card"
                title={`${c.namespace}${c.ontology ? `\nImports ${c.ontology}` : ''}`}
                onClick={() => add({ ...fromCatalog(c), prefix: freePrefix(c.prefix, taken.filter((p) => p !== 'skos' || c.prefix !== 'skos')) })}
              >
                <b>{c.title}</b> <code>{c.prefix}:</code>
                <span className="muted">{c.about}</span>
              </button>
            ))}
          </div>
          <div className="row-gap">
            <label className="file-pick">
              From a file (Turtle, RDF/XML, JSON-LD):{' '}
              <input
                type="file"
                accept=".ttl,.nt,.rdf,.owl,.xml,.jsonld,.json,text/turtle,application/rdf+xml,application/ld+json"
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  e.target.value = ''
                  if (!f) return
                  try {
                    const v = await vocabularyFromFile(f.name, await f.text(), taken)
                    const same = vocabularies.find((x) => x.namespace === v.namespace)
                    if (same) {
                      update(same.prefix, { terms: v.terms, ...(v.ontology && !same.ontology ? { ontology: v.ontology } : {}) })
                      setBrowse(same.prefix)
                    } else add(v)
                  } catch (err) {
                    setError(`Couldn't read ${f.name}: ${err instanceof Error ? err.message : String(err)}`)
                  }
                }}
              />
            </label>
          </div>
          <div className="row-gap vocab-manual">
            <input placeholder="prefix" value={manual.prefix} onChange={(e) => setManual({ ...manual, prefix: e.target.value })} />
            <input placeholder="namespace, e.g. http://purl.org/goodrelations/v1#" value={manual.namespace} onChange={(e) => setManual({ ...manual, namespace: e.target.value })} />
            <button onClick={addManual}>Add</button>
          </div>
          {error && <div className="field-msg error">{error}</div>}

          {browsing && (
            <>
              <h3>
                Terms of {browsing.title ?? `${browsing.prefix}:`}{' '}
                <span className="muted small">({termsOf(browsing).length}{browsing.terms ? ', from its file' : ', the most used'})</span>
              </h3>
              <input className="vocab-search" placeholder="Search terms…" value={query} onChange={(e) => setQuery(e.target.value)} />
              {!termsOf(browsing).length && (
                <p className="muted">No term list for it: type its names ({browsing.prefix}:Name) in name fields, or read its terms from a file above.</p>
              )}
              <ul className="vocab-terms">
                {terms.slice(0, 300).map((t) => {
                  const name = `${browsing.prefix}:${t.local}`
                  return (
                    <li key={t.kind + t.local}>
                      <span className={`kind kind-${t.kind}`}>{KIND_LABEL[t.kind]}</span>
                      <code title={browsing.namespace + t.local}>{name}</code>
                      <span className="muted small">{[t.label, t.comment].filter(Boolean).join(' — ')}</span>
                      <span className="vocab-action">
                        {t.kind === 'class' &&
                          (onCanvas.has(name) ? (
                            <button className="link" onClick={() => addOutsideClass(name)}>
                              Show
                            </button>
                          ) : (
                            <button className="link" onClick={() => addOutsideClass(name)} title="Put it on the canvas, then link your classes to it">
                              Add to canvas
                            </button>
                          ))}
                        {t.kind === 'dataProperty' &&
                          (selectedClass && isClass(selectedClass) ? (
                            ownProps.has(name) ? (
                              <span className="muted small">on {selectedClass.data.label}</span>
                            ) : (
                              <button
                                className="link"
                                onClick={() =>
                                  updateClass(selectedClass.id, {
                                    dataProperties: [
                                      ...selectedClass.data.dataProperties,
                                      { id: uid('p'), name, range: t.range ?? 'string', required: false, multiple: false },
                                    ],
                                  })
                                }
                              >
                                Add to {selectedClass.data.label}
                              </button>
                            )
                          ) : (
                            <span className="muted small" title="Select a class on the canvas to add it there">select a class</span>
                          ))}
                        {t.kind === 'objectProperty' && <span className="muted small" title="Type it as a link's name; the name field suggests it">a link's name</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
              {terms.length > 300 && <p className="muted">{terms.length - 300} more: search to narrow the list.</p>}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
