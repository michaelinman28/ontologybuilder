import { useEffect } from 'react'
import { useReactFlow, type XYPosition } from '@xyflow/react'
import { useStore, type Side } from '../store'
import { uid } from '../lib/names'
import { ENUM_COLOR, INDIVIDUAL_COLOR, type DataProperty } from '../types'

export type MenuTarget =
  | { kind: 'pane'; flowPos: XYPosition }
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  /** a click on one of a class's dots: quick-add things on that side */
  | { kind: 'handle'; id: string; side: Side }

export type MenuState = { x: number; y: number; target: MenuTarget }

/** Right-click menu for the canvas, a node, or a link. x/y are relative to the canvas element. */
export function ContextMenu({ menu, onClose }: { menu: MenuState; onClose: () => void }) {
  const s = useStore()
  const { fitView } = useReactFlow()

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])

  const item = (label: string, action: () => void, opts: { color?: string; danger?: boolean } = {}) => (
    <button
      key={label}
      className={`cm-item ${opts.danger ? 'cm-danger' : ''}`}
      onClick={() => {
        action()
        onClose()
      }}
    >
      {opts.color && <span className="cm-dot" style={{ background: opts.color }} />}
      {label}
    </button>
  )

  let content: React.ReactNode = null
  const t = menu.target

  /** add an empty data property to a class (optionally typed by a new enumeration) and open the class */
  const addDataProperty = (classId: string, withEnum = false) => {
    const cls = s.nodes.find((n) => n.id === classId)
    if (cls?.type !== 'class') return
    const prop: DataProperty = { id: uid('dp'), name: withEnum && !cls.data.dataProperties.some((p) => p.name === 'status') ? 'status' : '', range: 'string', required: false, multiple: false }
    s.updateClass(classId, { dataProperties: [...cls.data.dataProperties, prop] })
    if (withEnum) s.createEnumForProperty(classId, prop.id)
    s.select(classId)
  }
  /** let the panel select the new element's whole name, so typing replaces it */
  const focusName = (id?: string) => {
    const target = id ?? useStore.getState().nodes.find((n) => n.selected)?.id
    if (target) useStore.setState({ selectNameOf: target })
  }

  if (t.kind === 'pane') {
    content = (
      <>
        <div className="cm-title">Add</div>
        {item('Class', () => s.addClass(t.flowPos), { color: '#6366f1' })}
        {item('Enumeration', () => s.addEnum(t.flowPos), { color: ENUM_COLOR })}
        {item('Individual', () => focusName(s.addIndividual(t.flowPos)), { color: INDIVIDUAL_COLOR })}
        <div className="cm-sep" />
        {item('Auto-organize (fewer overlaps and crossings)', () => {
          void s.autoOrganize().then(() => requestAnimationFrame(() => fitView({ padding: 0.15, duration: 400 })))
        })}
        {item('Attach all links to nearest sides', () => s.tidyEdgeSides())}
      </>
    )
  } else if (t.kind === 'handle') {
    const node = s.nodes.find((n) => n.id === t.id)
    if (node?.type === 'individual') {
      const classes = s.nodes.filter((n) => n.type === 'class')
      const inds = s.nodes.filter((n) => n.type === 'individual' && n.id !== node.id)
      content = (
        <>
          <div className="cm-title">From {node.data.label || 'Unnamed'}</div>
          {classes.length > 0 && (
            <>
              <div className="cm-title">Instance of</div>
              <div className="cm-scroll">
                {classes.map((c) => item(c.data.label || 'Unnamed', () => s.addLink({ source: node.id, target: c.id, sourceHandle: t.side, targetHandle: null }, 'objectProperty')))}
              </div>
            </>
          )}
          {inds.length > 0 && (
            <>
              <div className="cm-title">Related to</div>
              <div className="cm-scroll">
                {inds.map((o) =>
                  item(o.data.label || 'Unnamed', () => s.addLink({ source: node.id, target: o.id, sourceHandle: t.side, targetHandle: null }, 'objectProperty'), {
                    color: INDIVIDUAL_COLOR,
                  }),
                )}
              </div>
            </>
          )}
        </>
      )
    }
    if (!node || node.type !== 'class') return content ? <Shell menu={menu} onClose={onClose}>{content}</Shell> : null
    const others = s.nodes.filter((n) => n.type === 'class' && n.id !== node.id)
    const sideWord = {
      t: 'above', r: 'to the right', b: 'below', l: 'to the left',
      tr: 'above right', br: 'below right', bl: 'below left', tl: 'above left',
    }[t.side]
    content = (
      <>
        <div className="cm-title">From {node.data.label || 'Unnamed'}</div>
        {item(`New class ${sideWord}, linked by an object property`, () => focusName(s.addRelatedClass(node.id, t.side)), { color: '#6366f1' })}
        {item('New subclass', () => {
          s.addSubclass(node.id)
          focusName()
        })}
        {item('New superclass', () => {
          focusName(s.addSuperclass(node.id, (t.side.replace('b', 't') as Side)))
        })}
        {item(`New individual ${sideWord} (an instance)`, () => focusName(s.addIndividual(null, node.id, t.side)), { color: INDIVIDUAL_COLOR })}
        {item('Object property to itself', () => s.addLink({ source: node.id, target: node.id, sourceHandle: t.side, targetHandle: t.side === 't' ? 'r' : 't' }, 'objectProperty'))}
        <div className="cm-sep" />
        {item('Add data property', () => addDataProperty(node.id))}
        {item('Add data property with a value list', () => addDataProperty(node.id, true), { color: ENUM_COLOR })}
        {others.length > 0 && (
          <>
            <div className="cm-title">Object property to an existing class</div>
            <div className="cm-scroll">
              {others.map((o) =>
                item(o.data.label || 'Unnamed', () =>
                  s.addLink({ source: node.id, target: o.id, sourceHandle: t.side, targetHandle: null }, 'objectProperty'),
                ),
              )}
            </div>
          </>
        )}
      </>
    )
  } else if (t.kind === 'node') {
    const node = s.nodes.find((n) => n.id === t.id)
    if (!node) return null
    content = (
      <>
        <div className="cm-title">{node.data.label || 'Unnamed'}</div>
        {node.type === 'class' && (
          <>
            {item('New subclass', () => s.addSubclass(node.id))}
            {item('Add data property', () => addDataProperty(node.id))}
            {item('New individual (an instance)', () => focusName(s.addIndividual(null, node.id)), { color: INDIVIDUAL_COLOR })}
          </>
        )}
        {item('Edit', () => s.select(node.id))}
        {item(s.focus?.id === node.id ? 'Show everything (leave focus)' : `Focus on this ${node.type === 'class' ? 'class' : node.type === 'enum' ? 'enumeration' : 'individual'}`, () => {
          if (s.focus?.id === node.id) s.setFocus(null)
          else {
            s.setFocus({ id: node.id, depth: s.focus?.depth ?? 1 })
            s.select(node.id)
          }
        })}
        <div className="cm-sep" />
        {item(`Delete ${node.type === 'class' ? 'class' : node.type === 'enum' ? 'enumeration' : node.type === 'individual' ? 'individual' : 'element'}`, () => s.removeElement(node.id), { danger: true })}
      </>
    )
  } else {
    const edge = s.edges.find((e) => e.id === t.id)
    if (!edge?.data) return null
    const k = edge.data.kind
    content = (
      <>
        <div className="cm-title">{k === 'subClassOf' ? 'Subclass link' : k === 'instanceOf' ? 'Instance of' : edge.data.label || 'Link'}</div>
        {item('Edit', () => s.select(edge.id))}
        {edge.source !== edge.target && item('Attach to nearest sides', () => s.tidyEdgeSides([edge.id]))}
        {(edge.data.bend || edge.data.labelOffset) &&
          item('Reset line shape and label', () => s.updateEdge(edge.id, { bend: undefined, labelOffset: undefined }))}
        {k === 'objectProperty' && edge.source !== edge.target && item('Change to subclass link', () => s.updateEdge(edge.id, { kind: 'subClassOf' }))}
        {k === 'subClassOf' &&
          item('Change to object property', () => s.updateEdge(edge.id, { kind: 'objectProperty', label: edge.data?.label || 'relatedTo' }))}
        <div className="cm-sep" />
        {item('Delete link', () => s.removeElement(edge.id), { danger: true })}
      </>
    )
  }

  return (
    <Shell menu={menu} onClose={onClose}>
      {content}
    </Shell>
  )
}

function Shell({ menu, onClose, children }: { menu: MenuState; onClose: () => void; children: React.ReactNode }) {
  return (
    <>
      <div className="cm-backdrop" onMouseDown={onClose} onContextMenu={(e) => (e.preventDefault(), onClose())} />
      <div className="context-menu" style={{ left: menu.x, top: menu.y }}>
        {children}
      </div>
    </>
  )
}
