import type { XYPosition } from '@xyflow/react'
import type { AppEdge, AppNode } from '../types'
import { enumIdOf, isEnumRange } from './model'

/**
 * "Auto-organize": place every node with ELK's layered algorithm, which arranges a graph in layers and
 * reorders each layer to keep links from crossing, then spaces nodes so nothing overlaps.
 *
 * - Superclasses are placed above their subclasses (subclass links point up).
 * - In the graph view the data property rectangles take part too, so they get room of their own.
 * - The result keeps the model's current top-left corner, so the view doesn't jump far away.
 */

type Size = { width: number; height: number }
export type LayoutResult = { positions: Record<string, XYPosition>; propPositions: Record<string, XYPosition> }

const PROP_RECT: Size = { width: 130, height: 40 }
const propNodeId = (propId: string) => `dp:${propId}`

export async function autoLayout(nodes: AppNode[], edges: AppEdge[], graphView: boolean): Promise<LayoutResult> {
  // elkjs is large; load it only when someone actually organizes the canvas
  const { default: ELK } = await import('elkjs/lib/elk.bundled.js')
  const elk = new ELK()

  const size = (n: AppNode): Size => ({
    width: n.measured?.width ?? (graphView && n.type === 'class' ? 104 : 190),
    height: n.measured?.height ?? (graphView && n.type === 'class' ? 104 : 90),
  })

  const children: { id: string; width: number; height: number }[] = nodes.map((n) => ({ id: n.id, ...size(n) }))
  const links: { id: string; sources: string[]; targets: string[] }[] = []
  const ids = new Set(nodes.map((n) => n.id))
  const link = (id: string, from: string, to: string) => {
    if (from !== to && ids.has(from) && ids.has(to)) links.push({ id, sources: [from], targets: [to] })
  }

  for (const e of edges) {
    if (!e.data) continue
    // ELK puts sources above targets: for "is-a" the parent (the link's target) goes on top
    if (e.data.kind === 'subClassOf' || e.data.kind === 'instanceOf') link(e.id, e.target, e.source) // classes above their instances too
    else link(e.id, e.source, e.target)
  }

  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) {
      const enumId = isEnumRange(p.range) ? enumIdOf(p.range) : undefined
      if (graphView) {
        // each property rectangle is laid out right under its class; one typed by an enumeration leads to it
        const rid = propNodeId(p.id)
        children.push({ id: rid, ...PROP_RECT })
        ids.add(rid)
        link(`l:${p.id}`, n.id, rid)
        if (enumId) link(`le:${p.id}`, rid, enumId)
      } else if (enumId) {
        // keep enumerations near the classes that use them
        link(`le:${p.id}`, n.id, enumId)
      }
    }
  }

  const laid = await elk.layout({
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.spacing.nodeNode': graphView ? '40' : '60',
      'elk.layered.spacing.nodeNodeBetweenLayers': graphView ? '70' : '100',
      'elk.spacing.edgeNode': '30',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.separateConnectedComponents': 'true',
      'elk.spacing.componentComponent': '90',
    },
    children,
    edges: links,
  })

  // keep the model where it was: shift the result to the old top-left corner
  const minX = Math.min(...nodes.map((n) => n.position.x))
  const minY = Math.min(...nodes.map((n) => n.position.y))
  const snap = (v: number) => Math.round(v / 10) * 10
  const result: LayoutResult = { positions: {}, propPositions: {} }
  for (const c of laid.children ?? []) {
    const p = { x: snap((c.x ?? 0) + minX), y: snap((c.y ?? 0) + minY) }
    if (c.id.startsWith('dp:')) result.propPositions[c.id.slice(3)] = p
    else result.positions[c.id] = p
  }
  return result
}
