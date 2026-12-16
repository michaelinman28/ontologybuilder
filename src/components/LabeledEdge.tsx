import type { PointerEvent as ReactPointerEvent } from 'react'
import { InferredEdge } from './InferredEdge'
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, Position, type EdgeProps, getStraightPath, useInternalNode, useReactFlow } from '@xyflow/react'
import type { AppEdge } from '../types'
import { useStore } from '../store'
import { displayLabel } from '../lib/annotations'
import { CHARACTERISTIC_INFO } from '../lib/characteristics'
import { isOutside } from '../lib/terms'
import { CommentBadge } from './Comments'
import type { DataPropEdgeT } from '../lib/propertyGraph'

const OUT: Record<Position, [number, number]> = {
  [Position.Top]: [0, -1],
  [Position.Bottom]: [0, 1],
  [Position.Left]: [-1, 0],
  [Position.Right]: [1, 0],
}

type Vec = [number, number]
/** Clear space between a link's end (its arrow tip) and the edge of the dot it is attached to. */
const END_GAP = 3

/** Where a link should end at a handle, and the handle's outward direction (node centre → dot centre, so a
 *  diagonal dot points diagonally). Works from the dot's real centre, so the gap is the same on all eight dots;
 *  falls back to React Flow's point when the node isn't measured yet. */
function endAt(node: ReturnType<typeof useInternalNode>, handleId: string | null | undefined, x: number, y: number, pos: Position): { x: number; y: number; dir: Vec } {
  const hb = node?.internals.handleBounds
  const h = [...(hb?.source ?? []), ...(hb?.target ?? [])].find((b) => b.id === handleId)
  if (node && h && node.measured.width && node.measured.height) {
    const abs = node.internals.positionAbsolute
    const hx = abs.x + h.x + h.width / 2
    const hy = abs.y + h.y + h.height / 2
    const dx = hx - (abs.x + node.measured.width / 2)
    const dy = hy - (abs.y + node.measured.height / 2)
    const len = Math.hypot(dx, dy)
    if (len > 1) {
      const dir: Vec = [dx / len, dy / len]
      const off = Math.max(h.width, h.height) / 2 + END_GAP
      return { x: hx + dir[0] * off, y: hy + dir[1] * off, dir }
    }
  }
  const dir = OUT[pos]
  return { x: x + dir[0] * END_GAP, y: y + dir[1] * END_GAP, dir }
}

/** Stretch a cubic bezier: moving both control points by bend/0.75 moves the curve's middle point by exactly
 *  `bend` (the middle of a cubic is 0.125·P0 + 0.375·C1 + 0.375·C2 + 0.125·P3). */
function bent(c1: number[], c2: number[], bend: Vec): [number[], number[]] {
  const k = 1 / 0.75
  return [
    [c1[0] + bend[0] * k, c1[1] + bend[1] * k],
    [c2[0] + bend[0] * k, c2[1] + bend[1] * k],
  ]
}

/** Track a pointer drag in flow units (screen pixels / zoom). A press that doesn't move past 3px is a click. */
function trackDrag(e: ReactPointerEvent, zoom: number, onMove: (dx: number, dy: number) => void, onClick?: () => void) {
  if (e.button !== 0) return
  e.stopPropagation()
  const sx = e.clientX
  const sy = e.clientY
  let moved = false
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 3) return
    if (!moved) document.body.classList.add('dragging-link-part')
    moved = true
    onMove((ev.clientX - sx) / zoom, (ev.clientY - sy) / zoom)
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    document.body.classList.remove('dragging-link-part')
    if (!moved) onClick?.()
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/** A loop leaving the node at one handle and coming back at another (link from a class to itself). */
function loopPath(p: EdgeProps<AppEdge>, sd: Vec, td: Vec, bend: Vec): [string, number, number] {
  const [sdx, sdy] = sd
  const [tdx, tdy] = td
  const d = 70
  let c1 = [p.sourceX + sdx * d, p.sourceY + sdy * d]
  let c2 = [p.targetX + tdx * d, p.targetY + tdy * d]
  if (p.sourceHandleId === p.targetHandleId) {
    // same side: spread the control points sideways so the loop has some width
    c1 = [c1[0] + sdy * 40, c1[1] - sdx * 40]
    c2 = [c2[0] - tdy * 40, c2[1] + tdx * 40]
  }
  ;[c1, c2] = bent(c1, c2, bend)
  const path = `M${p.sourceX},${p.sourceY} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p.targetX},${p.targetY}`
  // bezier midpoint
  const lx = 0.125 * p.sourceX + 0.375 * c1[0] + 0.375 * c2[0] + 0.125 * p.targetX
  const ly = 0.125 * p.sourceY + 0.375 * c1[1] + 0.375 * c2[1] + 0.125 * p.targetY
  return [path, lx, ly]
}

