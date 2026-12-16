import { describe, expect, it } from 'vitest'
import { ancestorsOf, buildClassTree, descendantCounter, visibleRows } from '../src/lib/classTree'
import { adjacency, neighbourhood } from '../src/lib/focus'
import type { AppEdge, AppNode, EdgeData } from '../src/types'

const cls = (id: string, label = id, dataProperties: unknown[] = []) =>
  ({ id, type: 'class', position: { x: 0, y: 0 }, data: { label, description: '', dataProperties } }) as unknown as AppNode
const ind = (id: string) => ({ id, type: 'individual', position: { x: 0, y: 0 }, data: { label: id, description: '', values: [] } }) as unknown as AppNode
const en = (id: string) => ({ id, type: 'enum', position: { x: 0, y: 0 }, data: { label: id, description: '', values: ['a'] } }) as unknown as AppNode
let n = 0
const link = (source: string, target: string, kind: EdgeData['kind'] = 'subClassOf', label = ''): AppEdge =>
  ({ id: `e${++n}`, source, target, data: { kind, label, cardinality: '0..*', inverse: '', description: '' } }) as AppEdge

/** A generated model: `count` classes in a tree with some second parents and links across, for timing. */
export function bigModel(count: number): { nodes: AppNode[]; edges: AppEdge[] } {
  const nodes: AppNode[] = []
  const edges: AppEdge[] = []
  for (let i = 0; i < count; i++) {
    nodes.push(cls(`c${i}`, `Class ${String(i).padStart(4, '0')}`))
    if (i > 0) edges.push(link(`c${i}`, `c${Math.floor((i - 1) / 4)}`))
    if (i > 10 && i % 7 === 0) edges.push(link(`c${i}`, `c${i % 10}`)) // a second superclass
    if (i > 1 && i % 3 === 0) edges.push(link(`c${i}`, `c${(i * 7) % count}`, 'objectProperty', `rel${i}`))
  }
  return { nodes, edges }
}

const names = (rows: { id: string; depth: number }[]) => rows.map((r) => `${'  '.repeat(r.depth)}${r.id}`)

describe('the class tree', () => {
  const nodes = [cls('Thing'), cls('Person'), cls('Patient'), cls('Worker'), cls('Nurse'), en('Colour'), ind('ana')]
  const edges = [link('Person', 'Thing'), link('Patient', 'Person'), link('Worker', 'Person'), link('Nurse', 'Worker'), link('Nurse', 'Patient')]
  const tree = buildClassTree(nodes, edges)

  it('lists classes under every superclass, sorted, without enumerations or individuals', () => {
    expect(tree.roots).toEqual(['Thing'])
    const all = new Set(tree.children.keys())
    expect(names(visibleRows(tree, all))).toEqual(['Thing', '  Person', '    Patient', '      Nurse', '    Worker', '      Nurse'])
    expect(names(visibleRows(tree, new Set(['Thing'])))).toEqual(['Thing', '  Person'])
    expect(new Set(visibleRows(tree, all).map((r) => r.key)).size).toBe(6)
  })

  it('counts each class below once', () => {
    const below = descendantCounter(tree)
    expect(below('Thing')).toBe(4)
    expect(below('Person')).toBe(3)
    expect(below('Nurse')).toBe(0)
  })

  it('keeps the classes above a match when filtering, opened', () => {
    expect(names(visibleRows(tree, new Set(), 'nur'))).toEqual(['Thing', '  Person', '    Patient', '      Nurse', '    Worker', '      Nurse'])
    expect(visibleRows(tree, new Set(), 'nur').filter((r) => r.match).map((r) => r.id)).toEqual(['Nurse', 'Nurse'])
    expect(names(visibleRows(tree, new Set(), 'pat'))).toEqual(['Thing', '  Person', '    Patient'])
    expect(visibleRows(tree, new Set(), 'zzz')).toEqual([])
    expect([...ancestorsOf(['Nurse'], tree)].sort()).toEqual(['Patient', 'Person', 'Thing', 'Worker'])
  })

  it('survives cycles: a class never appears inside itself, and a cycle with no root still shows', () => {
    const t = buildClassTree([cls('A'), cls('B'), cls('C'), cls('D')], [link('A', 'B'), link('B', 'A'), link('C', 'D'), link('D', 'C'), link('C', 'C')])
    expect(t.roots).toEqual(['A', 'C'])
    expect(names(visibleRows(t, new Set(['A', 'B', 'C', 'D'])))).toEqual(['A', '  B', 'C', '  D'])
    expect(descendantCounter(t)('A')).toBe(1)
    expect(names(visibleRows(t, new Set(), 'b'))).toEqual(['A', '  B'])
  })
})

describe('the focus neighbourhood', () => {
  const nodes = [
    cls('Thing'),
    cls('Person', 'Person', [{ id: 'p', name: 'eyes', range: 'enum:Colour', required: false, multiple: false }]),
    cls('Patient'),
    cls('Ward'),
    cls('Hospital'),
    en('Colour'),
    ind('ana'),
    ind('bo'),
    cls('Alone'),
  ]
  const edges = [
    link('Person', 'Thing'),
    link('Patient', 'Person'),
    link('Patient', 'Ward', 'objectProperty', 'staysIn'),
    link('Ward', 'Hospital', 'objectProperty', 'partOf'),
    link('ana', 'Patient', 'instanceOf'),
    link('ana', 'bo', 'assertion', 'knows'),
  ]
  const adj = adjacency(nodes, edges)
  const at = (id: string, d: number) => [...neighbourhood(id, d, adj)].sort()

  it('takes superclasses, subclasses, links both ways, individuals and enumerations as neighbours', () => {
    expect(at('Patient', 1)).toEqual(['Patient', 'Person', 'Ward', 'ana'])
    expect(at('Person', 1)).toEqual(['Colour', 'Patient', 'Person', 'Thing'])
    expect(at('Hospital', 1)).toEqual(['Hospital', 'Ward'])
  })

  it('reaches further at depth 2 and 3', () => {
    expect(at('Patient', 2)).toEqual(['Colour', 'Hospital', 'Patient', 'Person', 'Thing', 'Ward', 'ana', 'bo'])
    expect(at('Hospital', 2)).toEqual(['Hospital', 'Patient', 'Ward'])
    expect(at('Hospital', 3)).toEqual(['Hospital', 'Patient', 'Person', 'Ward', 'ana'])
    expect(at('Alone', 3)).toEqual(['Alone'])
  })
})

describe('with 2,000 classes', () => {
  const { nodes, edges } = bigModel(2000)

  it('builds, opens and filters the tree quickly', () => {
    const t0 = performance.now()
    const tree = buildClassTree(nodes, edges)
    const all = visibleRows(tree, new Set(tree.children.keys()))
    const some = visibleRows(tree, new Set(), '19')
    const ms = performance.now() - t0
    expect(tree.label.size).toBe(2000)
    expect(all.length).toBeGreaterThan(2000) // second superclasses list a class twice
    expect(some.filter((r) => r.match).length).toBeGreaterThan(50)
    expect(ms).toBeLessThan(500)
  })

  it('finds a neighbourhood quickly', () => {
    const t0 = performance.now()
    const adj = adjacency(nodes, edges)
    const near = neighbourhood('c5', 3, adj)
    expect(performance.now() - t0).toBeLessThan(200)
    expect(near.size).toBeGreaterThan(20)
    expect(near.size).toBeLessThan(2000)
  })
})
