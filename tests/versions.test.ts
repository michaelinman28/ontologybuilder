import { describe, expect, it } from 'vitest'
import { addVersion, countModel, makeVersion, readVersions, sameModel, STORAGE_KEY, totalSize, writeVersions, type Version } from '../src/lib/versions'
import { newThread } from '../src/lib/comments'
import { SAMPLE_MODEL } from '../src/lib/sample'
import type { SavedModel } from '../src/types'

const model: SavedModel = { version: 1, meta: SAMPLE_MODEL.meta, nodes: SAMPLE_MODEL.nodes, edges: SAMPLE_MODEL.edges }

/** a Storage in memory; `limit` characters make it run out of space like a browser does */
function memoryStorage(limit = Infinity) {
  const data = new Map<string, string>()
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > limit) throw new DOMException('full', 'QuotaExceededError')
      data.set(k, v)
    },
  }
}

describe('named versions', () => {
  it('a version counts what the model holds and remembers name, note and author', () => {
    const withComment: SavedModel = { ...model, comments: [newThread({ type: 'model' }, '', 'Ana', 'Review please')] }
    const v = makeVersion(withComment, { name: '  Draft 1 ', note: 'first pass', author: 'Ana' }, new Date('2026-12-01T10:00:00Z'))
    expect(v).toMatchObject({ name: 'Draft 1', note: 'first pass', author: 'Ana', time: '2026-12-01T10:00:00.000Z' })
    expect(v.auto).toBeUndefined()
    const c = countModel(withComment)
    expect(c.classes).toBe(SAMPLE_MODEL.nodes.filter((n) => n.type === 'class').length)
    expect(c.individuals).toBe(SAMPLE_MODEL.nodes.filter((n) => n.type === 'individual').length)
    expect(c.properties).toBeGreaterThan(5)
    expect(c.comments).toBe(1)
    expect(v.size).toBeGreaterThan(1000)
    expect(makeVersion(model, { name: '' }).name).toBe('Untitled version')
  })

  it('keeps the newest first and drops the oldest past the limits; automatic snapshots never push out named ones', () => {
    let list: Version[] = []
    for (let i = 0; i < 4; i++) list = addVersion(list, makeVersion(model, { name: `named ${i}` }), { named: 3, auto: 2 }).list
    expect(list.map((v) => v.name)).toEqual(['named 3', 'named 2', 'named 1'])
    let dropped: Version[] = []
    for (let i = 0; i < 5; i++) ({ list, dropped } = addVersion(list, makeVersion(model, { name: `auto ${i}`, auto: true }), { named: 3, auto: 2 }))
    expect(list.map((v) => v.name)).toEqual(['auto 4', 'auto 3', 'named 3', 'named 2', 'named 1'])
    expect(dropped.map((v) => v.name)).toEqual(['auto 2'])
    expect(totalSize(list)).toBe(list.reduce((k, v) => k + v.size, 0))
  })

  it('compares models by content', () => {
    expect(sameModel(model, JSON.parse(JSON.stringify(model)))).toBe(true)
    expect(sameModel(model, { ...model, meta: { ...model.meta, name: 'Other' } })).toBe(false)
  })

  it('stores and reads the list; ignores rubbish', () => {
    const st = memoryStorage()
    const v = makeVersion(model, { name: 'A' })
    expect(writeVersions([v], st).error).toBeUndefined()
    expect(readVersions(st).map((x) => x.name)).toEqual(['A'])
    st.data.set(STORAGE_KEY, 'not json')
    expect(readVersions(st)).toEqual([])
    st.data.set(STORAGE_KEY, JSON.stringify([{ id: 1 }, v]))
    expect(readVersions(st)).toHaveLength(1)
  })

  it('when the browser is full, gives up automatic snapshots first, and never drops a named version silently', () => {
    const one = JSON.stringify([makeVersion(model, { name: 'x' })]).length
    const st = memoryStorage(Math.floor(one * 2.5))
    const named = makeVersion(model, { name: 'named' })
    const auto1 = makeVersion(model, { name: 'auto old', auto: true })
    const auto2 = makeVersion(model, { name: 'auto new', auto: true })
    // newest first: auto new, named, auto old → too big for 2.5 copies; the oldest automatic one goes
    const r = writeVersions([auto2, named, auto1], st)
    expect(r.error).toBeUndefined()
    expect(r.list.map((v) => v.name)).toEqual(['auto new', 'named'])

    const tiny = memoryStorage(10)
    const r2 = writeVersions([named], tiny)
    expect(r2.error).toMatch(/no room left/)
  })
})
