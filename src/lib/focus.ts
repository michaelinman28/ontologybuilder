import type { AppEdge, AppNode } from '../types'
import { enumIdOf, isEnumRange } from './model'

export type FocusDepth = 1 | 2 | 3

/**
 * Who is next to whom on the canvas: superclasses and subclasses, classes linked by an object property (either way),
 * a class's individuals, facts between individuals, and the enumerations a class's data properties use.
 */
export function adjacency(nodes: AppNode[], edges: AppEdge[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    if (a === b) return
    ;(adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b)
    ;(adj.get(b) ?? adj.set(b, new Set()).get(b)!).add(a)
  }
  const ids = new Set(nodes.map((n) => n.id))
  for (const e of edges) if (e.data && ids.has(e.source) && ids.has(e.target)) link(e.source, e.target)
  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) if (isEnumRange(p.range) && ids.has(enumIdOf(p.range))) link(n.id, enumIdOf(p.range))
  }
  return adj
}

/** The element and everything within `depth` steps of it (breadth-first, so linear in the links looked at). */
export function neighbourhood(focusId: string, depth: number, adj: Map<string, Set<string>>): Set<string> {
  const seen = new Set([focusId])
  let frontier = [focusId]
  for (let d = 0; d < depth && frontier.length; d++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const n of adj.get(id) ?? []) {
        if (seen.has(n)) continue
        seen.add(n)
        next.push(n)
      }
    }
    frontier = next
  }
  return seen
}
