import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore } from '../store'
import {
  CARDINALITIES,
  CHARACTERISTICS,
  type Characteristic,
  XSD_TYPES,
  type AppEdge,
  type AppNode,
  type Cardinality,
  type ClassNodeT,
  type DataProperty,
  type EnumNodeT,
  type Range,
  LINE_STYLES,
  LINE_STYLE_LABEL,
  type LineStyle,
} from '../types'
import { uid } from '../lib/names'
import { isOutside, outsideTerm, termIri, termRef } from '../lib/terms'
import { termsOf } from '../lib/vocabularies'
import { isEnum, isEnumRange, superclassesOf } from '../lib/model'
import { ClassRestrictions } from './ClassRestrictions'
import { ClassIndividuals, IndividualInspector, IndividualLinkInspector } from './IndividualPanels'
import { dataProperties as dataPropertyNames, objectProperties, propKey, superCandidates } from '../lib/properties'
import { ClassInferences, DataCheckSection, ReasonerSection } from './ReasonerPanel'
import { DeclaredDomainRange, EquivalentPropertyField, PropertyChains, useUpdateProperty } from './PropertyAxioms'
import { validate } from '../lib/validate'
import { selfAndAncestors } from '../lib/disjoint'
import { SearchSelect } from './SearchSelect'
import { ClassAxioms, DisjointPropertiesField, FacetsEditor } from './Expressivity'
import { DataPropertyComments, SelectionComments } from './Comments'
import { facetText } from '../lib/facets'

const CARD_HELP: Record<Cardinality, string> = {
  '0..1': 'optional, at most one',
  '1': 'exactly one',
  '0..*': 'any number',
  '1..*': 'at least one',
}
import { CHARACTERISTIC_INFO, characteristicProblems } from '../lib/characteristics'
import { AnnotationsEditor } from './AnnotationsEditor'
import { AnnotationSettings } from './AnnotationSettings'

/**
 * The name field: focused when an element is opened (on touch screens only for a just-created one); its whole text is
 * selected for a just-created element.
 */
export function NameInput({ id, value, onChange, list }: { id: string; value: string; onChange: (v: string) => void; list?: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const created = useStore.getState().selectNameOf === id
    // on a touch screen (iPad, phone) focusing opens the on-screen keyboard: only do it to name a new element
    if (!created && window.matchMedia('(pointer: coarse)').matches) return
    el.focus()
    if (created) {
      el.select()
      useStore.setState({ selectNameOf: null })
    }
  }, [id])
  return <input ref={ref} value={value} list={list} onChange={(e) => onChange(e.target.value)} />
}

/** The IRI a name stands for; for an outside vocabulary's term, where it comes from. */
function TermIri({ name, upperFirst }: { name: string; upperFirst: boolean }) {
  const meta = useStore((s) => s.meta)
  const open = useStore((s) => s.setVocabularyDialog)
  const o = outsideTerm(meta, name)
  return (
    <>
      <div className="iri" title={termIri(meta, name, upperFirst)}>
        {termRef(meta, name, upperFirst)}
      </div>
      {o && (
        <p className="hint outside-note">
          From <b>{o.vocabulary.title ?? `${o.prefix}:`}</b> ({o.vocabulary.namespace}). It's used here, not defined: the export
          writes what this model says about it, but not a label, definition or other description of it.{' '}
          <button className="link" onClick={() => open(true)}>
            Vocabularies…
          </button>
        </p>
      )}
    </>
  )
}

/** Show only this element and its neighbours on the canvas (or leave that view). */
function FocusButton({ id }: { id: string }) {
  const focus = useStore((s) => s.focus)
  const setFocus = useStore((s) => s.setFocus)
  const on = focus?.id === id
  return (
    <button
      className={`link focus-btn ${on ? 'on' : ''}`}
      title={on ? 'Show the whole model again' : 'Show only this class and its neighbours on the canvas'}
      onClick={() => setFocus(on ? null : { id, depth: focus?.depth ?? 1 })}
    >
      {on ? 'Show all' : '◎ Focus'}
    </button>
  )
}

