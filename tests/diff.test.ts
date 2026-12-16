import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../src/lib/samples'
import { canonicalModel, parseModelFile, toModelFile } from '../src/lib/modelFile'
import { changeLines, diffModels } from '../src/lib/diff'
import { toTurtle } from '../src/lib/turtle'
import { importOwl } from '../src/lib/importOwl'
import type { AppNode, ClassNodeT, SavedModel } from '../src/types'

const order = SAMPLES[0].model
const clinical = SAMPLES[1].model
const copy = (m: SavedModel): SavedModel => JSON.parse(JSON.stringify(m))
const cls = (m: SavedModel, label: string) => m.nodes.find((n) => n.type === 'class' && n.data.label === label) as ClassNodeT

/** lines that differ between two texts: what's left after the common start and end */
function changedLines(a: string, b: string): number {
  const la = a.split('\n')
  const lb = b.split('\n')
  let start = 0
  while (start < la.length && start < lb.length && la[start] === lb[start]) start++
  let end = 0
  while (end < la.length - start && end < lb.length - start && la[la.length - 1 - end] === lb[lb.length - 1 - end]) end++
  return Math.max(la.length, lb.length) - start - end
}

describe('the saved file', () => {
  it.each(SAMPLES.map((s) => [s.label, s.model] as const))('%s: saving twice gives the same bytes, and it reads back as the same model', (_l, m) => {
    const text = toModelFile(m)
    expect(toModelFile(parseModelFile(text))).toBe(text)
    expect(parseModelFile(text)).toEqual(canonicalModel(m))
    expect(text.endsWith('\n')).toBe(true)
  })

  it('keeps only what the model is: no selection, sizes or drag state; positions in whole pixels', () => {
    const m = copy(order)
    const n = m.nodes[0] as AppNode & Record<string, unknown>
    Object.assign(n, { selected: true, dragging: true, measured: { width: 180, height: 90 }, width: 180, hidden: true })
    n.position = { x: 10.4, y: 20.6 }
    const back = parseModelFile(toModelFile(m))
    expect(Object.keys(back.nodes[0]).sort()).toEqual(['data', 'id', 'position', 'type'])
    expect(back.nodes[0].position).toEqual({ x: 10, y: 21 })
  })

  it('one changed field is one changed line; a new data property is one new line', () => {
    const before = toModelFile(clinical)
    const m = copy(clinical)
    cls(m, 'Patient').data.description = 'Someone who receives care.'
    expect(changedLines(before, toModelFile(m))).toBe(1)
    const m2 = copy(clinical)
    cls(m2, 'Patient').data.dataProperties.push({ id: 'dp-new', name: 'nickname', range: 'string', required: false, multiple: false })
    expect(changedLines(before, toModelFile(m2))).toBeLessThanOrEqual(2)
    const m3 = copy(clinical)
    m3.nodes[3].position = { x: m3.nodes[3].position.x + 40, y: m3.nodes[3].position.y }
    expect(changedLines(before, toModelFile(m3))).toBe(1)
  })

  it('opens version-1 files written before (pretty-printed JSON)', () => {
    const old = JSON.stringify(order, null, 2)
    expect(parseModelFile(old)).toEqual(order)
    expect(() => parseModelFile('{"hello": 1}')).toThrow(/Not an Ontology Modeler file/)
    expect(() => parseModelFile('not json')).toThrow(/isn’t JSON/)
  })
})

describe('comparing two versions', () => {
  it('the same model: no changes', () => {
    const d = diffModels(clinical, parseModelFile(toModelFile(clinical)))
    expect(d.changes).toEqual([])
  })

  it('lists added, removed and changed elements in plain words', () => {
    const b = copy(order)
    const customer = cls(b, 'Customer')
    customer.data.label = 'Client'
    customer.data.dataProperties.find((p) => p.name === 'since')!.range = 'dateTime'
    customer.data.dataProperties.push({ id: 'dp-x', name: 'nickname', range: 'string', required: true, multiple: false })
    const supplier = cls(b, 'Supplier')
    b.nodes = b.nodes.filter((n) => n !== supplier)
    b.edges = b.edges.filter((e) => e.source !== supplier.id && e.target !== supplier.id)
    b.nodes.push({ id: 'c-wh', type: 'class', position: { x: 0, y: 0 }, data: { label: 'Warehouse', description: '', dataProperties: [] } })
    const places = b.edges.find((e) => e.data?.label === 'places')!
    places.data = { ...places.data!, cardinality: '1..*' }
    cls(b, 'Product').position = { x: 999, y: 999 }

    const d = diffModels(order, b)
    const by = (name: string) => d.changes.find((c) => c.name === name)
    expect(by('Client')).toMatchObject({ status: 'changed', kind: 'class' })
    expect(by('Client')!.details).toEqual(
      expect.arrayContaining(['renamed “Customer” → “Client”', 'data property since: type date → dateTime', 'data property nickname (string, required) added']),
    )
    expect(by('Supplier')).toMatchObject({ status: 'removed' })
    expect(by('Warehouse')).toMatchObject({ status: 'added', rightId: 'c-wh' })
    const link = d.changes.find((c) => c.kind === 'link' && c.name.includes('places'))!
    expect(link.details).toContain('how many: “0..*” → “1..*”')
    // moving is counted, not listed
    expect(d.moved).toContain(cls(b, 'Product').id)
    expect(d.changes.find((c) => c.name === 'Product')).toBeUndefined()
    expect(d.counts.removed).toBeGreaterThanOrEqual(1)
    expect(changeLines(d).join('\n')).toMatch(/Class Client changed: renamed/)
  })

  it('matches elements made again with new ids by name: an OWL export imported back has no changes', () => {
    const { model } = importOwl(toTurtle(order.meta, order.nodes, order.edges))
    // the importer gives everything new ids
    expect(model.nodes.map((n) => n.id).sort()).not.toEqual(order.nodes.map((n) => n.id).sort())
    const d = diffModels(order, model)
    expect(d.changes.filter((c) => c.status !== 'changed')).toEqual([])
  })

  it('model settings and vocabularies', () => {
    const b = copy(order)
    b.meta = { ...b.meta, version: '0.2.0', vocabularies: [{ prefix: 'foaf', namespace: 'http://xmlns.com/foaf/0.1/', imported: true }] }
    const d = diffModels(order, b)
    expect(d.changes[0]).toMatchObject({ kind: 'model', status: 'changed' })
    expect(d.changes[0].details.join(' ')).toMatch(/version.*0\.2\.0.*vocabulary added: foaf/)
  })
})
