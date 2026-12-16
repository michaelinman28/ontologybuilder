import { Handle, Position, type NodeProps } from '@xyflow/react'
import { CommentBadge } from './Comments'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../store'
import type { ClassNodeT, EnumNodeT, IndividualNodeT, Range } from '../types'
import { enumIdOf, isEnumRange } from '../lib/model'
import { displayLabel, isDeprecated } from '../lib/annotations'
import type { DatatypeNodeT } from '../lib/propertyGraph'
import { restrictionText } from '../lib/properties'
import { isOutside, outsideTerm } from '../lib/terms'

/** where the diagonal dots sit: a box's corners, or 45° points on a circle's rim */
const CIRCLE_45 = `${((1 - Math.SQRT1_2) / 2) * 100}%`
const diagonalStyle = (id: 'tr' | 'br' | 'bl' | 'tl', round: boolean) => {
  const near = round ? CIRCLE_45 : '0%'
  const far = round ? `calc(100% - ${CIRCLE_45})` : '100%'
  const left = id === 'tr' || id === 'br' ? far : near
  return id[0] === 't' ? { left, top: near } : { left, bottom: near, top: 'auto' }
}

/** Eight connectable handles (four sides, four diagonals); ConnectionMode.Loose lets any handle start or end a link. */
function Handles({ round = false }: { round?: boolean }) {
  return (
    <>
      <Handle type="source" position={Position.Top} id="t" />
      <Handle type="source" position={Position.Right} id="r" />
      <Handle type="source" position={Position.Bottom} id="b" />
      <Handle type="source" position={Position.Left} id="l" />
      {(['tr', 'br', 'bl', 'tl'] as const).map((id) => (
        <Handle
          key={id}
          type="source"
          id={id}
          className="diag-handle"
          position={id[0] === 't' ? Position.Top : Position.Bottom}
          style={diagonalStyle(id, round)}
        />
      ))}
    </>
  )
}

/** Invisible anchors for derived links (graph view); nothing can be connected from them by hand. */
function AnchorHandles() {
  return (
    <>
      {(['t', 'r', 'b', 'l'] as const).map((id) => (
        <Handle
          key={id}
          type="source"
          id={id}
          isConnectable={false}
          className="anchor-handle"
          position={{ t: Position.Top, r: Position.Right, b: Position.Bottom, l: Position.Left }[id]}
        />
      ))}
    </>
  )
}

/** id → label for every enumeration, so class cards can show enum-typed properties by name. */
const useEnumLabels = () =>
  useStore(
    useShallow((s) => Object.fromEntries(s.nodes.filter((n) => n.type === 'enum').map((n) => [n.id, displayLabel(n.data.label, n.data.annotations, s.meta.displayLang)]))),
  )

export function rangeLabel(range: Range, enumLabels: Record<string, string>): string {
  return isEnumRange(range) ? (enumLabels[enumIdOf(range)] ?? '?enum') : range
}