/** Suggestions for name fields: the terms of the model's outside vocabularies. */
export function VocabularyTermLists() {
  const vocabularies = useStore((s) => s.meta.vocabularies)
  const lists = { class: [] as string[], objectProperty: [] as string[], dataProperty: [] as string[] }
  for (const v of vocabularies ?? []) for (const t of termsOf(v)) lists[t.kind].push(`${v.prefix}:${t.local}`)
  return (
    <>
      <datalist id="vocab-classes">{lists.class.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="vocab-object-props">{lists.objectProperty.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="vocab-data-props">{lists.dataProperty.map((x) => <option key={x} value={x} />)}</datalist>
    </>
  )
}

/** screens where the details panel slides over the canvas instead of sitting beside it (iPad portrait, phones) */
const NARROW = '(max-width: 900px)'

export function Inspector() {
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const node = nodes.find((n) => n.selected)
  const edge = node ? undefined : edges.find((e) => e.selected)
  const float = useStore((s) => s.inspectorFloat)
  const lastFloat = useStore((s) => s.inspectorLastFloat)
  const setFloat = useStore((s) => s.setInspectorFloat)
  const panel = useRef<HTMLElement>(null)

  /** keep a floating window inside the browser window */
  const clamp = (r: { x: number; y: number; w: number; h: number }) => {
    const w = Math.min(Math.max(r.w, 280), window.innerWidth - 16)
    const h = Math.min(Math.max(r.h, 200), window.innerHeight - 16)
    return { w, h, x: Math.min(Math.max(r.x, 8), window.innerWidth - w - 8), y: Math.min(Math.max(r.y, 8), window.innerHeight - h - 8) }
  }

  const popOut = () => {
    const r = panel.current!.getBoundingClientRect()
    setFloat(clamp(lastFloat ?? { x: r.left - 40, y: r.top + 20, w: r.width, h: Math.min(r.height - 40, 640) }))
  }

  // drag the window by its title bar
  const startDrag = (e: React.PointerEvent) => {
    if (!float || (e.target as Element).closest('button')) return
    e.preventDefault()
    const start = { px: e.clientX, py: e.clientY, x: float.x, y: float.y }
    const move = (ev: PointerEvent) =>
      setFloat(clamp({ ...float, x: start.x + ev.clientX - start.px, y: start.y + ev.clientY - start.py }))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // resize from any edge or corner: dir says which edges move (n, s, e, w)
  const startResize = (dir: string) => (e: React.PointerEvent) => {
    if (!float) return
    e.preventDefault()
    e.stopPropagation()
    const start = { px: e.clientX, py: e.clientY, ...float }
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.px
      const dy = ev.clientY - start.py
      let { x, y, w, h } = start
      if (dir.includes('e')) w = start.w + dx
      if (dir.includes('s')) h = start.h + dy
      if (dir.includes('w')) {
        w = Math.max(280, start.w - dx)
        x = start.x + start.w - w
      }
      if (dir.includes('n')) {
        h = Math.max(200, start.h - dy)
        y = start.y + start.h - h
      }
      setFloat(clamp({ x, y, w, h }))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing-panel')
    }
    document.body.classList.add('resizing-panel')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // keep it on screen when the browser window shrinks
  useEffect(() => {
    if (!float) return
    const onResize = () => {
      const cur = useStore.getState().inspectorFloat
      if (cur) setFloat(clamp(cur))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [float !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  // hidden: a strip (wide screens) or a button over the canvas (iPad, phone). On narrow screens the panel covers the
  // canvas, so it follows the selection: tapping an element opens it, tapping empty canvas puts it away
  const collapsed = useStore((s) => s.inspectorCollapsed)
  const setCollapsed = useStore((s) => s.setInspectorCollapsed)
  const selectedId = node?.id ?? edge?.id
  useEffect(() => {
    if (!window.matchMedia(NARROW).matches) return
    // ⚙ Reason clears the selection to show its results in the model's details: those stay open
    if (!selectedId && useStore.getState().reasoning) return
    setCollapsed(!selectedId)
  }, [selectedId, setCollapsed])

  const title = node?.type === 'class' ? 'Class' : node?.type === 'enum' ? 'Enumeration' : node?.type === 'individual' ? 'Individual' : edge ? 'Link' : 'Model'
  if (collapsed && !float)
    return (
      <aside className="inspector collapsed">
        <button className="details-tab" title="Show the details panel" onClick={() => setCollapsed(false)}>
          ◂ Details{selectedId ? ` · ${title}` : ''}
        </button>
      </aside>
    )
  return (
    <aside
      ref={panel}
      className={`inspector ${float ? 'floating' : ''}`}
      style={float ? { left: float.x, top: float.y, width: float.w, height: float.h } : undefined}
    >
      <div className="panel-bar" onPointerDown={startDrag} title={float ? 'Drag to move' : undefined}>
        <span className="panel-title">{float ? `Details · ${title}` : 'Details'}</span>
        {float ? (
          <button className="panel-btn" title="Dock on the right" onClick={() => setFloat(null)}>
            ⇥ Dock
          </button>
        ) : (
          <span className="panel-btns">
            <button className="panel-btn pop-out-btn" title="Pop out into a floating window" onClick={popOut}>
              ⧉ Pop out
            </button>
            <button className="panel-btn" title="Hide the details panel (more room for the canvas)" onClick={() => setCollapsed(true)}>
              Hide ▸
            </button>
          </span>
        )}
      </div>
      {float &&
        ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => (
          <div key={d} className={`panel-resize r-${d}`} onPointerDown={startResize(d)} />
        ))}
      {float && <div className="panel-grip" onPointerDown={startResize('se')} title="Drag to resize" />}
      <div className="inspector-body">
        {node?.type === 'class' && <ClassInspector node={node} nodes={nodes} edges={edges} />}
        {node?.type === 'enum' && <EnumInspector node={node} nodes={nodes} />}
        {node?.type === 'individual' && <IndividualInspector node={node} nodes={nodes} edges={edges} />}
        {edge && <EdgeInspector edge={edge} nodes={nodes} edges={edges} />}
        {!node && !edge && <ModelInspector nodes={nodes} edges={edges} />}
        <SelectionComments />
      </div>
    </aside>
  )
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  )
}

export function DeleteButton({ id, what }: { id: string; what: string }) {
  const removeElement = useStore((s) => s.removeElement)
  return (
    <button className="danger" onClick={() => removeElement(id)}>
      Delete {what}
    </button>
  )
}

function LinkList({ id, nodes, edges }: { id: string; nodes: AppNode[]; edges: AppEdge[] }) {
  const select = useStore((s) => s.select)
  const name = (nid: string) => nodes.find((n) => n.id === nid)?.data.label ?? '?'
  const links = edges.filter((e) => e.source === id || e.target === id)
  if (links.length === 0) return <p className="muted">No links yet.</p>
  return (
    <ul className="link-list">
      {links.map((e) => {
        const verb = e.data?.kind === 'subClassOf' ? 'is a' : e.data?.kind === 'instanceOf' ? 'instance of' : e.data?.label
        return (
          <li key={e.id}>
            <button className="link" onClick={() => select(e.id)}>
              {name(e.source)} <b>{verb}</b> {name(e.target)}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function ClassInspector({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const update = useStore((s) => s.updateClass)
  const meta = useStore((s) => s.meta)
  const { id, data } = node
  const outside = isOutside(meta, data.label)
  const enums = nodes.filter(isEnum)
  const [openProp, setOpenProp] = useState<string | null>(null)
  const createEnumForProperty = useStore((s) => s.createEnumForProperty)
  const select = useStore((s) => s.select)
  const setProp = (pid: string, patch: Partial<DataProperty>) =>
    update(id, { dataProperties: data.dataProperties.map((p) => (p.id === pid ? { ...p, ...patch } : p)) })

  return (
    <>
      <h2>
        <span className="badge">C</span> Class
        <FocusButton id={id} />
      </h2>
      <Field label="Name">
        <NameInput id={id} value={data.label} list="vocab-classes" onChange={(label) => update(id, { label })} />
      </Field>
      <TermIri name={data.label} upperFirst />
      {!outside && (
        <Field label="Definition (skos:definition)">
          <textarea rows={2} value={data.description} onChange={(e) => update(id, { description: e.target.value })} />
        </Field>
      )}

      <h3>Data properties</h3>
      <div className="dp-table">
        {data.dataProperties.length > 0 && (
          <div className="dp-row dp-head">
            <span />
            <span>Name</span>
            <span>Type</span>
            <span title="Required (min 1)">Req</span>
            <span title="Allows multiple values">Many</span>
            <span />
          </div>
        )}
        {data.dataProperties.map((p) => (
          <DataPropertyRow
            key={p.id}
            p={p}
            enums={enums}
            open={openProp === p.id}
            onToggle={() => setOpenProp(openProp === p.id ? null : p.id)}
            onChange={(patch) => setProp(p.id, patch)}
            onRemove={() => update(id, { dataProperties: data.dataProperties.filter((x) => x.id !== p.id) })}
            onNewEnum={() => {
              createEnumForProperty(id, p.id)
              setOpenProp(p.id)
            }}
            onEditEnum={select}
            superOptions={superCandidates('data', p.name, nodes, edges).map((x) => x.name)}
            equivOptions={dataPropertyNames(nodes).map((x) => x.name).filter((x) => propKey(x) !== propKey(p.name))}
          />
        ))}
      </div>
      <button
        className="secondary"
        onClick={() =>
          update(id, {
            dataProperties: [
              ...data.dataProperties,
              { id: uid('dp'), name: '', range: 'string', required: false, multiple: false },
            ],
          })
        }
      >
        + Add data property
      </button>

      <ClassHierarchy node={node} nodes={nodes} edges={edges} />
      <ClassRestrictions node={node} nodes={nodes} edges={edges} superLabels={superclassesOf(node.id, nodes, edges).map((c) => c.data.label)} />
      {!outside && <ClassAxioms node={node} nodes={nodes} edges={edges} />}
      <ClassIndividuals node={node} nodes={nodes} edges={edges} />
      <ClassInferences id={node.id} />
      <ObjectProperties node={node} nodes={nodes} edges={edges} />

      <h3>All links</h3>
      <LinkList id={id} nodes={nodes} edges={edges} />
      {!outside && (
        <AnnotationsEditor
          annotations={data.annotations}
          onChange={(annotations) => update(id, { annotations })}
          elementType="class"
        />
      )}
      <DeleteButton id={id} what="class" />
    </>
  )
}

const NEW_ENUM = '__new_enum__'

function DataPropertyRow(props: {
  p: DataProperty
  enums: EnumNodeT[]
  open: boolean
  onToggle: () => void
  onChange: (patch: Partial<DataProperty>) => void
  onRemove: () => void
  onNewEnum: () => void
  onEditEnum: (id: string) => void
  /** data properties this one may specialise */
  superOptions: string[]
  /** data properties this one may be equivalent to */
  equivOptions: string[]
}) {
  const outside = useStore((s) => isOutside(s.meta, props.p.name))
  const { p, enums, open, onToggle, onChange, onRemove, onNewEnum, onEditEnum, superOptions, equivOptions } = props
  const currentEnum = isEnumRange(p.range) ? enums.find((en) => `enum:${en.id}` === p.range) : undefined
  const flags = [p.key && 'key', p.superProperty && `⊑ ${p.superProperty}`, p.facets && facetText(p.facets), p.disjointWith?.length && `disjoint with ${p.disjointWith.join(', ')}`]
    .filter(Boolean)
    .join(', ')
  return (
    <div className={`dp-item ${open ? 'open' : ''}`}>
      <div className="dp-row">
        <button className="icon expand" title="More: key, limits on values, definition, annotations" onClick={onToggle}>
          {open ? '▾' : '▸'}
        </button>
        <input value={p.name} placeholder="name" list="vocab-data-props" onChange={(e) => onChange({ name: e.target.value })} />
        <SearchSelect
          value={p.range}
          title={isEnumRange(p.range) ? `Enumeration: ${currentEnum?.data.label ?? '?'}` : p.range}
          placeholder="(deleted)"
          searchPlaceholder="Search types…"
          onChange={(v) => {
            if (v === NEW_ENUM) onNewEnum()
            else onChange({ range: v as Range })
          }}
          options={[
            ...XSD_TYPES.map((t) => ({ value: t, label: t, group: 'Types' })),
            ...enums.map((en) => ({ value: `enum:${en.id}`, label: en.data.label, group: 'Enumerations', hint: `${en.data.values.length} values` })),
            { value: NEW_ENUM, label: '+ New enumeration…', group: 'Enumerations' },
          ]}
        />
        <input type="checkbox" checked={p.required} onChange={(e) => onChange({ required: e.target.checked })} />
        <input type="checkbox" checked={p.multiple} onChange={(e) => onChange({ multiple: e.target.checked })} />
        <button className="icon" title="Remove" onClick={onRemove}>
          ×
        </button>
      </div>
      {!open && flags && <div className="dp-flags">{flags}</div>}
      {open && (
        <div className="dp-details">
          <div className="dp-checks">
            <label className="check">
              <input type="checkbox" checked={!!p.key} onChange={(e) => onChange({ key: e.target.checked })} />
              Key (identifies an instance, owl:hasKey)
            </label>
          </div>
          <FacetsEditor range={p.range} facets={p.facets} onChange={(facets) => onChange({ facets })} />
          {outside ? (
            <TermIri name={p.name} upperFirst={false} />
          ) : (
            <>
              <SubPropertyField value={p.superProperty} options={superOptions} onChange={(superProperty) => onChange({ superProperty })} />
              <EquivalentPropertyField value={p.equivalentProperty} options={equivOptions} onChange={(equivalentProperty) => onChange({ equivalentProperty })} />
              <DisjointPropertiesField kind="data" value={p.disjointWith} options={equivOptions} onChange={(disjointWith) => onChange({ disjointWith })} />
              <Field label="Definition (skos:definition)">
                <input value={p.description ?? ''} onChange={(e) => onChange({ description: e.target.value })} />
              </Field>
              <AnnotationsEditor
                annotations={p.annotations}
                onChange={(annotations) => onChange({ annotations })}
                elementType="dataProperty"
                title={`Annotations on ${p.name || "this property"}`}
              />
            </>
          )}
          <DataPropertyComments propertyId={p.id} />
          {currentEnum && (
            <div className="enum-summary">
              <span className="muted">Allowed values: </span>
              {currentEnum.data.values.filter((v) => v.trim()).join(', ') || '(none yet)'}
              <button className="link" onClick={() => onEditEnum(currentEnum.id)}>
                Edit {currentEnum.data.label}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function EnumInspector({ node, nodes }: { node: EnumNodeT; nodes: AppNode[] }) {
  const update = useStore((s) => s.updateEnum)
  const select = useStore((s) => s.select)
  const { id, data } = node
  const usedBy = nodes.flatMap((n) =>
    n.type === 'class' ? n.data.dataProperties.filter((p) => p.range === `enum:${id}`).map((p) => ({ cls: n, p })) : [],
  )
  return (
    <>
      <h2>
        <span className="badge badge-enum">E</span> Enumeration
      </h2>
      <Field label="Name">
        <NameInput id={id} value={data.label} onChange={(label) => update(id, { label })} />
      </Field>
      <Field label="Definition (skos:definition)">
        <textarea rows={2} value={data.description} onChange={(e) => update(id, { description: e.target.value })} />
      </Field>
      <Field label="Allowed values (one per line)">
        <textarea
          rows={Math.max(4, data.values.length + 1)}
          value={data.values.join('\n')}
          onChange={(e) => update(id, { values: e.target.value.split('\n') })}
        />
      </Field>
      <h3>Used by</h3>
      {usedBy.length === 0 ? (
        <p className="muted">Not used yet. Pick it as a data property's type.</p>
      ) : (
        <ul className="link-list">
          {usedBy.map(({ cls, p }) => (
            <li key={p.id}>
              <button className="link" onClick={() => select(cls.id)}>
                {cls.data.label}.{p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      <AnnotationsEditor
        annotations={data.annotations}
        onChange={(annotations) => update(id, { annotations })}
        elementType="enum"
      />
      <DeleteButton id={id} what="enumeration" />
    </>
  )
}

const classLabel = (nodes: AppNode[], id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'

/** Superclass / subclass editing without having to drag on the canvas. */
function ClassHierarchy({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const addLink = useStore((s) => s.addLink)
  const addSubclass = useStore((s) => s.addSubclass)
  const removeElement = useStore((s) => s.removeElement)
  const select = useStore((s) => s.select)
  const isA = edges.filter((e) => e.data?.kind === 'subClassOf')
  const supers = isA.filter((e) => e.source === node.id)
  const subs = isA.filter((e) => e.target === node.id)
  const candidates = nodes.filter(
    (n) => n.type === 'class' && n.id !== node.id && !supers.some((e) => e.target === n.id),
  )

  return (
    <>
      <h3>Superclasses (is a…)</h3>
      {supers.length === 0 && <p className="muted">None. This is a top-level class.</p>}
      <div className="chips">
        {supers.map((e) => (
          <span className="chip" key={e.id}>
            <button className="link" onClick={() => select(e.target)}>
              {classLabel(nodes, e.target)}
            </button>
            <button className="icon" title="Remove superclass" onClick={() => removeElement(e.id)}>
              ×
            </button>
          </span>
        ))}
      </div>
      {candidates.length > 0 && (
        <SearchSelect
          triggerClassName="add-trigger"
          trigger="+ Add superclass…"
          searchPlaceholder="Search classes…"
          onChange={(v) => addLink({ source: node.id, target: v, sourceHandle: 't', targetHandle: 'b' }, 'subClassOf', false)}
          options={candidates.map((c) => ({ value: c.id, label: c.data.label }))}
        />
      )}

      <h3>Subclasses</h3>
      {subs.length === 0 ? (
        <p className="muted">None yet.</p>
      ) : (
        <div className="chips">
          {subs.map((e) => (
            <span className="chip" key={e.id}>
              <button className="link" onClick={() => select(e.source)}>
                {classLabel(nodes, e.source)}
              </button>
            </span>
          ))}
        </div>
      )}
      {subs.length > 0 && <SubclassRules node={node} subLabels={subs.map((e) => classLabel(nodes, e.source))} />}
      <button className="secondary" onClick={() => addSubclass(node.id)}>
        + New subclass of {node.data.label || 'this class'}
      </button>
      <DisjointWith node={node} nodes={nodes} edges={edges} />
    </>
  )
}

/** {disjoint} / {complete} on a class's direct subclasses. */
function SubclassRules({ node, subLabels }: { node: ClassNodeT; subLabels: string[] }) {
  const update = useStore((s) => s.updateClass)
  const name = node.data.label || 'this class'
  const list = subLabels.length > 1 ? `${subLabels.slice(0, -1).join(', ')} or ${subLabels.at(-1)}` : subLabels[0]
  const both = subLabels.length >= 2 ? `${subLabels[0]} and ${subLabels[1]}` : null
  return (
    <div className="sub-rules">
      <label className="char-row">
        <input
          type="checkbox"
          checked={!!node.data.disjointSubclasses}
          onChange={(e) => update(node.id, { disjointSubclasses: e.target.checked })}
        />
        <span>
          <b>Disjoint</b>
          <span className="muted"> — {both ? `nothing is both ${both}${subLabels.length > 2 ? ' (or any other two)' : ''}` : 'applies once there are two or more subclasses'}.</span>
        </span>
      </label>
      <label className="char-row">
        <input
          type="checkbox"
          checked={!!node.data.completeSubclasses}
          onChange={(e) => update(node.id, { completeSubclasses: e.target.checked })}
        />
        <span>
          <b>Complete</b>
          <span className="muted"> — every {name} is a {list}{subLabels.length > 1 ? ' (or several)' : ''}.</span>
        </span>
      </label>
    </div>
  )
}

/** Classes that can never share a member with this one. */
function DisjointWith({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const setDisjoint = useStore((s) => s.setDisjoint)
  const select = useStore((s) => s.select)
  const mine = node.data.disjointWith ?? []
  const anc = selfAndAncestors(node.id, edges)
  // a class above or below this one can't sensibly be disjoint with it
  const related = (id: string) => anc.has(id) || selfAndAncestors(id, edges).has(node.id)
  const candidates = nodes.filter((n) => n.type === 'class' && !mine.includes(n.id) && !related(n.id))
  return (
    <>
      <h3>Disjoint with</h3>
      {mine.length === 0 && <p className="muted">Not declared. Add a class that can never also be a {node.data.label || 'member of this class'}.</p>}
      <div className="chips">
        {mine.map((id) => (
          <span className="chip disjoint-chip" key={id}>
            <button className="link" onClick={() => select(id)}>
              {classLabel(nodes, id)}
            </button>
            <button className="icon" title="Remove" onClick={() => setDisjoint(node.id, id, false)}>
              ×
            </button>
          </span>
        ))}
      </div>
      {candidates.length > 0 && (
        <SearchSelect
          triggerClassName="add-trigger"
          trigger="+ Add disjoint class…"
          searchPlaceholder="Search classes…"
          onChange={(v) => setDisjoint(node.id, v, true)}
          options={candidates.map((c) => ({ value: c.id, label: c.data.label }))}
        />
      )}
    </>
  )
}

/** Outgoing object properties, plus a picker to add one to another class. */
function ObjectProperties({ node, nodes, edges }: { node: ClassNodeT; nodes: AppNode[]; edges: AppEdge[] }) {
  const addLink = useStore((s) => s.addLink)
  const select = useStore((s) => s.select)
  const out = edges.filter((e) => e.data?.kind === 'objectProperty' && e.source === node.id)
  const targets = nodes.filter((n) => n.type === 'class')

  return (
    <>
      <h3>Object properties</h3>
      {out.length === 0 && <p className="muted">None yet.</p>}
      <ul className="link-list">
        {out.map((e) => (
          <li key={e.id}>
            <button className="link" onClick={() => select(e.id)}>
              <b>{e.data?.label || '(unnamed)'}</b> → {classLabel(nodes, e.target)}{' '}
              <span className="muted">{e.data?.cardinality}</span>
            </button>
          </li>
        ))}
      </ul>
      {targets.length > 0 && (
        <SearchSelect
          triggerClassName="add-trigger"
          trigger="+ Add object property to…"
          searchPlaceholder="Search classes…"
          // selects the new link so its name and cardinality can be edited right away
          onChange={(v) => addLink({ source: node.id, target: v, sourceHandle: null, targetHandle: null }, 'objectProperty')}
          options={targets.map((c) => ({ value: c.id, label: c.id === node.id ? `${c.data.label} (itself)` : c.data.label }))}
        />
      )}
    </>
  )
}

/** "Sub-property of": pick a more general property of the same kind (rdfs:subPropertyOf). */
function SubPropertyField({ value, options, onChange }: { value?: string; options: string[]; onChange: (v: string | undefined) => void }) {
  const missing = value && !options.includes(value)
  return (
    <Field label="Sub-property of (rdfs:subPropertyOf)">
      <SearchSelect
        value={value ?? ''}
        searchPlaceholder="Search properties…"
        onChange={(v) => onChange(v || undefined)}
        options={[
          { value: '', label: '(none)', description: 'Not a specialisation of another property' },
          ...(missing ? [{ value: value!, label: `${value} (not found)`, disabled: true }] : []),
          ...options.map((o) => ({ value: o, label: o })),
        ]}
      />
    </Field>
  )
}

function EdgeInspector({ edge, nodes, edges }: { edge: AppEdge; nodes: AppNode[]; edges: AppEdge[] }) {
  const update = useStore((s) => s.updateEdge)
  const updateProperty = useUpdateProperty()
  const meta = useStore((s) => s.meta)
  const defaultLine = useStore((s) => s.defaultLineStyle)
  const src = nodes.find((n) => n.id === edge.source)
  const tgt = nodes.find((n) => n.id === edge.target)
  const data = edge.data
  if (!data || !src || !tgt) return null
  if (data.kind === 'instanceOf' || data.kind === 'assertion') return <IndividualLinkInspector edge={edge} nodes={nodes} edges={edges} />
  const outside = data.kind === 'objectProperty' && isOutside(meta, data.label)
  const title = data.kind === 'objectProperty' ? 'Object property' : 'Subclass'

  return (
    <>
      <h2>{title}</h2>
      <p className="sentence">
        <b>{src.data.label}</b> {data.kind === 'subClassOf' ? 'is a' : <i>{data.label || '…'}</i>} <b>{tgt.data.label}</b>
      </p>
      <Field label="Link type">
          <SearchSelect
            value={data.kind}
            onChange={(v) => update(edge.id, { kind: v as 'objectProperty' | 'subClassOf' })}
            options={[
              { value: 'objectProperty', label: 'Object property' },
              {
                value: 'subClassOf',
                label: 'Subclass (is-a)',
                disabled: src.id === tgt.id,
                description: src.id === tgt.id ? 'Not for a link from a class to itself' : undefined,
              },
            ]}
          />
        </Field>
      {src.id !== tgt.id && (
        <Field label="Line">
          <SearchSelect
            value={data.lineStyle ?? 'default'}
            onChange={(v) => update(edge.id, { lineStyle: v === 'default' ? undefined : (v as LineStyle) })}
            options={[
              { value: 'default', label: `Default (${LINE_STYLE_LABEL[defaultLine].toLowerCase()})`, description: 'Follows "Link lines" in the left panel' },
              ...LINE_STYLES.map((l) => ({ value: l, label: LINE_STYLE_LABEL[l] })),
            ]}
          />
        </Field>
      )}
      <p className="hint">
        Drag the label to move it. Drag a curved line to stretch it, or a right-angled line to move its middle.
        {(data.bend || data.labelOffset) && (
          <>
            {' '}
            <button className="link" onClick={() => update(edge.id, { bend: undefined, labelOffset: undefined })}>
              Reset shape and label
            </button>
          </>
        )}
      </p>
      {data.kind !== 'subClassOf' && (
        <>
          <Field label="Name">
            <NameInput id={edge.id} value={data.label} list="vocab-object-props" onChange={(label) => update(edge.id, { label })} />
          </Field>
          {data.kind === 'objectProperty' && (
            <>
              <TermIri name={data.label} upperFirst={false} />
              <Field label={`How many ${tgt.data.label} per ${src.data.label}`}>
                <SearchSelect
                  value={data.cardinality}
                  onChange={(v) => update(edge.id, { cardinality: v as Cardinality })}
                  options={CARDINALITIES.map((c) => ({ value: c, label: c, description: CARD_HELP[c] }))}
                />
              </Field>
              <Field label="Inverse name (optional)">
                <input value={data.inverse} placeholder="e.g. placedBy" onChange={(e) => update(edge.id, { inverse: e.target.value })} />
              </Field>
              {!outside && <SubPropertyField
                value={data.superProperty}
                options={superCandidates('object', data.label, nodes, edges).map((x) => x.name)}
                onChange={(superProperty) => update(edge.id, { superProperty })}
              />}
              {!outside && (
                <>
                  <EquivalentPropertyField
                    value={data.equivalentProperty}
                    options={objectProperties(edges).map((x) => x.name).filter((x) => propKey(x) !== propKey(data.label))}
                    onChange={(equivalentProperty) => updateProperty(data.label, { equivalentProperty })}
                  />
                  <DisjointPropertiesField
                    kind="object"
                    value={data.disjointWith}
                    options={objectProperties(edges).map((x) => x.name).filter((x) => propKey(x) !== propKey(data.label))}
                    onChange={(disjointWith) => updateProperty(data.label, { disjointWith })}
                  />
                  <DeclaredDomainRange edge={edge} nodes={nodes} edges={edges} />
                  <Characteristics edge={edge} srcLabel={src.data.label} tgtLabel={tgt.data.label} />
                  <PropertyChains edge={edge} edges={edges} />
                </>
              )}
            </>
          )}
          {!outside && (
            <Field label="Definition (skos:definition)">
              <textarea rows={2} value={data.description} onChange={(e) => update(edge.id, { description: e.target.value })} />
            </Field>
          )}
        </>
      )}
      {!outside && (
        <AnnotationsEditor
          annotations={data.annotations}
          onChange={(annotations) => update(edge.id, { annotations })}
          elementType={data.kind}
        />
      )}
      <DeleteButton id={edge.id} what="link" />
    </>
  )
}

/** OWL property characteristics with plain-language explanations and conflict messages. */
function Characteristics({ edge, srcLabel, tgtLabel }: { edge: AppEdge; srcLabel: string; tgtLabel: string }) {
  const update = useStore((s) => s.updateEdge)
  const data = edge.data!
  const chars = data.characteristics ?? []
  const self = edge.source === edge.target
  const verb = data.label || 'relates to'
  const problems = characteristicProblems(chars, { selfLink: self, cardinality: data.cardinality, inverse: data.inverse, label: data.label })
  const toggle = (c: Characteristic, on: boolean) => {
    const next = on ? [...chars, c] : chars.filter((x) => x !== c)
    // keep a stable order
    update(edge.id, { characteristics: CHARACTERISTICS.filter((x) => next.includes(x)) })
  }
  // the ones that only make sense between members of the same class go last, behind a hint when not a self-link
  const general: Characteristic[] = ['functional', 'inverseFunctional']
  const sameClass: Characteristic[] = ['transitive', 'symmetric', 'asymmetric', 'reflexive', 'irreflexive']
  const row = (c: Characteristic) => (
    <label key={c} className="char-row" title={CHARACTERISTIC_INFO[c].owl}>
      <input type="checkbox" checked={chars.includes(c)} onChange={(e) => toggle(c, e.target.checked)} />
      <span>
        <b>{CHARACTERISTIC_INFO[c].label}</b>
        <span className="muted"> — {CHARACTERISTIC_INFO[c].explain(srcLabel, verb, tgtLabel)}</span>
      </span>
    </label>
  )
  return (
    <div className="chars">
      <h3>Characteristics</h3>
      {general.map(row)}
      <div className="chars-sub muted">
        {self ? `Between ${srcLabel}s:` : `Usually for a link from a class to itself (${srcLabel} → ${srcLabel}):`}
      </div>
      {sameClass.map(row)}
      {problems.map((p, i) => (
        <div key={i} className={`field-msg ${p.level}`}>
          {p.message}
        </div>
      ))}
    </div>
  )
}

function ModelInspector({ nodes, edges }: { nodes: AppNode[]; edges: AppEdge[] }) {
  const meta = useStore((s) => s.meta)
  const setVocabularyDialog = useStore((s) => s.setVocabularyDialog)
  const setMeta = useStore((s) => s.setMeta)
  const select = useStore((s) => s.select)
  const issues = useMemo(() => validate(nodes, edges, meta), [nodes, edges, meta])
  const count = (f: (x: AppNode | AppEdge) => boolean, xs: (AppNode | AppEdge)[]) => xs.filter(f).length
  const dataProps = nodes.reduce((a, n) => a + (n.type === 'class' ? n.data.dataProperties.length : 0), 0)

  return (
    <>
      <ReasonerSection />
      <DataCheckSection />
      <h2>Model</h2>
      <Field label="Name">
        <input value={meta.name} onChange={(e) => setMeta({ name: e.target.value })} />
      </Field>
      <Field label="Base IRI">
        <input value={meta.baseIri} onChange={(e) => setMeta({ baseIri: e.target.value })} />
      </Field>
      <Field label="Prefix">
        <input value={meta.prefix} onChange={(e) => setMeta({ prefix: e.target.value })} />
      </Field>
      <Field label="Version (owl:versionInfo)">
        <input value={meta.version ?? ''} placeholder="0.1.0" onChange={(e) => setMeta({ version: e.target.value })} />
      </Field>
      <Field label="Outside vocabularies">
        <div className="row-gap">
          <span className="muted">
            {meta.vocabularies?.length ? meta.vocabularies.map((v) => `${v.prefix}:`).join(' ') : 'none'}
          </span>
          <button className="link" onClick={() => setVocabularyDialog(true)}>
            Vocabularies…
          </button>
        </div>
      </Field>

      <AnnotationsEditor
        annotations={meta.annotations}
        onChange={(annotations) => setMeta({ annotations })}
        elementType="ontology"
        title="Model annotations"
      />
      <AnnotationSettings />

      <h3>Summary</h3>
      <dl className="stats">
        <dt>Classes</dt>
        <dd>{count((n) => (n as AppNode).type === 'class', nodes)}</dd>
        <dt>Enumerations</dt>
        <dd>{count((n) => (n as AppNode).type === 'enum', nodes)}</dd>
        <dt>Data properties</dt>
        <dd>{dataProps}</dd>
        <dt>Object properties</dt>
        <dd>{count((e) => (e as AppEdge).data?.kind === 'objectProperty', edges)}</dd>
        <dt>Subclass links</dt>
        <dd>{count((e) => (e as AppEdge).data?.kind === 'subClassOf', edges)}</dd>
        <dt>Individuals</dt>
        <dd>{count((n) => (n as AppNode).type === 'individual', nodes)}</dd>
        <dt>Facts about individuals</dt>
        <dd>{count((e) => (e as AppEdge).data?.kind === 'assertion', edges) + nodes.reduce((a, n) => a + (n.type === 'individual' ? n.data.values.length : 0), 0)}</dd>
      </dl>
      <label className="check" title="owl:AllDifferent. Without it OWL assumes two names may denote the same thing.">
        <input type="checkbox" checked={!!meta.distinctIndividuals} onChange={(e) => setMeta({ distinctIndividuals: e.target.checked || undefined })} />
        Every individual is a different thing (owl:AllDifferent)
      </label>

      <h3>Checks</h3>
      {issues.length === 0 ? (
        <p className="ok">No problems found.</p>
      ) : (
        <ul className="issues">
          {issues.map((i, k) => (
            <li key={k} className={i.level}>
              <button className="link" onClick={() => i.targetId && select(i.targetId)}>
                {i.message}
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">Select a class, enumeration or link to edit it.</p>
    </>
  )
}
