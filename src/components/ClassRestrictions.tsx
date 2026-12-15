import { useStore } from '../store'
import { QUANTIFIERS, XSD_TYPES, type AppEdge, type AppNode, type ClassNodeT, type FillerExpr, type Quantifier, type Restriction } from '../types'
import { uid } from '../lib/names'
import { enumIdOf, isEnumRange } from '../lib/model'
import {
  QUANTIFIER_INFO,
  dataProperties,
  definitionText,
  isCounted,
  objectProperties,
  propKey,
  restrictionText,
} from '../lib/properties'
import { SearchSelect } from './SearchSelect'

/**
 * A class's restrictions, Protégé-style:
 *  - necessary conditions: every member of the class meets them (rdfs:subClassOf a restriction);
 *  - definition: being one of the superclasses AND meeting all of these is enough to be a member
 *    (owl:equivalentClass), which makes it a defined class a reasoner can classify into.
 */
export function ClassRestrictions({
  node,
  nodes,
  edges,
  superLabels,
}: {
  node: ClassNodeT
  nodes: AppNode[]
  edges: AppEdge[]
  superLabels: string[]
}) {
  const update = useStore((s) => s.updateClass)
  const rs = node.data.restrictions ?? []
  const name = node.data.label || 'this class'
  const save = (list: Restriction[]) => update(node.id, { restrictions: list.length ? list : undefined })
  const patch = (id: string, p: Partial<Restriction>) => save(rs.map((r) => (r.id === id ? { ...r, ...p } : r)))
  const add = (defining: boolean) =>
    save([...rs, { id: uid('rs'), property: '', propertyKind: 'object', quantifier: 'some', filler: '', ...(defining ? { defining: true } : {}) }])
  const necessary = rs.filter((r) => !r.defining)
  const defining = rs.filter((r) => r.defining)

  const row = (r: Restriction) => (
    <RestrictionRow
      key={r.id}
      r={r}
      ownerId={node.id}
      nodes={nodes}
      edges={edges}
      onChange={(p) => patch(r.id, p)}
      onRemove={() => save(rs.filter((x) => x.id !== r.id))}
    />
  )

  return (
    <div className="restrictions">
      <h3>Restrictions</h3>
      <div className="restr-head">
        <b>Necessary conditions</b>
        <span className="muted"> — every {name} …</span>
      </div>
      {necessary.map(row)}
      <button className="add-trigger" onClick={() => add(false)}>
        + Add condition
      </button>

      <div className="restr-head">
        <b>Definition</b> <span className="def-chip">≡</span>
        <span className="muted">
          {' '}
          — anything that is {superLabels.length ? `a ${superLabels.join(' and a ')}` : 'anything'} and meets all of these is a {name}
        </span>
      </div>
      {defining.map(row)}
      {defining.length > 0 && (
        <div className="definition-text" title="The class's definition in Manchester syntax (as Protégé shows it)">
          {name} ≡ {definitionText(superLabels, defining, nodes)}
        </div>
      )}
      <button className="add-trigger" onClick={() => add(true)}>
        + Add to definition
      </button>
    </div>
  )
}

