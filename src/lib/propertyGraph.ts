import type { Edge, Node, XYPosition } from '@xyflow/react'
import type { AppNode } from '../types'
import { bestHandles, enumIdOf, isEnumRange } from './model'

/**
 * The "graph" view (VOWL style): classes are circles and every data property is its own rectangle
 * (name and type) joined to its class by a green line; an enumeration-typed property also gets a dashed
 * link to its enumeration. These rectangles and links are derived from the model on every render; they
 * are not part of it. Only where the user dragged a rectangle is remembered.
 */

export type DatatypeNodeData = {
  /** the type shown under the name: xsd type or enumeration name */
  label: string
  name: string
  required: boolean
  multiple: boolean
  isKey: boolean
  isEnum: boolean
  classId: string
  propId: string
  active: boolean
}
export type DatatypeNodeT = Node<DatatypeNodeData, 'datatype'>
export type DataPropEdgeData = { variant: 'property' | 'enum'; classId: string; active: boolean }
export type DataPropEdgeT = Edge<DataPropEdgeData, 'dataProp'>

const PREFIX = 'dp:'
export const isDerivedId = (id: string) => id.startsWith(PREFIX)
export const derivedNodeId = (propId: string) => `${PREFIX}${propId}`

type Size = { width: number; height: number }
const RECT: Size = { width: 130, height: 40 }

/**
 * Default spot for property i of n around a class: a fan below the class for a few properties,
 * a full ring for many. `center`/`radius` describe the class circle.
 */
function ringSpot(center: XYPosition, radius: number, i: number, n: number): XYPosition {
  let angle: number
  let dist: number
  if (n <= 5) {
    const step = 0.62
    angle = Math.PI / 2 + (i - (n - 1) / 2) * step // centred straight below
    dist = radius + 95
  } else {
    angle = Math.PI / 2 + (i * 2 * Math.PI) / n
    dist = radius + 80 + n * 6
  }
  return {
    x: Math.round(center.x + Math.cos(angle) * dist - RECT.width / 2),
    y: Math.round(center.y + Math.sin(angle) * dist - RECT.height / 2),
  }
}

export function propertyGraph(
  nodes: AppNode[],
  positions: Record<string, XYPosition>,
  measured: Record<string, Size>,
): { nodes: DatatypeNodeT[]; edges: DataPropEdgeT[] } {
  const out: { nodes: DatatypeNodeT[]; edges: DataPropEdgeT[] } = { nodes: [], edges: [] }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const c of nodes) {
    if (c.type !== 'class') continue
    const active = !!c.selected
    const w = c.measured?.width ?? 100
    const h = c.measured?.height ?? 100
    const center = { x: c.position.x + w / 2, y: c.position.y + h / 2 }
    const props = c.data.dataProperties
    const radius = Math.max(w, h) / 2
    const enumOf = (p: (typeof props)[number]) => (isEnumRange(p.range) ? byId.get(enumIdOf(p.range)) : undefined)
    // properties typed by an enumeration sit on the side facing it; the rest fan out below the class
    const plain = props.filter((p) => !enumOf(p))
    const defaultSpot = (p: (typeof props)[number], en: AppNode | undefined): XYPosition => {
      if (!en) return ringSpot(center, radius, plain.indexOf(p), plain.length)
      const ex = en.position.x + (en.measured?.width ?? 150) / 2
      const ey = en.position.y + (en.measured?.height ?? 100) / 2
      const angle = Math.atan2(ey - center.y, ex - center.x)
      const dist = Math.min(radius + 95, Math.hypot(ex - center.x, ey - center.y) / 2)
      return {
        x: Math.round(center.x + Math.cos(angle) * dist - RECT.width / 2),
        y: Math.round(center.y + Math.sin(angle) * dist - RECT.height / 2),
      }
    }
    props.forEach((p) => {
      const id = derivedNodeId(p.id)
      const en = enumOf(p)
      const node: DatatypeNodeT = {
        id,
        type: 'datatype',
        position: positions[p.id] ?? defaultSpot(p, en),
        selectable: false,
        deletable: false,
        connectable: false,
        data: {
          label: en ? en.data.label : isEnumRange(p.range) ? '?enum' : p.range,
          name: p.name || '(unnamed)',
          required: p.required,
          multiple: p.multiple,
          isKey: !!p.key,
          isEnum: !!en,
          classId: c.id,
          propId: p.id,
          active,
        },
        ...(measured[id] ? { measured: measured[id] } : {}),
      }
      out.nodes.push(node)
      const asNode = { ...node, measured: measured[id] ?? RECT } as unknown as AppNode
      const hp = bestHandles(c, asNode)
      out.edges.push({
        id: `${PREFIX}e:${p.id}`,
        type: 'dataProp',
        source: c.id,
        target: id,
        sourceHandle: hp.sourceHandle,
        targetHandle: hp.targetHandle,
        selectable: false,
        deletable: false,
        reconnectable: false,
        data: { variant: 'property', classId: c.id, active },
      })
      if (en) {
        const he = bestHandles(asNode, en)
        out.edges.push({
          id: `${PREFIX}en:${p.id}`,
          type: 'dataProp',
          source: id,
          target: en.id,
          sourceHandle: he.sourceHandle,
          targetHandle: he.targetHandle,
          selectable: false,
          deletable: false,
          reconnectable: false,
          data: { variant: 'enum', classId: c.id, active },
        })
      }
    })
  }
  return out
}
