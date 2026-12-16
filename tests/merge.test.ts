import { describe, expect, it } from 'vitest'
import { execSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SAMPLES } from '../src/lib/samples'
import { mergeModels, mergeModelTexts, resolveConflicts } from '../src/lib/merge'
import { parseModelFile, toModelFile } from '../src/lib/modelFile'
import type { ClassNodeT, SavedModel } from '../src/types'

const base = SAMPLES[0].model
const copy = (m: SavedModel): SavedModel => JSON.parse(JSON.stringify(m))
const cls = (m: SavedModel, label: string) => m.nodes.find((n) => n.type === 'class' && n.data.label === label) as ClassNodeT

describe('three-way merge', () => {
  it('takes what only one side changed, from both sides', () => {
    const ours = copy(base)
    const theirs = copy(base)
    cls(ours, 'Customer').data.label = 'Client' // a rename on our side
    cls(theirs, 'Customer').data.dataProperties.push({ id: 'dp-t', name: 'nickname', range: 'string', required: false, multiple: false })
    theirs.nodes.push({ id: 'c-wh', type: 'class', position: { x: 0, y: 0 }, data: { label: 'Warehouse', description: '', dataProperties: [] } })
    cls(ours, 'Order').data.description = 'Ours'
    cls(theirs, 'Product').data.description = 'Theirs'
    const { merged, conflicts } = mergeModels(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(cls(merged, 'Client').data.dataProperties.map((p) => p.name)).toContain('nickname')
    expect(cls(merged, 'Warehouse')).toBeTruthy()
    expect(cls(merged, 'Order').data.description).toBe('Ours')
    expect(cls(merged, 'Product').data.description).toBe('Theirs')
  })

  it('the same field changed two ways is a conflict; ours stays until they are chosen', () => {
    const ours = copy(base)
    const theirs = copy(base)
    cls(ours, 'Customer').data.description = 'Mine'
    cls(theirs, 'Customer').data.description = 'Theirs'
    const { merged, conflicts } = mergeModels(base, ours, theirs)
    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]).toMatchObject({ kind: 'edit', ours: 'Mine', theirs: 'Theirs', label: 'Class Customer › description' })
    expect(cls(merged, 'Customer').data.description).toBe('Mine')
    const resolved = resolveConflicts(merged, conflicts, { [conflicts[0].id]: 'theirs' })
    expect(cls(resolved, 'Customer').data.description).toBe('Theirs')
  })

  it('deleted on one side, changed on the other, is a conflict; deleted and untouched is gone', () => {
    const ours = copy(base)
    const theirs = copy(base)
    const supplier = cls(base, 'Supplier')
    ours.nodes = ours.nodes.filter((n) => n.id !== supplier.id)
    ours.edges = ours.edges.filter((e) => e.source !== supplier.id && e.target !== supplier.id)
    cls(theirs, 'Supplier').data.description = 'Changed by them'
    // and they deleted Product's price, which we didn't touch
    const product = cls(theirs, 'Product')
    product.data.dataProperties = product.data.dataProperties.filter((p) => p.name !== 'price')
    const { merged, conflicts } = mergeModels(base, ours, theirs)
    expect(conflicts.map((c) => [c.kind, c.label])).toEqual([['deleteEdit', 'Class Supplier']])
    expect(cls(merged, 'Supplier')).toBeUndefined()
    expect(cls(merged, 'Product').data.dataProperties.map((p) => p.name)).not.toContain('price')
    // choosing theirs brings Supplier back
    const resolved = resolveConflicts(merged, conflicts, { [conflicts[0].id]: 'theirs' })
    expect(cls(resolved, 'Supplier').data.description).toBe('Changed by them')
  })

  it('moving on both sides is never a conflict (ours wins); lists of names merge as sets', () => {
    const ours = copy(base)
    const theirs = copy(base)
    cls(ours, 'Order').position = { x: 1, y: 1 }
    cls(theirs, 'Order').position = { x: 2, y: 2 }
    const ct = (m: SavedModel) => m.nodes.find((n) => n.type === 'enum' && n.data.label === 'CustomerTier')!.data as { values: string[] }
    ct(ours).values.push('platinum')
    ct(theirs).values = ct(theirs).values.filter((v) => v !== 'bronze').concat('diamond')
    const { merged, conflicts } = mergeModels(base, ours, theirs)
    expect(conflicts).toEqual([])
    expect(cls(merged, 'Order').position).toEqual({ x: 1, y: 1 })
    expect(ct(merged).values).toEqual(['silver', 'gold', 'platinum', 'diamond'])
  })

  it('a link to a class the other side deleted is dropped', () => {
    const ours = copy(base)
    const theirs = copy(base)
    const product = cls(base, 'Product')
    ours.nodes = ours.nodes.filter((n) => n.id !== product.id)
    ours.edges = ours.edges.filter((e) => e.source !== product.id && e.target !== product.id)
    theirs.edges.push({ id: 'e-new', source: cls(base, 'Supplier').id, target: product.id, type: 'labeled', data: { kind: 'objectProperty', label: 'supplies', cardinality: '0..*', inverse: '', description: '' } })
    const { merged, dropped } = mergeModels(base, ours, theirs)
    expect(merged.edges.find((e) => e.id === 'e-new')).toBeUndefined()
    expect(dropped).toContain('supplies')
  })

  it('without a base: everything either side has, and a conflict for each field that differs', () => {
    const ours = copy(base)
    const theirs = copy(base)
    cls(ours, 'Customer').data.description = 'Mine'
    cls(theirs, 'Customer').data.description = 'Theirs'
    theirs.nodes.push({ id: 'c-wh', type: 'class', position: { x: 0, y: 0 }, data: { label: 'Warehouse', description: '', dataProperties: [] } })
    const { merged, conflicts } = mergeModels(null, ours, theirs)
    expect(cls(merged, 'Warehouse')).toBeTruthy()
    expect(conflicts.map((c) => c.label)).toEqual(['Class Customer › description'])
  })
})

