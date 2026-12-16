import type { AppEdge, AppNode } from '../types'

/**
 * The subclass hierarchy as a tree, for the class tree beside the canvas. A class with several superclasses appears
 * under each of them; a cycle is cut where it would repeat; classes only reachable through a cycle become roots.
 * Built in one pass over nodes and edges, so it stays fast for thousands of classes.
 */
export type ClassTree = {
  /** top-level classes, sorted by name */
  roots: string[]
  /** a class's direct subclasses, sorted by name */
  children: Map<string, string[]>
  /** a class's direct superclasses */
  parents: Map<string, string[]>
  /** class names */
  label: Map<string, string>
}

const byName = (label: Map<string, string>) => (a: string, b: string) =>
  (label.get(a) ?? '').localeCompare(label.get(b) ?? '', undefined, { sensitivity: 'base' }) || a.localeCompare(b)

export function buildClassTree(nodes: AppNode[], edges: AppEdge[]): ClassTree {
  const label = new Map<string, string>()
  for (const n of nodes) if (n.type === 'class') label.set(n.id, n.data.label)
  const children = new Map<string, string[]>()
  const parents = new Map<string, string[]>()
  for (const e of edges) {
    if (e.data?.kind !== 'subClassOf' || e.source === e.target || !label.has(e.source) || !label.has(e.target)) continue
    const kids = children.get(e.target) ?? []
    if (kids.includes(e.source)) continue // the same link twice
    kids.push(e.source)
    children.set(e.target, kids)
    parents.set(e.source, [...(parents.get(e.source) ?? []), e.target])
  }
  const cmp = byName(label)
  for (const kids of children.values()) kids.sort(cmp)
  const roots = [...label.keys()].filter((id) => !parents.has(id)).sort(cmp)

  // classes in a cycle with no way down from a root: the first of each (by name) becomes a root
  const reached = new Set<string>()
  const reach = (start: string) => {
    const stack = [start]
    while (stack.length) {
      const id = stack.pop()!
      if (reached.has(id)) continue
      reached.add(id)
      for (const k of children.get(id) ?? []) stack.push(k)
    }
  }
  roots.forEach(reach)
  if (reached.size < label.size) {
    for (const id of [...label.keys()].sort(cmp)) {
      if (reached.has(id)) continue
      roots.push(id)
      reach(id)
    }
    roots.sort(cmp)
  }
  return { roots, children, parents, label }
}

/** One line of the tree as shown: the class, how deep, and a key unique to its place (a class can appear twice). */
export type TreeRow = { id: string; key: string; depth: number; hasChildren: boolean; expanded: boolean; match: boolean }

/** Every class above the given ones (not including them), following all superclasses. */
export function ancestorsOf(ids: Iterable<string>, tree: ClassTree): Set<string> {
  const out = new Set<string>()
  const stack = [...ids]
  while (stack.length) {
    for (const p of tree.parents.get(stack.pop()!) ?? []) {
      if (out.has(p)) continue
      out.add(p)
      stack.push(p)
    }
  }
  return out
}

/** Classes whose name contains the text (case-insensitive); undefined when there is no filter. */
export function matchingClasses(tree: ClassTree, filter: string): Set<string> | undefined {
  const q = filter.trim().toLowerCase()
  if (!q) return undefined
  const out = new Set<string>()
  for (const [id, l] of tree.label) if (l.toLowerCase().includes(q)) out.add(id)
  return out
}

/**
 * The rows to show, top to bottom. Without a filter, the children of expanded classes; with one, the matches and
 * every class above them, all opened. A cycle stops where a class would appear inside itself.
 */
export function visibleRows(tree: ClassTree, expanded: Set<string>, filter = ''): TreeRow[] {
  const matches = matchingClasses(tree, filter)
  const keep = matches ? new Set([...matches, ...ancestorsOf(matches, tree)]) : undefined
  const rows: TreeRow[] = []
  const walk = (id: string, depth: number, key: string, onPath: Set<string>) => {
    if (keep && !keep.has(id)) return
    const kids = (tree.children.get(id) ?? []).filter((k) => !onPath.has(k) && (!keep || keep.has(k)))
    const open = kids.length > 0 && (keep ? true : expanded.has(id))
    rows.push({ id, key, depth, hasChildren: kids.length > 0, expanded: open, match: !!matches?.has(id) })
    if (!open) return
    onPath.add(id)
    for (const k of kids) walk(k, depth + 1, `${key}/${k}`, onPath)
    onPath.delete(id)
  }
  for (const r of tree.roots) walk(r, 0, r, new Set())
  return rows
}

/** How many classes are below a class (each counted once); worked out when first asked, then remembered. */
export function descendantCounter(tree: ClassTree): (id: string) => number {
  const memo = new Map<string, number>()
  return (id) => {
    const known = memo.get(id)
    if (known !== undefined) return known
    const seen = new Set<string>([id])
    const stack = [id]
    while (stack.length) {
      for (const k of tree.children.get(stack.pop()!) ?? []) {
        if (seen.has(k)) continue
        seen.add(k)
        stack.push(k)
      }
    }
    memo.set(id, seen.size - 1)
    return seen.size - 1
  }
}