/** One restriction: property, quantifier, count or value, and the filler (a class, type, individual or class expression). */
export function RestrictionRow({
  r,
  ownerId,
  nodes,
  edges,
  onChange,
  onRemove,
  canDefine = true,
}: {
  r: Restriction
  /** the class (or individual) it belongs to; a class's own links suggest the filler */
  ownerId: string
  nodes: AppNode[]
  edges: AppEdge[]
  onChange: (p: Partial<Restriction>) => void
  onRemove: () => void
  /** offer moving it into the class's definition */
  canDefine?: boolean
}) {
  const objs = objectProperties(edges)
  const datas = dataProperties(nodes)
  const dataRange = datas.find((d) => propKey(d.name) === propKey(r.property))?.range
  const valueEnum = r.propertyKind === 'data' && dataRange && isEnumRange(dataRange) ? nodes.find((n) => n.id === enumIdOf(dataRange)) : undefined
  const counted = isCounted(r.quantifier)

  const pickProperty = (v: string) => {
    const kind = v.startsWith('o:') ? 'object' : 'data'
    const property = v.slice(2)
    const p: Partial<Restriction> = { property, propertyKind: kind }
    if (kind !== r.propertyKind) {
      p.filler = ''
      if (r.quantifier === 'value') p.value = undefined
    }
    // an object property this class already links with: start from the link's target class
    if (kind === 'object' && r.quantifier !== 'value' && (!r.filler || kind !== r.propertyKind)) {
      const link = edges.find((e) => e.source === ownerId && e.data?.kind === 'objectProperty' && propKey(e.data.label) === propKey(property))
      if (link) p.filler = link.target
    }
    onChange(p)
  }

  const fillerOptions =
    r.propertyKind === 'object'
      ? [
          { value: '', label: counted ? '(any — unqualified)' : 'Thing (anything)' },
          ...nodes.filter((n) => n.type === 'class').map((c) => ({ value: c.id, label: c.data.label, group: 'Classes' })),
        ]
      : [
          { value: '', label: counted ? '(any — unqualified)' : 'Literal (any value)' },
          ...XSD_TYPES.map((t) => ({ value: t, label: t, group: 'Types' })),
          ...nodes.filter((n) => n.type === 'enum').map((e) => ({ value: `enum:${e.id}`, label: e.data.label, group: 'Enumerations' })),
        ]

  return (
    <div className={`restr ${r.defining ? 'defining' : ''}`}>
      <div className="restr-row">
        <SearchSelect
          value={r.property ? `${r.propertyKind === 'object' ? 'o' : 'd'}:${r.property}` : ''}
          placeholder="property…"
          searchPlaceholder="Search properties…"
          onChange={pickProperty}
          options={[
            ...(r.property && !objs.concat(datas).some((x) => propKey(x.name) === propKey(r.property))
              ? [{ value: `${r.propertyKind === 'object' ? 'o' : 'd'}:${r.property}`, label: `${r.property} (not found)`, disabled: true }]
              : []),
            ...objs.map((o) => ({ value: `o:${o.name}`, label: o.name, group: 'Object properties', hint: o.inverseOf ? `inverse of ${o.inverseOf}` : undefined })),
            ...datas.map((d) => ({ value: `d:${d.name}`, label: d.name, group: 'Data properties' })),
          ]}
        />
        <SearchSelect
          value={r.quantifier}
          onChange={(v) =>
            onChange({
              quantifier: v as Quantifier,
              ...(isCounted(v as Quantifier) && r.count === undefined ? { count: 1 } : {}),
              // a class filler can't stand for an individual value, and the other way round
              ...(r.propertyKind === 'object' && (v === 'value') !== (r.quantifier === 'value') ? { filler: '' } : {}),
            })
          }
          options={QUANTIFIERS.map((q) => ({
            value: q,
            label: QUANTIFIER_INFO[q].label,
            description: QUANTIFIER_INFO[q].explain,

          }))}
        />
        {counted && (
          <input
            className="restr-count"
            type="number"
            min={0}
            value={r.count ?? ''}
            onChange={(e) => onChange({ count: e.target.value === '' ? undefined : Number(e.target.value) })}
          />
        )}
        {canDefine && (
          <button
            className="icon"
            title={r.defining ? 'Make it a necessary condition only' : 'Move it into the definition'}
            onClick={() => onChange({ defining: r.defining ? undefined : true })}
          >
            ⇅
          </button>
        )}
        <button className="icon" title="Remove" onClick={onRemove}>
          ×
        </button>
      </div>
      <div className="restr-row">
        {r.quantifier === 'value' && r.propertyKind === 'object' ? (
          <SearchSelect
            value={r.filler}
            placeholder="individual…"
            searchPlaceholder="Search individuals…"
            onChange={(v) => onChange({ filler: v })}
            options={nodes.filter((n) => n.type === 'individual').map((n) => ({ value: n.id, label: n.data.label }))}
          />
        ) : r.quantifier === 'value' ? (
          valueEnum?.type === 'enum' ? (
            <SearchSelect
              value={r.value ?? ''}
              placeholder="value…"
              onChange={(v) => onChange({ value: v })}
              options={valueEnum.data.values.filter((v) => v.trim()).map((v) => ({ value: v, label: v }))}
            />
          ) : (
            <input value={r.value ?? ''} placeholder={dataRange ? `a ${dataRange} value` : 'value'} onChange={(e) => onChange({ value: e.target.value })} />
          )
        ) : r.propertyKind === 'object' ? (
          <ObjectFiller r={r} nodes={nodes} edges={edges} onChange={onChange} fillerOptions={fillerOptions} />
        ) : (
          <SearchSelect value={r.filler} searchPlaceholder="Search…" onChange={(v) => onChange({ filler: v })} options={fillerOptions} />
        )}
      </div>
      <div className="restr-text">{restrictionText(r, nodes)}</div>
    </div>
  )
}