describe('the Git merge driver', () => {
  it('merges file texts and lists conflicts in the file', () => {
    const ours = copy(base)
    const theirs = copy(base)
    cls(ours, 'Customer').data.description = 'Mine'
    cls(theirs, 'Customer').data.description = 'Theirs'
    const { text, conflicts } = mergeModelTexts(toModelFile(base), toModelFile(ours), toModelFile(theirs))
    expect(conflicts).toHaveLength(1)
    const file = parseModelFile(text)
    expect(file.conflicts?.[0].theirs).toBe('Theirs')
    // a clean merge has no conflict list
    expect(parseModelFile(mergeModelTexts(toModelFile(base), toModelFile(ours), toModelFile(base)).text).conflicts).toBeUndefined()
  })

  it('runs as a command: exit 0 when clean, 1 with conflicts, ours written in place', () => {
    const dir = mkdtempSync(join(tmpdir(), 'merge-model-'))
    const f = (name: string, m: SavedModel) => {
      const p = join(dir, name)
      writeFileSync(p, toModelFile(m))
      return p
    }
    const ours = copy(base)
    const theirs = copy(base)
    cls(theirs, 'Product').data.description = 'Theirs'
    execSync('npx esbuild scripts/merge-model.ts --bundle --platform=node --format=esm --packages=external --log-level=warning --outfile=node_modules/.cache/merge-model.mjs')
    const run = (o: string, t: string) => spawnSync(process.execPath, ['node_modules/.cache/merge-model.mjs', f('base.json', base), o, t], { encoding: 'utf8' })
    const clean = run(f('ours.json', ours), f('theirs.json', theirs))
    expect(clean.status).toBe(0)
    expect(cls(parseModelFile(readFileSync(join(dir, 'ours.json'), 'utf8')), 'Product').data.description).toBe('Theirs')

    cls(ours, 'Product').data.description = 'Mine'
    const bad = run(f('ours.json', ours), f('theirs.json', theirs))
    expect(bad.status).toBe(1)
    expect(bad.stderr).toMatch(/1 conflict left/)
    expect(parseModelFile(readFileSync(join(dir, 'ours.json'), 'utf8')).conflicts).toHaveLength(1)
  }, 30_000)
})
