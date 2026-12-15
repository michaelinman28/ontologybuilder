import { useStore } from '../store'
import type { AppEdge, AppNode, EdgeData } from '../types'
import { objectProperties, propKey } from '../lib/properties'
import { SearchSelect } from './SearchSelect'
import { Field } from './Inspector'

/** Property-level settings live on every link that carries the property: update them all together. */
export function useUpdateProperty() {
  const updateEdge = useStore((s) => s.updateEdge)
  return (label: string, patch: Partial<EdgeData>) => {
    for (const e of useStore.getState().edges) {
      if (e.data?.kind === 'objectProperty' && propKey(e.data.label) === propKey(label)) updateEdge(e.id, patch)
    }
  }
}

/** "Equivalent to": another property with exactly the same meaning (owl:equivalentProperty). */
export function EquivalentPropertyField({ value, options, onChange }: { value?: string; options: string[]; onChange: (v: string | undefined) => void }) {
  const missing = value && !options.includes(value)
  return (
    <Field label="Equivalent to (owl:equivalentProperty)">
      <SearchSelect
        value={value ?? ''}
        searchPlaceholder="Search properties…"
        onChange={(v) => onChange(v || undefined)}
        options={[
          { value: '', label: '(none)', description: 'No other property means exactly the same' },
          ...(missing ? [{ value: value!, label: `${value} (not found)`, disabled: true }] : []),
          ...options.map((o) => ({ value: o, label: o })),
        ]}
      />
    </Field>
  )
}

/**
 * Property chains: "hasParent then hasBrother implies hasUncle" (owl:propertyChainAxiom). Each chain is a row of
 * property pickers; the property being edited is implied wherever the whole chain holds.
 */
export function PropertyChains({ edge, edges }: { edge: AppEdge; edges: AppEdge[] }) {
  const updateProperty = useUpdateProperty()
  const data = edge.data!
  const chains = data.chains ?? []
  const names = objectProperties(edges).map((p) => p.name)
  const save = (next: string[][]) => updateProperty(data.label, { chains: next.length ? next : undefined })
  const setStep = (ci: number, si: number, v: string) => save(chains.map((c, i) => (i === ci ? c.map((s, j) => (j === si ? v : s)) : c)))
  return (
    <div className="chains">
      <h3>Implied by a chain</h3>
      <p className="hint">
        Where the properties of a chain follow one another, {data.label || 'this property'} holds from the first individual to the last,
        e.g. <i>hasParent</i> then <i>hasBrother</i> implies <i>hasUncle</i>.
      </p>
      {chains.map((chain, ci) => (
        <div key={ci} className="chain-row">
          {chain.map((step, si) => (
            <span key={si} className="chain-step">
              {si > 0 && <span className="chain-then">then</span>}
              <SearchSelect
                value={step}
                placeholder="property…"
                searchPlaceholder="Search object properties…"
                onChange={(v) => setStep(ci, si, v)}
                options={[...(step && !names.includes(step) ? [{ value: step, label: `${step} (not found)`, disabled: true }] : []), ...names.map((n) => ({ value: n, label: n }))]}
              />
              {chain.length > 2 && (
                <button className="icon" title="Remove this step" onClick={() => save(chains.map((c, i) => (i === ci ? c.filter((_, j) => j !== si) : c)))}>
                  ×
                </button>
              )}
            </span>
          ))}
          <button className="add-trigger tiny" title="Add a step" onClick={() => save(chains.map((c, i) => (i === ci ? [...c, ''] : c)))}>
            + step
          </button>
          <span className="chain-then">⇒ {data.label || '…'}</span>
          <button className="icon" title="Remove this chain" onClick={() => save(chains.filter((_, i) => i !== ci))}>
            ×
          </button>
        </div>
      ))}
      <button className="add-trigger" onClick={() => save([...chains, ['', '']])}>
        + Add chain
      </button>
    </div>
  )
}

/**
 * The domain and range written to OWL. By default they are the union of the classes this property's links join;
 * a broader class can be stated instead (e.g. Person rather than Patient ∪ Practitioner).
 */
export function DeclaredDomainRange({ edge, nodes, edges }: { edge: AppEdge; nodes: AppNode[]; edges: AppEdge[] }) {
  const updateProperty = useUpdateProperty()
  const data = edge.data!
  const links = edges.filter((e) => e.data?.kind === 'objectProperty' && propKey(e.data.label) === propKey(data.label))
  const label = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'
  const union = (ids: string[]) => [...new Set(ids)].map(label).join(' ∪ ')
  const classes = nodes.filter((n) => n.type === 'class').map((c) => ({ value: c.id, label: c.data.label }))
  return (
    <>
      <Field label="Domain (rdfs:domain)">
        <SearchSelect
          value={data.declaredDomain ?? ''}
          searchPlaceholder="Search classes…"
          onChange={(v) => updateProperty(data.label, { declaredDomain: v || undefined })}
          options={[{ value: '', label: `From its links: ${union(links.map((e) => e.source))}`, description: 'The classes the links start from' }, ...classes]}
        />
      </Field>
      <Field label="Range (rdfs:range)">
        <SearchSelect
          value={data.declaredRange ?? ''}
          searchPlaceholder="Search classes…"
          onChange={(v) => updateProperty(data.label, { declaredRange: v || undefined })}
          options={[{ value: '', label: `From its links: ${union(links.map((e) => e.target))}`, description: 'The classes the links point to' }, ...classes]}
        />
      </Field>
    </>
  )
}
