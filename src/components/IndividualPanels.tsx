import { useStore } from '../store'
import type { AppEdge, AppNode, ClassNodeT, IndividualNodeT, NegativeFact, PropertyValue, Restriction } from '../types'
import { uid } from '../lib/names'
import { enumIdOf, individualLocalName, isEnumRange, membersOf, typesOf } from '../lib/model'
import { assertionCandidates, objectProperties, propKey, valueCandidates } from '../lib/properties'
import { RestrictionRow } from './ClassRestrictions'
import { IndividualDataProblems, IndividualInferences } from './ReasonerPanel'
import { AnnotationsEditor } from './AnnotationsEditor'
import { SearchSelect } from './SearchSelect'
import { DeleteButton, Field, NameInput } from './Inspector'

/** The details of a named individual: its classes, data values, relations to other individuals, sameness. */
export function IndividualInspector({ node, nodes, edges }: { node: IndividualNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const meta = useStore((s) => s.meta)
  const update = useStore((s) => s.updateIndividual)
  const addLink = useStore((s) => s.addLink)
  const removeElement = useStore((s) => s.removeElement)
  const select = useStore((s) => s.select)
  const setSameAs = useStore((s) => s.setSameAs)
  const setDifferentFrom = useStore((s) => s.setDifferentFrom)
  const updateEdge = useStore((s) => s.updateEdge)
  const { id, data } = node
  const typeRs = data.typeRestrictions ?? []
  const saveTypeRs = (list: Restriction[]) => update(id, { typeRestrictions: list.length ? list : undefined })
  const negatives = data.negatives ?? []
  const saveNegatives = (list: NegativeFact[]) => update(id, { negatives: list.length ? list : undefined })
  const setNegative = (fid: string, patch: Partial<NegativeFact>) => saveNegatives(negatives.map((f) => (f.id === fid ? { ...f, ...patch } : f)))
  const types = typesOf(id, nodes, edges)
  const typeEdge = (cid: string) => edges.find((e) => e.data?.kind === 'instanceOf' && e.source === id && e.target === cid)
  const classes = nodes.filter((n): n is ClassNodeT => n.type === 'class')
  const individuals = nodes.filter((n): n is IndividualNodeT => n.type === 'individual' && n.id !== id)
  const out = edges.filter((e) => e.data?.kind === 'assertion' && e.source === id)
  const incoming = edges.filter((e) => e.data?.kind === 'assertion' && e.target === id && e.source !== id)
  const candidates = valueCandidates(id, nodes, edges)
  const setValue = (vid: string, patch: Partial<PropertyValue>) =>
    update(id, { values: data.values.map((v) => (v.id === vid ? { ...v, ...patch } : v)) })
  const name = (nid: string) => nodes.find((n) => n.id === nid)?.data.label ?? '?'

  return (
    <>
      <h2>
        <span className="badge badge-individual">I</span> Individual
      </h2>
      <Field label="Name">
        <NameInput id={id} value={data.label} onChange={(label) => update(id, { label })} />
      </Field>
      <div className="iri">
        {meta.prefix}:{individualLocalName(data.label)}
      </div>
      <Field label="Definition (skos:definition)">
        <textarea rows={2} value={data.description} placeholder="What this individual is" onChange={(e) => update(id, { description: e.target.value })} />
      </Field>

      <IndividualDataProblems id={id} />
      <IndividualInferences id={id} />
      <h3>Instance of</h3>
      <div className="chips">
        {types.map((t) => (
          <span key={t.id} className="chip">
            <button className="link" onClick={() => select(t.id)}>
              {t.data.label}
            </button>
            <button className="icon" title="Not an instance of this class" onClick={() => removeElement(typeEdge(t.id)!.id)}>
              ×
            </button>
          </span>
        ))}
        {types.length === 0 && <p className="muted">No class yet: drag from one of its dots onto a class, or pick one.</p>}
      </div>
      <SearchSelect
        value=""
        placeholder="+ Add class…"
        searchPlaceholder="Search classes…"
        triggerClassName="add-trigger"
        onChange={(cid) => cid && addLink({ source: id, target: cid, sourceHandle: null, targetHandle: null }, 'objectProperty', false)}
        options={classes.filter((c) => !types.some((t) => t.id === c.id)).map((c) => ({ value: c.id, label: c.data.label }))}
      />
      {typeRs.length > 0 && <div className="restr-head muted">Also a member of anything that…</div>}
      <div className="restrictions">
        {typeRs.map((r) => (
          <RestrictionRow
            key={r.id}
            r={r}
            ownerId={id}
            nodes={nodes}
            edges={edges}
            canDefine={false}
            onChange={(p) => saveTypeRs(typeRs.map((x) => (x.id === r.id ? { ...x, ...p } : x)))}
            onRemove={() => saveTypeRs(typeRs.filter((x) => x.id !== r.id))}
          />
        ))}
      </div>
      <button
        className="add-trigger"
        title="A membership given as a restriction, e.g. hasCondition some SevereCondition, when the exact individual isn't known"
        onClick={() => saveTypeRs([...typeRs, { id: uid('rs'), property: '', propertyKind: 'object', quantifier: 'some', filler: '' }])}
      >
        + Member of a class expression…
      </button>

      <h3>Data values</h3>
      {data.values.length === 0 && <p className="muted">No values yet.</p>}
      {data.values.map((v) => {
        const cand = candidates.find((c) => propKey(c.name) === propKey(v.property))
        const range = cand?.range
        const en = range && isEnumRange(range) ? nodes.find((n) => n.id === enumIdOf(range)) : undefined
        return (
          <div key={v.id} className="value-row">
            <SearchSelect
              value={v.property}
              placeholder="property…"
              searchPlaceholder="Search data properties…"
              onChange={(property) => setValue(v.id, { property })}
              options={[
                ...(v.property && !cand ? [{ value: v.property, label: `${v.property} (not found)`, disabled: true }] : []),
                ...candidates.map((c) => ({
                  value: c.name,
                  label: c.name,
                  group: c.fits ? 'Of its classes' : 'Other data properties',
                  hint: c.range,
                })),
              ]}
            />
            {en?.type === 'enum' ? (
              <SearchSelect
                value={v.value}
                placeholder="value…"
                onChange={(value) => setValue(v.id, { value })}
                options={en.data.values.filter((x) => x.trim()).map((x) => ({ value: x, label: x }))}
              />
            ) : range === 'boolean' ? (
              <SearchSelect
                value={v.value}
                placeholder="value…"
                onChange={(value) => setValue(v.id, { value })}
                options={[
                  { value: 'true', label: 'true' },
                  { value: 'false', label: 'false' },
                ]}
              />
            ) : (
              <input
                value={v.value}
                type={range === 'date' ? 'date' : range === 'integer' || range === 'decimal' ? 'number' : 'text'}
                step={range === 'decimal' ? 'any' : undefined}
                placeholder={range ? `a ${range}` : 'value'}
                onChange={(e) => setValue(v.id, { value: e.target.value })}
              />
            )}
            {(!range || range === 'string') && (
              <input
                className="lang"
                value={v.lang ?? ''}
                placeholder="lang"
                title="Language of the text, e.g. en (optional)"
                onChange={(e) => setValue(v.id, { lang: e.target.value || undefined })}
              />
            )}
            <button className="icon" title="Remove" onClick={() => update(id, { values: data.values.filter((x) => x.id !== v.id) })}>
              ×
            </button>
          </div>
        )
      })}
      <button
        className="add-trigger"
        onClick={() => update(id, { values: [...data.values, { id: uid('pv'), property: candidates.find((c) => c.fits)?.name ?? '', value: '' }] })}
      >
        + Add value
      </button>

      <h3>Related individuals</h3>
      {out.length === 0 && incoming.length === 0 && <p className="muted">None yet: drag from one of its dots onto another individual, or add one here.</p>}
      {out.map((e) => {
        const options = assertionCandidates(id, e.target, nodes, edges)
        return (
          <div key={e.id} className="value-row">
            <SearchSelect
              value={e.data!.label}
              placeholder="property…"
              searchPlaceholder="Search object properties…"
              onChange={(label) => updateEdge(e.id, { label })}
              options={[
                ...(e.data!.label && !options.some((o) => o.name === e.data!.label) ? [{ value: e.data!.label, label: `${e.data!.label} (not found)`, disabled: true }] : []),
                ...options.map((o) => ({ value: o.name, label: o.name, group: o.fits ? 'Fits their classes' : 'Other object properties' })),
              ]}
            />
            <button className="link" onClick={() => select(e.target)}>
              {name(e.target)}
            </button>
            <button className="icon" title="Remove" onClick={() => removeElement(e.id)}>
              ×
            </button>
          </div>
        )
      })}
      {incoming.map((e) => (
        <div key={e.id} className="value-row incoming">
          <button className="link" onClick={() => select(e.source)}>
            {name(e.source)}
          </button>
          <i>{e.data!.label}</i>
          <span className="muted">this</span>
        </div>
      ))}
      <SearchSelect
        value=""
        placeholder="+ Relate to individual…"
        searchPlaceholder="Search individuals…"
        triggerClassName="add-trigger"
        onChange={(tid) => tid && addLink({ source: id, target: tid, sourceHandle: null, targetHandle: null }, 'objectProperty', true)}
        options={[...individuals, node].map((n) => ({ value: n.id, label: n.id === id ? `${n.data.label} (itself)` : n.data.label }))}
      />

      <h3>Same as (owl:sameAs)</h3>
      <div className="chips">
        {(data.sameAs ?? []).map((sid) => (
          <span key={sid} className="chip">
            <button className="link" onClick={() => select(sid)}>
              {name(sid)}
            </button>
            <button className="icon" title="Not the same" onClick={() => setSameAs(id, sid, false)}>
              ×
            </button>
          </span>
        ))}
      </div>
      <SearchSelect
        value=""
        placeholder="+ Same individual as…"
        searchPlaceholder="Search individuals…"
        triggerClassName="add-trigger"
        onChange={(sid) => sid && setSameAs(id, sid, true)}
        options={individuals.filter((n) => !data.sameAs?.includes(n.id)).map((n) => ({ value: n.id, label: n.data.label, description: 'Another name for the same thing' }))}
      />

      <h3>Different from (owl:differentFrom)</h3>
      <div className="chips">
        {(data.differentFrom ?? []).map((did) => (
          <span key={did} className="chip">
            <button className="link" onClick={() => select(did)}>
              {name(did)}
            </button>
            <button className="icon" title="Not known to be different" onClick={() => setDifferentFrom(id, did, false)}>
              ×
            </button>
          </span>
        ))}
      </div>
      <SearchSelect
        value=""
        placeholder="+ Different individual from…"
        searchPlaceholder="Search individuals…"
        triggerClassName="add-trigger"
        onChange={(did) => did && setDifferentFrom(id, did, true)}
        options={individuals.filter((n) => !data.differentFrom?.includes(n.id)).map((n) => ({ value: n.id, label: n.data.label, description: 'Certainly not the same thing' }))}
      />

      <h3>Not true (negative facts)</h3>
      {negatives.length === 0 && <p className="muted">None: facts not stated are simply unknown (open world).</p>}
      {negatives.map((f) => (
        <div key={f.id} className="value-row">
          <span className="muted">not</span>
          <SearchSelect
            value={f.property ? `${f.kind === 'object' ? 'o' : 'd'}:${f.property}` : ''}
            placeholder="property…"
            searchPlaceholder="Search properties…"
            onChange={(v) => setNegative(f.id, { property: v.slice(2), kind: v.startsWith('o:') ? 'object' : 'data', target: undefined, value: undefined })}
            options={[
              ...objectProperties(edges).map((p) => ({ value: `o:${p.name}`, label: p.name, group: 'Object properties' })),
              ...candidates.map((c) => ({ value: `d:${c.name}`, label: c.name, group: 'Data properties' })),
            ]}
          />
          {f.kind === 'object' ? (
            <SearchSelect
              value={f.target ?? ''}
              placeholder="individual…"
              searchPlaceholder="Search individuals…"
              onChange={(target) => setNegative(f.id, { target })}
              options={[...individuals, node].map((n) => ({ value: n.id, label: n.data.label }))}
            />
          ) : (
            <input value={f.value ?? ''} placeholder="value" onChange={(e) => setNegative(f.id, { value: e.target.value })} />
          )}
          <button className="icon" title="Remove" onClick={() => saveNegatives(negatives.filter((x) => x.id !== f.id))}>
            ×
          </button>
        </div>
      ))}
      <button
        className="add-trigger"
        title="State that something is false, e.g. MariaOkafor is not allergic to Aspirin (owl:NegativePropertyAssertion)"
        onClick={() => saveNegatives([...negatives, { id: uid('nf'), property: '', kind: 'object' }])}
      >
        + Add negative fact
      </button>

      <AnnotationsEditor annotations={data.annotations} onChange={(annotations) => update(id, { annotations })} elementType="individual" />
      <DeleteButton id={id} what="individual" />
    </>
  )
}

/** A class's individuals, and whether they are all of its members (owl:oneOf). */
export function ClassIndividuals({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const select = useStore((s) => s.select)
  const addIndividual = useStore((s) => s.addIndividual)
  const update = useStore((s) => s.updateClass)
  const members = membersOf(node.id, nodes, edges)
  return (
    <>
      <h3>Individuals</h3>
      {members.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="chips">
          {members.map((m) => (
            <span key={m.id} className="chip individual-chip">
              <button className="link" onClick={() => select(m.id)}>
                {m.data.label}
              </button>
            </span>
          ))}
        </div>
      )}
      <button
        className="add-trigger"
        onClick={() => {
          const nid = addIndividual(null, node.id)
          if (nid) useStore.setState({ selectNameOf: nid })
        }}
      >
        + New individual of {node.data.label || 'this class'}
      </button>
      <label className="check" title="owl:equivalentClass owl:oneOf ( … ): a closed list of members">
        <input type="checkbox" checked={!!node.data.enumerated} onChange={(e) => update(node.id, { enumerated: e.target.checked || undefined })} />
        Its members are exactly these individuals (owl:oneOf)
      </label>
    </>
  )
}

/** Details of an "instance of" link or an assertion between two individuals. */
export function IndividualLinkInspector({ edge, nodes, edges }: { edge: AppEdge; nodes: AppNode[]; edges: AppEdge[] }) {
  const updateEdge = useStore((s) => s.updateEdge)
  const select = useStore((s) => s.select)
  const src = nodes.find((n) => n.id === edge.source)
  const tgt = nodes.find((n) => n.id === edge.target)
  const data = edge.data
  if (!data || !src || !tgt) return null
  const options = data.kind === 'assertion' ? assertionCandidates(src.id, tgt.id, nodes, edges) : []
  return (
    <>
      <h2>{data.kind === 'instanceOf' ? 'Instance of' : 'Assertion'}</h2>
      <p className="sentence">
        <button className="link" onClick={() => select(src.id)}>
          <b>{src.data.label}</b>
        </button>{' '}
        {data.kind === 'instanceOf' ? 'is a' : <i>{data.label || '…'}</i>}{' '}
        <button className="link" onClick={() => select(tgt.id)}>
          <b>{tgt.data.label}</b>
        </button>
      </p>
      {data.kind === 'assertion' && (
        <Field label="Object property">
          <SearchSelect
            value={data.label}
            searchPlaceholder="Search object properties…"
            onChange={(label) => updateEdge(edge.id, { label })}
            options={[
              ...(data.label && !options.some((o) => o.name === data.label) ? [{ value: data.label, label: `${data.label} (not found)`, disabled: true }] : []),
              ...options.map((o) => ({ value: o.name, label: o.name, group: o.fits ? 'Fits their classes' : 'Other object properties' })),
            ]}
          />
        </Field>
      )}
      <p className="hint">
        {data.kind === 'instanceOf'
          ? `rdf:type — ${src.data.label} is a member of ${tgt.data.label} (and of every class above it).`
          : `A fact about these two individuals, using a property defined by the links between classes.`}
      </p>
      <DeleteButton id={edge.id} what="link" />
    </>
  )
}