/** Curved link: a cubic bezier whose ends leave and arrive along each dot's own direction (diagonals included). */
function curvePath(p: EdgeProps<AppEdge>, sd: Vec, td: Vec, bend: Vec): [string, number, number] {
  const dist = Math.hypot(p.targetX - p.sourceX, p.targetY - p.sourceY)
  const d = Math.max(30, Math.min(140, dist * 0.4))
  const [c1, c2] = bent(
    [p.sourceX + sd[0] * d, p.sourceY + sd[1] * d],
    [p.targetX + td[0] * d, p.targetY + td[1] * d],
    bend,
  )
  const path = `M${p.sourceX},${p.sourceY} C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p.targetX},${p.targetY}`
  const lx = 0.125 * p.sourceX + 0.375 * c1[0] + 0.375 * c2[0] + 0.125 * p.targetX
  const ly = 0.125 * p.sourceY + 0.375 * c1[1] + 0.375 * c2[1] + 0.125 * p.targetY
  return [path, lx, ly]
}

const DATA_PROP_COLOR = '#16a34a'
const STROKE = { objectProperty: '#4f46e5', subClassOf: '#334155', instanceOf: '#c2410c', assertion: '#c2410c' } as const

export function LabeledEdge(props: EdgeProps<AppEdge>) {
  const { id, data, selected } = props
  const kind = data?.kind ?? 'objectProperty'
  const lang = useStore((s) => s.meta.displayLang)
  const outsideLabel = useStore((s) => isOutside(s.meta, data?.label))
  const defaultLine = useStore((s) => s.defaultLineStyle)
  const line = data?.lineStyle ?? defaultLine
  const srcNode = useInternalNode(props.source)
  const tgtNode = useInternalNode(props.target)
  // pull both ends out along each dot's direction so the line (and arrowhead) meets the dot instead of covering it
  const s = endAt(srcNode, props.sourceHandleId, props.sourceX, props.sourceY, props.sourcePosition)
  const t = endAt(tgtNode, props.targetHandleId, props.targetX, props.targetY, props.targetPosition)
  const sd = s.dir
  const td = t.dir
  const p = { ...props, sourceX: s.x, sourceY: s.y, targetX: t.x, targetY: t.y }
  const updateEdge = useStore((st) => st.updateEdge)
  const select = useStore((st) => st.select)
  const { getZoom } = useReactFlow()
  const loop = props.source === props.target
  // stretch (curved, loop) or move the middle segment (right-angled); straight lines stay straight
  const bendable = loop || line !== 'straight'
  const bend: Vec = bendable && data?.bend ? [data.bend.x, data.bend.y] : [0, 0]
  const [path, mx, my] = loop
    ? loopPath(p, sd, td, bend)
    : line === 'straight'
      ? getStraightPath(p)
      : line === 'curved'
        ? curvePath(p, sd, td, bend)
        : getSmoothStepPath({
            ...p,
            borderRadius: 14,
            centerX: (p.sourceX + p.targetX) / 2 + bend[0],
            centerY: (p.sourceY + p.targetY) / 2 + bend[1],
          })
  // the label sits on the line's middle unless it was dragged away from it
  const lo = data?.labelOffset
  const lx = mx + (lo?.x ?? 0)
  const ly = my + (lo?.y ?? 0)
  const dragLabel = (e: ReactPointerEvent) => {
    const start = lo ?? { x: 0, y: 0 }
    trackDrag(
      e,
      getZoom(),
      (dx, dy) => updateEdge(id, { labelOffset: { x: Math.round(start.x + dx), y: Math.round(start.y + dy) } }),
      () => select(id),
    )
  }
  const dragLine = (e: ReactPointerEvent) => {
    const start = data?.bend ?? { x: 0, y: 0 }
    trackDrag(e, getZoom(), (dx, dy) => updateEdge(id, { bend: { x: Math.round(start.x + dx), y: Math.round(start.y + dy) } }), () =>
      select(id),
    )
  }
  const labelTip = 'Drag to move this label'
  const chars = kind === 'objectProperty' ? (data?.characteristics ?? []) : []
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={kind === 'subClassOf' ? 'url(#m-subclass)' : `url(#m-arrow-${kind})`}
        style={{
          stroke: STROKE[kind],
          strokeWidth: selected ? 2.5 : 1.5,
          ...(kind === 'instanceOf' ? { strokeDasharray: '5 4' } : {}),
        }}
      />
      {/* a label moved well away from its line keeps a faint leader back to the line's middle */}
      {lo && Math.hypot(lo.x, lo.y) > 24 && (
        <path d={`M${mx},${my} L${lx},${ly}`} className="label-leader" fill="none" stroke={STROKE[kind]} />
      )}
      {bendable && (
        <path
          d={path}
          className={`edge-grab nopan ${line === 'step' && !loop ? 'step' : 'curve'}`}
          fill="none"
          stroke="transparent"
          strokeWidth={16}
          onPointerDown={dragLine}
        >
          <title>{line === 'step' && !loop ? 'Drag to move this line' : 'Drag to stretch this line'}</title>
        </path>
      )}
      {kind === 'subClassOf' && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label edge-subClassOf ${selected ? 'selected' : ''} nodrag nopan`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onPointerDown={dragLabel}
            title={`Subclass (is-a): every instance of the class at the plain end is also an instance of the class the arrow points to. ${labelTip}.`}
          >
            subclass (is-a)
          </div>
        </EdgeLabelRenderer>
      )}
      {kind === 'instanceOf' && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label edge-instanceOf ${selected ? 'selected' : ''} nodrag nopan`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onPointerDown={dragLabel}
            title={`Instance of (rdf:type): the individual is a member of the class the arrow points to. ${labelTip}.`}
          >
            instance of
          </div>
        </EdgeLabelRenderer>
      )}
      {kind !== 'subClassOf' && kind !== 'instanceOf' && (
        <EdgeLabelRenderer>
          <div
            className={`edge-label edge-${kind} ${selected ? 'selected' : ''} ${outsideLabel ? 'outside' : ''} nodrag nopan`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onPointerDown={dragLabel}
            title={labelTip}
          >
            {displayLabel(data?.label ?? '', data?.annotations, lang) || '(unnamed)'}
            {kind === 'objectProperty' && <span className="card">{data?.cardinality}</span>}
            <CommentBadge id={id} />
            {kind === 'objectProperty' && (data?.chains?.length ?? 0) > 0 && (
              <span className="super-prop" title={`Implied by ${data!.chains!.map((c) => c.join(' then ')).join('; ')}`}>
                ∘
              </span>
            )}
            {kind === 'objectProperty' && data?.equivalentProperty && (
              <span className="super-prop" title={`Equivalent to ${data.equivalentProperty}`}>
                ≡ {data.equivalentProperty}
              </span>
            )}
            {data?.superProperty && (
              <span className="super-prop" title={`Sub-property of ${data.superProperty}: whenever this link holds, ${data.superProperty} holds too`}>
                ⊑ {data.superProperty}
              </span>
            )}
            {chars.map((c) => (
              <span key={c} className="char-badge" title={CHARACTERISTIC_INFO[c].label}>
                {CHARACTERISTIC_INFO[c].short}
              </span>
            ))}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}

/** SVG markers referenced by the edges (UML-style hollow triangle for subClassOf). */
export function EdgeMarkers() {
  return (
    <svg style={{ position: 'absolute', width: 0, height: 0 }}>
      <defs>
        <marker id="m-subclass" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" orient="auto-start-reverse">
          <path d="M1,1 L11,6 L1,11 Z" fill="#fff" stroke={STROKE.subClassOf} strokeWidth="1.2" />
        </marker>
        {(['objectProperty', 'instanceOf', 'assertion'] as const).map((k) => (
          <marker key={k} id={`m-arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 Z" fill={STROKE[k]} />
          </marker>
        ))}
        <marker id="m-inferred-subclass" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" orient="auto-start-reverse">
          <path d="M1,1 L11,6 L1,11 Z" fill="#fff" stroke="#94a3b8" strokeWidth="1.2" />
        </marker>
        <marker id="m-inferred-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill="#94a3b8" />
        </marker>
        <marker id="m-arrow-dataProp" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 Z" fill={DATA_PROP_COLOR} />
        </marker>
      </defs>
    </svg>
  )
}

/** Graph view: a straight line from a class circle to one of its data property rectangles (green),
 *  or a dashed line from an enumeration-typed property to its enumeration (teal). */
export function DataPropEdge(props: EdgeProps<DataPropEdgeT>) {
  const { data } = props
  const src = useInternalNode(props.source)
  const tgt = useInternalNode(props.target)
  const isEnum = data?.variant === 'enum'
  // centre to centre, clipped where the line leaves each shape (circle for a class, box otherwise)
  let ends = { sx: props.sourceX, sy: props.sourceY, tx: props.targetX, ty: props.targetY }
  if (src && tgt) {
    const box = (n: NonNullable<typeof src>) => {
      const w = n.measured.width ?? 0
      const h = n.measured.height ?? 0
      return { cx: n.internals.positionAbsolute.x + w / 2, cy: n.internals.positionAbsolute.y + h / 2, w, h, circle: n.type === 'class' }
    }
    const a = box(src)
    const b = box(tgt)
    const clip = (from: typeof a, toX: number, toY: number) => {
      const dx = toX - from.cx
      const dy = toY - from.cy
      const len = Math.hypot(dx, dy) || 1
      const t = from.circle
        ? Math.min(from.w, from.h) / 2 / len
        : Math.min(dx ? from.w / 2 / Math.abs(dx) : Infinity, dy ? from.h / 2 / Math.abs(dy) : Infinity)
      return { x: from.cx + dx * t, y: from.cy + dy * t }
    }
    const p = clip(a, b.cx, b.cy)
    const q = clip(b, a.cx, a.cy)
    ends = { sx: p.x, sy: p.y, tx: q.x, ty: q.y }
  }
  const [path] = getStraightPath({ sourceX: ends.sx, sourceY: ends.sy, targetX: ends.tx, targetY: ends.ty })
  return (
    <BaseEdge
      id={props.id}
      path={path}
      markerEnd={isEnum ? 'url(#m-arrow-dataProp)' : undefined}
      style={{
        stroke: isEnum ? '#0d9488' : DATA_PROP_COLOR,
        strokeWidth: data?.active ? 2.2 : 1.3,
        strokeDasharray: isEnum ? '5 4' : undefined,
      }}
    />
  )
}

export const edgeTypes = { labeled: LabeledEdge, dataProp: DataPropEdge, inferred: InferredEdge }