type Mode = 'class' | FillerExpr['op']
const MODE_LABEL: Record<Mode, string> = {
  class: 'a class',
  not: 'not …',
  or: '… or …',
  and: '… and …',
  nested: 'a restriction',
}

/** An object property's filler: a named class, or a class expression (not, or, and, a nested restriction). */
function ObjectFiller({
  r,
  nodes,
  edges,
  onChange,
  fillerOptions,
}: {
  r: Restriction
  nodes: AppNode[]
  edges: AppEdge[]
  onChange: (p: Partial<Restriction>) => void
  fillerOptions: { value: string; label: string; group?: string }[]
}) {
  const x = r.fillerExpr
  const mode: Mode = x?.op ?? 'class'
  const classes = nodes.filter((n) => n.type === 'class').map((c) => ({ value: c.id, label: c.data.label }))
  const setMode = (m: Mode) => {
    if (m === mode) return
    if (m === 'class') return onChange({ fillerExpr: undefined })
    const start = r.filler ? [r.filler] : []
    onChange({
      fillerExpr: m === 'nested' ? { op: 'nested', property: '', quantifier: 'some', target: '' } : { op: m, classes: m === 'not' ? start.slice(0, 1) : start },
      filler: '',
    })
  }
  const setX = (next: FillerExpr) => onChange({ fillerExpr: next })
  return (
    <div className="filler-expr">
      <SearchSelect
        value={mode}
        onChange={(v) => setMode(v as Mode)}
        options={(Object.keys(MODE_LABEL) as Mode[]).map((m) => ({ value: m, label: MODE_LABEL[m] }))}
      />
      {mode === 'class' && <SearchSelect value={r.filler} searchPlaceholder="Search…" onChange={(v) => onChange({ filler: v })} options={fillerOptions} />}
      {x && x.op === 'not' && (
        <SearchSelect value={x.classes[0] ?? ''} placeholder="class…" searchPlaceholder="Search classes…" onChange={(v) => setX({ op: 'not', classes: [v] })} options={classes} />
      )}
      {x && (x.op === 'or' || x.op === 'and') && (
        <div className="chips">
          {x.classes.map((c, i) => (
            <span key={c + i} className="chip">
              {i > 0 && <i className="muted">{x.op} </i>}
              {nodes.find((n) => n.id === c)?.data.label ?? '(deleted)'}
              <button className="icon" title="Remove" onClick={() => setX({ ...x, classes: x.classes.filter((_, j) => j !== i) })}>
                ×
              </button>
            </span>
          ))}
          <SearchSelect
            value=""
            placeholder="+ class…"
            searchPlaceholder="Search classes…"
            triggerClassName="add-trigger tiny"
            onChange={(v) => v && setX({ ...x, classes: [...x.classes, v] })}
            options={classes.filter((c) => !x.classes.includes(c.value))}
          />
        </div>
      )}
      {x && x.op === 'nested' && (
        <div className="nested-restr">
          <SearchSelect
            value={x.property}
            placeholder="property…"
            searchPlaceholder="Search object properties…"
            onChange={(v) => setX({ ...x, property: v })}
            options={objectProperties(edges).map((p) => ({ value: p.name, label: p.name }))}
          />
          <SearchSelect
            value={x.quantifier}
            onChange={(v) => setX({ ...x, quantifier: v as 'some' | 'only' | 'value', target: '' })}
            options={(['some', 'only', 'value'] as const).map((q) => ({ value: q, label: q, description: QUANTIFIER_INFO[q].explain }))}
          />
          <SearchSelect
            value={x.target}
            placeholder={x.quantifier === 'value' ? 'individual…' : 'Thing (anything)'}
            searchPlaceholder="Search…"
            onChange={(v) => setX({ ...x, target: v })}
            options={
              x.quantifier === 'value'
                ? nodes.filter((n) => n.type === 'individual').map((n) => ({ value: n.id, label: n.data.label }))
                : [{ value: '', label: 'Thing (anything)' }, ...classes]
            }
          />
        </div>
      )}
    </div>
  )
}