export function ClassNode({ id, data, selected }: NodeProps<ClassNodeT>) {
  const enumLabels = useEnumLabels()
  // the reasoner found that nothing can be a member of this class
  const unsat = useStore((s) => !!s.inference?.consistent && s.inference.unsatisfiable.includes(id))
  const lang = useStore((s) => s.meta.displayLang)
  // a term of an outside vocabulary (foaf:Person): used here, defined there
  const meta = useStore((s) => s.meta)
  const vocab = outsideTerm(meta, data.label)?.vocabulary
  const outside = vocab ? 'outside' : ''
  const outsideTip = vocab ? `From ${vocab.title ?? vocab.prefix + ':'} (${vocab.namespace}): defined there, used here` : ''
  const disjointNames = useStore(
    useShallow((s) => (data.disjointWith ?? []).map((id) => s.nodes.find((n) => n.id === id)?.data.label ?? '?')),
  )
  const rules = [data.disjointSubclasses && 'disjoint', data.completeSubclasses && 'complete'].filter(Boolean)
  // restrictions as Manchester-style text; "≡" marks the ones that define the class
  const restrictions = useStore(
    useShallow((s) => (data.restrictions ?? []).filter((r) => r.property.trim()).map((r) => `${r.defining ? '≡ ' : ''}${restrictionText(r, s.nodes)}`)),
  )
  const defined = (data.restrictions ?? []).some((r) => r.defining && r.property.trim())
  const definedChip = defined && (
    <span className="defined-chip" title="Defined class: anything meeting its definition is classified as one (owl:equivalentClass)">
      ≡
    </span>
  )
  const restrictionList = restrictions.length > 0 && (
    <ul className="node-restrictions" title="Class restrictions">
      {restrictions.map((t, i) => (
        <li key={i} className={t.startsWith('≡') ? 'defining' : ''}>
          {t}
        </li>
      ))}
    </ul>
  )
  const layout = useStore((s) => s.propertyLayout)
  const attached = layout !== 'inside'
  const header = (
      <div className="class-header" title={outsideTip || undefined}>
        <span className="badge">C</span>
        <span className="class-name">
          {displayLabel(data.label, data.annotations, lang) || 'Unnamed'}
        </span>
        <CommentBadge id={id} />
        {definedChip}
        {disjointNames.length > 0 && (
          <span className="disjoint-chip-node" title={`Disjoint with ${disjointNames.join(', ')}`}>
            ⊥{disjointNames.length > 1 ? disjointNames.length : ''}
          </span>
        )}
      </div>
  )
  const rulesTag = (
    <>
      {rules.length > 0 && (
        <div className="sub-rules-tag" title="Rules for this class's subclasses">
          subclasses {'{'}
          {rules.join(', ')}
          {'}'}
        </div>
      )}
    </>
  )
  const propList = (
    <ul className="props">
          {data.dataProperties.map((p) => (
            <li key={p.id} className={`${p.key ? 'is-key' : ''} ${isDeprecated(p.annotations) ? 'deprecated' : ''} ${isOutside(meta, p.name) ? 'outside' : ''}`}>
              <span>
                {p.key && <span className="key" title="Key">⚷ </span>}
                {displayLabel(p.name, p.annotations, lang) || '—'}
                {p.required && <span className="req">*</span>}
              </span>
              <span className={`type ${isEnumRange(p.range) ? 'enum-type' : ''}`}>
                {rangeLabel(p.range, enumLabels)}
                {p.multiple ? '[]' : ''}
              </span>
            </li>
          ))}
        </ul>
  )
  if (layout === 'graph') {
    // VOWL style: the class is a circle; its data properties are separate rectangles around it
    const name = displayLabel(data.label, data.annotations, lang) || 'Unnamed'
    return (
      <div
        className={`class-circle ${selected ? 'selected' : ''} ${isDeprecated(data.annotations) ? 'deprecated' : ''} ${unsat ? 'unsat' : ''} ${outside}`}
        title={[
          name,
          outsideTip,
          unsat ? 'The reasoner found that nothing can be a member of this class' : '',
          disjointNames.length ? `Disjoint with ${disjointNames.join(', ')}` : '',
          rules.length ? `Subclasses: ${rules.join(', ')}` : '',
          ...restrictions,
        ].filter(Boolean).join('\n')}
      >
        <Handles round />
        <span className="class-name">{breakable(name)}</span>
        <span className="circle-tags">
          <CommentBadge id={id} />
          {definedChip}
          {restrictions.length > 0 && !defined && <span className="restr-chip">∃{restrictions.length}</span>}
          {disjointNames.length > 0 && (
            <span className="disjoint-chip-node" title={`Disjoint with ${disjointNames.join(', ')}`}>
              ⊥{disjointNames.length > 1 ? disjointNames.length : ''}
            </span>
          )}
        </span>
        {rules.length > 0 && <span className="circle-rules">{'{'}{rules.join(', ')}{'}'}</span>}
      </div>
    )
  }
  const cls = `class-node ${attached ? 'attached' : ''} ${selected ? 'selected' : ''} ${isDeprecated(data.annotations) ? 'deprecated' : ''} ${unsat ? 'unsat' : ''} ${outside}`

  if (attached) {
    // the class and its data properties as two boxes joined by a short connector; they move as one node
    return (
      <div className={cls}>
        <Handles />
        <div className="class-box">
          {header}
          {rulesTag}
          {restrictionList}
        </div>
        {layout === 'attached' && data.dataProperties.length > 0 && (
          <>
            <div className="attach-line" />
            <div className="prop-box" title="Data properties">
              {propList}
            </div>
          </>
        )}
      </div>
    )
  }
  return (
    <div className={cls}>
      <Handles />
      {header}
      {data.dataProperties.length > 0 ? propList : <div className="props-empty">No data properties</div>}
      {rulesTag}
      {restrictionList}
    </div>
  )
}

export function EnumNode({ id, data, selected }: NodeProps<EnumNodeT>) {
  const values = data.values.filter((v) => v.trim())
  const lang = useStore((s) => s.meta.displayLang)
  return (
    <div className={`enum-node ${selected ? 'selected' : ''} ${isDeprecated(data.annotations) ? 'deprecated' : ''}`}>
      <AnchorHandles />
      <div className="enum-header">
        <span className="badge badge-enum">E</span>
        <span className="class-name">{displayLabel(data.label, data.annotations, lang) || 'Unnamed'}</span>
        <CommentBadge id={id} />
      </div>
      <ul className="enum-values">
        {values.length ? values.map((v, i) => <li key={i}>{v}</li>) : <li className="props-empty">No values</li>}
      </ul>
    </div>
  )
}

