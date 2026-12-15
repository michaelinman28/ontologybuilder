import type { AppEdge, AppNode, ClassNodeT } from '../types'
import { isClass } from './model'

/** Direct subclasses of a class (sources of subClassOf links pointing at it). */
export function subclassesOf(id: string, nodes: AppNode[], edges: AppEdge[]): ClassNodeT[] {
  const ids = edges.filter((e) => e.data?.kind === 'subClassOf' && e.target === id && e.source !== id).map((e) => e.source)
  return nodes.filter((n): n is ClassNodeT => isClass(n) && ids.includes(n.id))
}

/** The class and every class above it (cycle-safe). */
export function selfAndAncestors(id: string, edges: AppEdge[]): Set<string> {
  const out = new Set<string>([id])
  const stack = [id]
  while (stack.length) {
    const cur = stack.pop()!
    for (const e of edges) {
      if (e.data?.kind === 'subClassOf' && e.source === cur && !out.has(e.target)) {
        out.add(e.target)
        stack.push(e.target)
      }
    }
  }
  return out
}

export type DisjointPair = { a: string; b: string; reason: 'pairwise' | 'subclasses'; parent?: string }

/** Every pair of classes declared disjoint, either directly or as sibling subclasses of a {disjoint} parent. */
export function disjointPairs(nodes: AppNode[], edges: AppEdge[]): DisjointPair[] {
  const pairs: DisjointPair[] = []
  const seen = new Set<string>()
  const add = (p: DisjointPair) => {
    const k = [p.a, p.b].sort().join('|')
    if (seen.has(k) || p.a === p.b) return
    seen.add(k)
    pairs.push(p)
  }
  const classIds = new Set(nodes.filter(isClass).map((n) => n.id))
  for (const n of nodes) {
    if (!isClass(n)) continue
    for (const o of n.data.disjointWith ?? []) if (classIds.has(o)) add({ a: n.id, b: o, reason: 'pairwise' })
    if (n.data.disjointSubclasses) {
      const subs = subclassesOf(n.id, nodes, edges)
      for (let i = 0; i < subs.length; i++)
        for (let j = i + 1; j < subs.length; j++) add({ a: subs[i].id, b: subs[j].id, reason: 'subclasses', parent: n.id })
    }
  }
  return pairs
}

/**
 * Classes that can't have any members because they are (directly or through inheritance)
 * a subclass of two disjoint classes — or of a class that is disjoint with itself's ancestor.
 * Reported only where the conflict first appears, not again for every class below it.
 */
export function unsatisfiableClasses(nodes: AppNode[], edges: AppEdge[]): { id: string; a: string; b: string }[] {
  const pairs = disjointPairs(nodes, edges)
  if (pairs.length === 0) return []
  const conflictOf = (id: string) => {
    const anc = selfAndAncestors(id, edges)
    return pairs.find((p) => anc.has(p.a) && anc.has(p.b))
  }
  const out: { id: string; a: string; b: string }[] = []
  for (const n of nodes) {
    if (!isClass(n)) continue
    const c = conflictOf(n.id)
    if (!c) continue
    const parents = edges.filter((e) => e.data?.kind === 'subClassOf' && e.source === n.id).map((e) => e.target)
    const inherited = parents.some((p) => {
      const pc = conflictOf(p)
      return pc && pc.a === c.a && pc.b === c.b
    })
    if (!inherited) out.push({ id: n.id, a: c.a, b: c.b })
  }
  return out
}
