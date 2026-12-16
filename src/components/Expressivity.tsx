import { useMemo, useState } from 'react'
import { useStore } from '../store'
import type { AppEdge, AppNode, ClassAxiom, ClassNodeT, Facets, FacetKey, Range, XsdType } from '../types'
import { FACET_INFO, facetProblems, facetsFor, facetText } from '../lib/facets'
import { checkClassExpr, Resolver } from '../lib/classExpr'
import { isEnumRange } from '../lib/model'
import { uid } from '../lib/names'
import { propKey } from '../lib/properties'
import { Field } from './Inspector'
import { SearchSelect } from './SearchSelect'

/**
 * Limits on a data property's values (facets): lowest and highest values for numbers and dates, lengths and a
 * pattern for text. Shown in the data property's details.
 */
export function FacetsEditor({ range, facets, onChange }: { range: Range; facets?: Facets; onChange: (f: Facets | undefined) => void }) {
  if (isEnumRange(range)) return null
  const keys = facetsFor(range as XsdType)
  if (!keys.length && !facets) return null
  const set = (k: FacetKey, raw: string) => {
    const next: Facets = { ...(facets ?? {}) }
    const v = raw.trim() === '' ? undefined : FACET_INFO[k].kind === 'length' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw
    if (v === undefined) delete next[k]
    else (next as Record<string, unknown>)[k] = v
    onChange(Object.keys(next).length ? next : undefined)
  }
  // facets that don't apply to the type any more stay visible so they can be cleared
  const shown = [...keys, ...(Object.keys(facets ?? {}) as FacetKey[]).filter((k) => !keys.includes(k))]
  const problems = facetProblems(facets, range)
  return (
    <div className="facets">
      <div className="facets-head">
        Limits on values <span className="muted">(facets){facets && facetText(facets) ? ` ${facetText(facets)}` : ''}</span>
      </div>
      <div className="facets-grid">
        {shown.map((k) => (
          <label key={k} title={FACET_INFO[k].explain} className={keys.includes(k) ? '' : 'wrong'}>
            <span>{FACET_INFO[k].label}</span>
            <input
              value={facets?.[k] === undefined ? '' : String(facets[k])}
              placeholder={FACET_INFO[k].kind === 'pattern' ? 'e.g. [A-Z]{3}[0-9]+' : FACET_INFO[k].kind === 'length' ? 'e.g. 10' : range === 'date' ? 'e.g. 2000-01-01' : range === 'dateTime' ? 'e.g. 2000-01-01T00:00:00' : 'e.g. 0'}
              onChange={(e) => set(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      {problems.map((p) => (
        <div key={p} className="facets-problem">
          {p}
        </div>
      ))}
    </div>
  )
}

/** "Disjoint with": properties that never relate the same pair (or never have the same value) as this one. */
export function DisjointPropertiesField({
  value,
  options,
  onChange,
  kind,
}: {
  value?: string[]
  options: string[]
  onChange: (v: string[] | undefined) => void
  kind: 'object' | 'data'
}) {
  const list = value ?? []
  const free = options.filter((o) => !list.some((x) => propKey(x) === propKey(o)))
  return (
    <Field label="Disjoint with (owl:propertyDisjointWith)">
      <div className="chips">
        {list.map((x) => (
          <span key={x} className="chip">
            {x}
            {!options.includes(x) && <span className="muted"> (not found)</span>}
            <button className="icon" title={`Remove ${x}`} onClick={() => onChange(list.filter((y) => y !== x).length ? list.filter((y) => y !== x) : undefined)}>
              ×
            </button>
          </span>
        ))}
      </div>
      <SearchSelect
        value=""
        searchPlaceholder="Search properties…"
        onChange={(v) => v && onChange([...list, v])}
        options={[
          {
            value: '',
            label: list.length ? '+ Add another…' : '(none)',
            description: kind === 'object' ? 'Never links the same two things as this property' : 'Never has the same value as this property',
          },
          ...free.map((o) => ({ value: o, label: o })),
        ]}
      />
    </Field>
  )
}

/**
 * Class axioms written as class expressions in Manchester syntax, for what the simple restrictions can't say:
 * nesting, "or", "not", inverse properties, individuals and value limits. Each is checked as it is typed.
 */
export function ClassAxioms({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const update = useStore((s) => s.updateClass)
  const meta = useStore((s) => s.meta)
  const axioms = node.data.axioms ?? []
  const resolver = useMemo(() => new Resolver(meta, nodes, edges), [meta, nodes, edges])
  const [help, setHelp] = useState(false)
  const set = (next: ClassAxiom[]) => update(node.id, { axioms: next.length ? next : undefined })
  const patch = (id: string, p: Partial<ClassAxiom>) => set(axioms.map((a) => (a.id === id ? { ...a, ...p } : a)))
  return (
    <div className="class-axioms">
      <h3>
        Class expressions{' '}
        <button className="link" onClick={() => setHelp(!help)}>
          {help ? 'hide help' : 'help'}
        </button>
      </h3>
      {help && (
        <div className="hint axiom-help">
          Write what the restrictions above can't say, in Manchester syntax, using the model's names:
          <ul>
            <li>
              <code>Patient and (hasCondition some (Condition and (severity value Severe)))</code>
            </li>
            <li>
              <code>treatedBy only (Doctor or Nurse)</code>, <code>not Child</code>, <code>{'{Alice, Bob}'}</code>
            </li>
            <li>
              <code>hasPart min 2 Wheel</code>, <code>inverse hasPart some Car</code>, <code>age some xsd:integer[&gt;= 18, &lt; 65]</code>
            </li>
          </ul>
          “Is a kind of” adds a condition every {node.data.label || 'member'} meets; “Is the same as” defines it: anything that fits is one.
          Names with spaces go in single quotes: <code>'Critical patient'</code>.
        </div>
      )}
      {axioms.map((a) => {
        const { error } = a.text.trim() ? checkClassExpr(a.text, resolver) : { error: undefined }
        return (
          <div key={a.id} className={`axiom ${a.kind === 'equivalentTo' ? 'defining' : ''}`}>
            <div className="axiom-row">
              <SearchSelect
                value={a.kind}
                onChange={(v) => patch(a.id, { kind: v as ClassAxiom['kind'] })}
                options={[
                  { value: 'subClassOf', label: 'Is a kind of', description: 'A condition every member meets (rdfs:subClassOf)' },
                  { value: 'equivalentTo', label: 'Is the same as', description: 'A definition: anything that fits is a member (owl:equivalentClass)' },
                ]}
              />
              <button className="icon" title="Remove" onClick={() => set(axioms.filter((x) => x.id !== a.id))}>
                ×
              </button>
            </div>
            <textarea
              rows={2}
              spellCheck={false}
              className={`axiom-text ${error ? 'bad' : ''}`}
              value={a.text}
              placeholder="e.g. hasPart some (Engine and (fuel value Electric))"
              onChange={(e) => patch(a.id, { text: e.target.value })}
            />
            {error && (
              <div className="axiom-error">
                <code>
                  {a.text.slice(Math.max(0, error.pos - 20), error.pos)}
                  <mark>{a.text.slice(error.pos, Math.max(error.end, error.pos + 1)) || ' '}</mark>
                  {a.text.slice(Math.max(error.end, error.pos + 1), Math.max(error.end, error.pos + 1) + 20)}
                </code>
                <div>
                  {error.message} (at character {error.pos + 1})
                </div>
              </div>
            )}
          </div>
        )
      })}
      <button className="secondary" onClick={() => set([...axioms, { id: uid('ax'), kind: 'subClassOf', text: '' }])}>
        + Add class expression
      </button>
    </div>
  )
}
