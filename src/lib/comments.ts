import type { AppEdge, AppNode, Comment, CommentTarget, CommentThread } from '../types'
import { uid } from './names'

/**
 * Review comments: threads of comments attached to the model, an element (class, enumeration, individual, link) or
 * one data property of a class. They're kept in the model file (its own `comments` list, apart from the ontology, so
 * file diffs stay readable), saved and undone with the model, and never exported to OWL or SHACL.
 */

/** A stable key for what a thread is about: 'model', an element's id, or 'dp:<classId>:<propertyId>'. */
export function targetKey(t: CommentTarget): string {
  if (t.type === 'model') return 'model'
  if (t.type === 'element') return t.id
  return `dp:${t.classId}:${t.propertyId}`
}

/** The element a thread shows on: a data property's class, or the element itself; null for the model. */
export function targetElement(t: CommentTarget): string | null {
  return t.type === 'model' ? null : t.type === 'element' ? t.id : t.classId
}

export function sameTarget(a: CommentTarget, b: CommentTarget): boolean {
  return targetKey(a) === targetKey(b)
}

/** What a thread is about, in words, from the model as it is now; null when that element no longer exists. */
export function describeTarget(t: CommentTarget, nodes: AppNode[], edges: AppEdge[]): string | null {
  if (t.type === 'model') return 'the model'
  if (t.type === 'dataProperty') {
    const cls = nodes.find((n) => n.id === t.classId)
    if (cls?.type !== 'class') return null
    const p = (cls.data.dataProperties ?? []).find((d) => d.id === t.propertyId)
    return p ? `${p.name || 'unnamed property'} (on ${cls.data.label || 'Unnamed'})` : null
  }
  const n = nodes.find((x) => x.id === t.id)
  if (n) return n.data.label || 'Unnamed'
  const e = edges.find((x) => x.id === t.id)
  if (!e) return null
  const from = nodes.find((x) => x.id === e.source)?.data.label ?? '?'
  const to = nodes.find((x) => x.id === e.target)?.data.label ?? '?'
  if (e.data?.kind === 'subClassOf') return `${from} is a ${to}`
  if (e.data?.kind === 'instanceOf') return `${from} is an instance of ${to}`
  return `${e.data?.label || 'link'} (${from} → ${to})`
}

/** True when the thread's element was deleted (the thread is kept, shown as "about a deleted element"). */
export function isOrphan(t: CommentThread, nodes: AppNode[], edges: AppEdge[]): boolean {
  return describeTarget(t.target, nodes, edges) === null
}

export function newThread(target: CommentTarget, about: string, author: string, text: string, now = new Date()): CommentThread {
  return { id: uid('th'), target, about, comments: [newComment(author, text, now)] }
}

function newComment(author: string, text: string, now: Date): Comment {
  return { id: uid('cm'), author: author.trim() || 'Someone', text: text.trim(), time: now.toISOString() }
}

export function addReply(threads: CommentThread[], threadId: string, author: string, text: string, now = new Date()): CommentThread[] {
  if (!text.trim()) return threads
  return threads.map((t) => (t.id === threadId ? { ...t, comments: [...t.comments, newComment(author, text, now)] } : t))
}

/** Resolve (or reopen) a thread; who resolved it and when are kept. */
export function setResolved(threads: CommentThread[], threadId: string, resolved: boolean, author: string, now = new Date()): CommentThread[] {
  return threads.map((t) => {
    if (t.id !== threadId) return t
    if (!resolved) {
      const { resolved: _r, resolvedBy: _b, resolvedAt: _a, ...open } = t
      return open
    }
    return { ...t, resolved: true, resolvedBy: author.trim() || 'Someone', resolvedAt: now.toISOString() }
  })
}

/** Remove one comment; a thread left with none is removed too. */
export function deleteComment(threads: CommentThread[], threadId: string, commentId: string): CommentThread[] {
  return threads
    .map((t) => (t.id === threadId ? { ...t, comments: t.comments.filter((c) => c.id !== commentId) } : t))
    .filter((t) => t.comments.length > 0)
}

export function editComment(threads: CommentThread[], threadId: string, commentId: string, text: string, now = new Date()): CommentThread[] {
  if (!text.trim()) return threads
  return threads.map((t) =>
    t.id === threadId ? { ...t, comments: t.comments.map((c) => (c.id === commentId ? { ...c, text: text.trim(), edited: now.toISOString() } : c)) } : t,
  )
}

export function threadsFor(threads: CommentThread[], target: CommentTarget): CommentThread[] {
  const k = targetKey(target)
  return threads.filter((t) => targetKey(t.target) === k)
}

/**
 * Open threads per canvas element: an element's own threads plus those on its data properties (shown on the class).
 * The model's own threads are under 'model'.
 */
export function openCounts(threads: CommentThread[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const t of threads) {
    if (t.resolved) continue
    const k = targetElement(t.target) ?? 'model'
    out.set(k, (out.get(k) ?? 0) + 1)
  }
  return out
}

/**
 * Keep threads only when they're well formed (a model file may have been edited by hand or merged): unknown entries
 * are dropped rather than breaking the app.
 */
export function cleanThreads(x: unknown): CommentThread[] {
  if (!Array.isArray(x)) return []
  return x.filter((t): t is CommentThread => {
    if (!t || typeof t !== 'object') return false
    const th = t as CommentThread
    const tg = th.target as CommentTarget | undefined
    const okTarget =
      !!tg &&
      (tg.type === 'model' ||
        (tg.type === 'element' && typeof tg.id === 'string') ||
        (tg.type === 'dataProperty' && typeof tg.classId === 'string' && typeof tg.propertyId === 'string'))
    return typeof th.id === 'string' && okTarget && Array.isArray(th.comments) && th.comments.length > 0 && th.comments.every((c) => typeof c?.text === 'string')
  })
}

/** "3 min ago", "yesterday", or a date: for showing when a comment was written. */
export function when(iso: string, now = new Date()): string {
  const t = new Date(iso)
  const s = Math.round((now.getTime() - t.getTime()) / 1000)
  if (!Number.isFinite(s)) return ''
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  if (s < 2 * 86400) return 'yesterday'
  return t.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}