/** a camelCase / PascalCase name with line-break chances between its words (CustomerAccount → Customer|Account) */
const breakable = (name: string) =>
  name.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=_)/).flatMap((part, i) => (i ? [<wbr key={i} />, part] : [part]))

/** Graph view: one data property as a rectangle (name and type); derived, not part of the model. */
export function DatatypeNode({ data }: NodeProps<DatatypeNodeT>) {
  return (
    <div
      className={`datatype-node ${data.active ? 'active' : ''} ${data.isKey ? 'key' : ''} ${data.isEnum ? 'enum' : ''}`}
      title={`${data.isKey ? 'Key: ' : ''}${data.name}${data.required ? ' (required)' : ''}\n${data.label}${data.multiple ? ' — many values' : ''}\n\nDrag to move; click to edit its class`}
    >
      <AnchorHandles />
      <span className="dp-name">
        {data.isKey && <span className="key">⚷ </span>}
        {data.name}
        {data.required && <span className="req">*</span>}
      </span>
      <span className="dp-type">
        {data.label}
        {data.multiple ? '[]' : ''}
      </span>
    </div>
  )
}

/** A named individual: a rounded card with its classes and data values; links come from its eight dots. */
export function IndividualNode({ id, data, selected }: NodeProps<IndividualNodeT>) {
  const lang = useStore((s) => s.meta.displayLang)
  const types = useStore(
    useShallow((s) =>
      s.edges
        .filter((e) => e.data?.kind === 'instanceOf' && e.source === id)
        .map((e) => s.nodes.find((n) => n.id === e.target)?.data.label ?? '?'),
    ),
  )
  const values = data.values.filter((v) => v.property.trim() && v.value.trim())
  // classes the reasoner found it belongs to
  const inferred = useStore(
    useShallow((s) =>
      s.inference?.consistent && s.showInferred
        ? s.inference.types.filter((t) => t.individual === id).map((t) => s.nodes.find((n) => n.id === t.cls)?.data.label ?? '?')
        : [],
    ),
  )
  // what the live SHACL check found wrong with its data
  const problems = useStore(useShallow((s) => s.dataCheck?.problems.filter((p) => p.node === id).map((p) => p.message) ?? []))
  return (
    <div
      className={`individual-node ${selected ? 'selected' : ''} ${isDeprecated(data.annotations) ? 'deprecated' : ''} ${problems.length ? 'has-problems' : ''}`}
    >
      <Handles />
      <div className="individual-header">
        <span className="badge badge-individual">I</span>
        <span className="class-name">{displayLabel(data.label, data.annotations, lang) || 'Unnamed'}</span>
        <CommentBadge id={id} />
        {problems.length > 0 && (
          <span className="problem-chip" title={`Data check:\n${problems.map((m) => `• ${m}`).join('\n')}`}>
            ⚠ {problems.length}
          </span>
        )}
        {(data.sameAs?.length ?? 0) > 0 && (
          <span className="same-chip" title="Same as another individual (owl:sameAs)">
            =
          </span>
        )}
        {(data.differentFrom?.length ?? 0) > 0 && (
          <span className="same-chip" title="Different from other individuals (owl:differentFrom)">
            ≠
          </span>
        )}
        {(data.negatives?.length ?? 0) > 0 && (
          <span className="same-chip" title={`${data.negatives!.length} negative fact(s)`}>
            ¬{data.negatives!.length}
          </span>
        )}
        {(data.typeRestrictions?.length ?? 0) > 0 && (
          <span className="same-chip" title="Also a member of a class expression">
            ∃
          </span>
        )}
      </div>
      <div className="individual-types" title="Instance of">
        {types.length ? types.join(', ') : 'no class'}
        {inferred.length > 0 && (
          <span className="inferred-types" title="Inferred by the reasoner">
            {' '}
            → {inferred.join(', ')}
          </span>
        )}
      </div>
      {values.length > 0 && (
        <ul className="individual-values">
          {values.map((v) => (
            <li key={v.id}>
              <span>{v.property}</span>
              <span className="val">
                {v.value}
                {v.lang ? `@${v.lang}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export const nodeTypes = { class: ClassNode, enum: EnumNode, individual: IndividualNode, datatype: DatatypeNode }
