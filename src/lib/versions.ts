import { create } from 'zustand'
import type { SavedModel } from '../types'
import { uid } from './names'

/**
 * Named versions of the model, kept in this browser: "Save version…" stores a snapshot with a name and a note, and a
 * snapshot is also taken before something replaces the canvas (opening a file or a sample, importing, clearing,
 * merging). They're local on purpose: Git (or wherever the model file is shared) is the shared history; these are
 * your own save points. Download one to share it.
 */

export type Version = {
  id: string
  name: string
  note?: string
  author?: string
  /** ISO time it was saved */
  time: string
  /** taken automatically before the canvas was replaced */
  auto?: boolean
  counts: { classes: number; properties: number; individuals: number; comments: number }
  /** size of the stored snapshot, in characters (about bytes) */
  size: number
  model: SavedModel
}

export const STORAGE_KEY = 'ontology-modeler-versions'
/** at most this many named versions are kept; the oldest go first */
export const MAX_NAMED = 50
/** at most this many automatic snapshots are kept */
export const MAX_AUTO = 10
/** above this, the History dialog warns that the browser's space is filling up (browsers allow about 5 MB) */
export const WARN_SIZE = 2_500_000

/** Count what's in a model, for the version list. */
export function countModel(m: SavedModel): Version['counts'] {
  const classes = m.nodes.filter((n) => n.type === 'class').length
  const individuals = m.nodes.filter((n) => n.type === 'individual').length
  const dataProps = m.nodes.reduce((k, n) => k + (n.type === 'class' ? (n.data.dataProperties ?? []).length : 0), 0)
  const links = m.edges.filter((e) => e.data?.kind === 'objectProperty').length
  const comments = (m.comments ?? []).filter((t) => !t.resolved).length
  return { classes, properties: dataProps + links, individuals, comments }
}

export function makeVersion(model: SavedModel, opts: { name: string; note?: string; author?: string; auto?: boolean }, now = new Date()): Version {
  const v: Version = {
    id: uid('v'),
    name: opts.name.trim() || 'Untitled version',
    time: now.toISOString(),
    counts: countModel(model),
    size: 0,
    model,
  }
  if (opts.note?.trim()) v.note = opts.note.trim()
  if (opts.author?.trim()) v.author = opts.author.trim()
  if (opts.auto) v.auto = true
  v.size = JSON.stringify(v).length
  return v
}

/** true when two models have the same content (ignoring how the JSON was laid out) */
export function sameModel(a: SavedModel, b: SavedModel): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * Add a version (newest first) and drop the oldest beyond the limits: named and automatic snapshots are counted
 * separately, so automatic ones never push out a named version. Returns the list and what was dropped.
 */
export function addVersion(list: Version[], v: Version, limits = { named: MAX_NAMED, auto: MAX_AUTO }): { list: Version[]; dropped: Version[] } {
  const all = [v, ...list]
  const keep: Version[] = []
  const dropped: Version[] = []
  let named = 0
  let auto = 0
  for (const x of all) {
    const n = x.auto ? ++auto : ++named
    if (n > (x.auto ? limits.auto : limits.named)) dropped.push(x)
    else keep.push(x)
  }
  return { list: keep, dropped }
}

export function totalSize(list: Version[]): number {
  return list.reduce((k, v) => k + v.size, 0)
}

/** The latest automatic snapshot, if any. */
const latestAuto = (list: Version[]) => list.find((v) => v.auto)

// ---------- stored in the browser ----------

type Store = Pick<Storage, 'getItem' | 'setItem'>

export function readVersions(storage: Store = localStorage): Version[] {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    const x = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(x) ? x.filter((v): v is Version => !!v && typeof v === 'object' && typeof (v as Version).id === 'string' && !!(v as Version).model) : []
  } catch {
    return []
  }
}

/**
 * Store the list. When the browser is out of space, the oldest automatic snapshots are given up first; if that isn't
 * enough the save fails with a message (named versions are never dropped silently).
 */
export function writeVersions(list: Version[], storage: Store = localStorage): { list: Version[]; error?: string } {
  let current = list
  for (;;) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(current))
      return { list: current }
    } catch {
      const oldestAuto = [...current].reverse().find((v) => v.auto)
      if (!oldestAuto) {
        return {
          list: readVersions(storage),
          error: 'The browser has no room left for versions. Delete some old ones (or download them first) and try again.',
        }
      }
      current = current.filter((v) => v !== oldestAuto)
    }
  }
}

type VersionsState = { versions: Version[]; error: string | null }

/** The versions for the UI; read from the browser when first used. */
export const useVersions = create<VersionsState>(() => ({ versions: typeof localStorage === 'undefined' ? [] : readVersions(), error: null }))

function commit(list: Version[]) {
  const r = writeVersions(list)
  useVersions.setState({ versions: r.list, error: r.error ?? null })
  return !r.error
}

/** Save a named version of `model`. Returns false (and sets the error) when it couldn't be stored. */
export function saveVersion(model: SavedModel, opts: { name: string; note?: string; author?: string }): boolean {
  const { list } = addVersion(readVersions(), makeVersion(model, opts))
  return commit(list)
}

/**
 * Take an automatic snapshot before the canvas is replaced, unless the canvas is empty or it's the same as the last
 * automatic snapshot.
 */
export function autoSnapshot(model: SavedModel, label: string): void {
  if (typeof localStorage === 'undefined') return
  if (model.nodes.length === 0 && model.edges.length === 0 && !(model.comments ?? []).length) return
  const list = readVersions()
  const last = latestAuto(list)
  if (last && sameModel(last.model, model)) return
  commit(addVersion(list, makeVersion(model, { name: label, auto: true })).list)
}

export function deleteVersion(id: string): void {
  commit(readVersions().filter((v) => v.id !== id))
}

export function renameVersion(id: string, patch: { name?: string; note?: string }): void {
  commit(readVersions().map((v) => (v.id === id ? { ...v, ...patch, auto: patch.name ? undefined : v.auto } : v)))
}
