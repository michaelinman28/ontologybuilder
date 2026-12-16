import { describe, expect, it } from 'vitest'
import {
  addReply,
  cleanThreads,
  deleteComment,
  describeTarget,
  editComment,
  isOrphan,
  newThread,
  openCounts,
  setResolved,
  targetKey,
  threadsFor,
  when,
} from '../src/lib/comments'
import { SAMPLE_MODEL } from '../src/lib/sample'
import { toTurtle } from '../src/lib/turtle'
import { toShacl } from '../src/lib/shacl'
import type { CommentTarget, CommentThread } from '../src/types'

const { meta, nodes, edges } = SAMPLE_MODEL
const customer = nodes.find((n) => n.data.label === 'Customer')!
const places = edges.find((e) => e.data?.label === 'places')!
const t0 = new Date('2026-12-01T10:00:00Z')

describe('comment threads', () => {
  it('start, reply, resolve, reopen and delete', () => {
    const target: CommentTarget = { type: 'element', id: customer.id }
    let threads: CommentThread[] = [newThread(target, 'Customer', 'Ana', '  Should a customer be a person?  ', t0)]
    expect(threads[0].comments[0]).toMatchObject({ author: 'Ana', text: 'Should a customer be a person?', time: t0.toISOString() })
    threads = addReply(threads, threads[0].id, 'Ben', 'Or an organization too.', t0)
    threads = addReply(threads, threads[0].id, 'Ben', '   ', t0) // empty replies are ignored
    expect(threads[0].comments.map((c) => c.author)).toEqual(['Ana', 'Ben'])

    threads = setResolved(threads, threads[0].id, true, 'Ana', t0)
    expect(threads[0]).toMatchObject({ resolved: true, resolvedBy: 'Ana' })
    threads = setResolved(threads, threads[0].id, false, 'Ben', t0)
    expect(threads[0].resolved).toBeUndefined()
    expect(threads[0].resolvedBy).toBeUndefined()

    threads = editComment(threads, threads[0].id, threads[0].comments[1].id, 'Or an organization.', t0)
    expect(threads[0].comments[1]).toMatchObject({ text: 'Or an organization.', edited: t0.toISOString() })

    threads = deleteComment(threads, threads[0].id, threads[0].comments[1].id)
    expect(threads[0].comments).toHaveLength(1)
    // the last comment gone: the thread goes too
    threads = deleteComment(threads, threads[0].id, threads[0].comments[0].id)
    expect(threads).toEqual([])
  })

  it('a blank author is signed "Someone"', () => {
    expect(newThread({ type: 'model' }, 'the model', '  ', 'Hi').comments[0].author).toBe('Someone')
  })

  it('threads belong to the model, an element or a data property', () => {
    const dp = customer.type === 'class' ? customer.data.dataProperties![0] : undefined
    const targets: CommentTarget[] = [{ type: 'model' }, { type: 'element', id: customer.id }, { type: 'dataProperty', classId: customer.id, propertyId: dp!.id }]
    expect(targets.map(targetKey)).toEqual(['model', customer.id, `dp:${customer.id}:${dp!.id}`])
    const threads = targets.map((t) => newThread(t, '', 'Ana', 'x'))
    expect(threadsFor(threads, { type: 'element', id: customer.id })).toHaveLength(1)
    expect(describeTarget(targets[0], nodes, edges)).toBe('the model')
    expect(describeTarget(targets[1], nodes, edges)).toBe('Customer')
    expect(describeTarget(targets[2], nodes, edges)).toBe(`${dp!.name} (on Customer)`)
    expect(describeTarget({ type: 'element', id: places.id }, nodes, edges)).toBe('places (Customer → Order)')
  })

  it('counts open threads per element; a data property counts on its class; resolved ones are left out', () => {
    const dp = customer.type === 'class' ? customer.data.dataProperties![0] : undefined
    let threads = [
      newThread({ type: 'element', id: customer.id }, '', 'Ana', 'a'),
      newThread({ type: 'dataProperty', classId: customer.id, propertyId: dp!.id }, '', 'Ana', 'b'),
      newThread({ type: 'element', id: places.id }, '', 'Ana', 'c'),
      newThread({ type: 'model' }, '', 'Ana', 'd'),
    ]
    threads = setResolved(threads, threads[2].id, true, 'Ana')
    const counts = openCounts(threads)
    expect(counts.get(customer.id)).toBe(2)
    expect(counts.get(places.id)).toBeUndefined()
    expect(counts.get('model')).toBe(1)
  })

  it('a thread whose element was deleted is an orphan, and says what it was about', () => {
    const t = newThread({ type: 'element', id: customer.id }, 'Customer', 'Ana', 'a')
    expect(isOrphan(t, nodes, edges)).toBe(false)
    const without = nodes.filter((n) => n.id !== customer.id)
    expect(isOrphan(t, without, edges)).toBe(true)
    expect(t.about).toBe('Customer')
    const dpGone = newThread({ type: 'dataProperty', classId: customer.id, propertyId: 'nope' }, 'x', 'Ana', 'a')
    expect(isOrphan(dpGone, nodes, edges)).toBe(true)
  })

  it('cleanThreads keeps well-formed threads only', () => {
    const good = newThread({ type: 'model' }, '', 'Ana', 'ok')
    expect(cleanThreads(undefined)).toEqual([])
    expect(cleanThreads('x')).toEqual([])
    expect(cleanThreads([good, { id: 'x' }, { id: 'y', target: { type: 'element' }, comments: [{ text: 'a' }] }, { id: 'z', target: { type: 'model' }, comments: [] }, null])).toEqual([good])
  })

  it('comments never reach the OWL or SHACL export', () => {
    const before = toTurtle(meta, nodes, edges)
    // comments live beside the model, so the exporters can't see them; this guards that they stay out of meta
    expect(JSON.stringify(meta)).not.toContain('comments')
    expect(before).not.toMatch(/Should a customer/)
    expect(toShacl(meta, nodes, edges)).not.toMatch(/Should a customer/)
  })

  it('says when, in words', () => {
    const now = new Date('2026-12-10T12:00:00Z')
    expect(when('2026-12-10T11:59:50Z', now)).toBe('just now')
    expect(when('2026-12-10T11:55:00Z', now)).toBe('5 min ago')
    expect(when('2026-12-10T09:00:00Z', now)).toBe('3 h ago')
    expect(when('2026-12-09T09:00:00Z', now)).toBe('yesterday')
    expect(when('2026-11-01T09:00:00Z', now)).toMatch(/2026/)
  })
})
