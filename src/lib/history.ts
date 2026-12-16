import { create } from 'zustand'
import { useStore } from '../store'
import type { AppEdge, AppNode, CommentThread, OntologyMeta } from '../types'

/**
 * Undo / redo for the model (meta, nodes, edges). Watches the main store: every change to the model —
 * not to selection, measuring or dragging flags — records the state before it. Changes that follow each
 * other quickly (typing a name, dragging a node) are grouped into one step.
 */

type Snapshot = { meta: OntologyMeta; nodes: AppNode[]; edges: AppEdge[]; comments: CommentThread[] }

const LIMIT = 100
/** changes closer together than this are one undo step */
const GROUP_MS = 700

type HistoryState = { past: Snapshot[]; future: Snapshot[] }
export const useHistory = create<HistoryState>(() => ({ past: [], future: [] }))

let applying = false
let lastRecord = 0

const clean = <T extends AppNode | AppEdge>(xs: T[]): T[] =>
  xs.map((x) => (x.selected || (x as AppNode).dragging ? ({ ...x, selected: false, dragging: false } as T) : x))

const snapshot = (s: Snapshot): Snapshot => ({ meta: s.meta, nodes: clean(s.nodes), edges: clean(s.edges), comments: s.comments })

/** true when the model content differs (ignores selection, measured size and drag flags) */
function modelChanged(a: Snapshot, b: Snapshot): boolean {
  // review comments are part of the model's undo history
  if (a.comments !== b.comments) return true
  if (a.meta !== b.meta) {
    // switching the display language is a view setting, not an edit
    const { displayLang: _a, ...ma } = a.meta
    const { displayLang: _b, ...mb } = b.meta
    if (JSON.stringify(ma) !== JSON.stringify(mb)) return true
  }
  if (a.nodes.length !== b.nodes.length || a.edges.length !== b.edges.length) return true
  for (let i = 0; i < a.nodes.length; i++) {
    const x = a.nodes[i]
    const y = b.nodes[i]
    if (x === y) continue
    if (x.id !== y.id || x.data !== y.data || x.type !== y.type) return true
    if (x.position.x !== y.position.x || x.position.y !== y.position.y) return true
  }
  for (let i = 0; i < a.edges.length; i++) {
    const x = a.edges[i]
    const y = b.edges[i]
    if (x === y) continue
    if (x.id !== y.id || x.data !== y.data || x.source !== y.source || x.target !== y.target) return true
    if (x.sourceHandle !== y.sourceHandle || x.targetHandle !== y.targetHandle) return true
  }
  return false
}

useStore.subscribe((state, prev) => {
  if (applying) return
  if (!modelChanged(prev, state)) return
  const now = Date.now()
  const grouped = now - lastRecord < GROUP_MS
  lastRecord = now
  useHistory.setState((h) => ({
    // the first change of a burst saves the state before the burst; later ones in the burst don't
    past: grouped && h.past.length ? h.past : [...h.past, snapshot(prev)].slice(-LIMIT),
    future: [],
  }))
})

function apply(s: Snapshot) {
  applying = true
  useStore.setState({ meta: s.meta, nodes: s.nodes, edges: s.edges, comments: s.comments })
  applying = false
  lastRecord = 0
}

/** Make the next change an undo step of its own, however soon it follows the last one (a comment, a restore). */
export function newStep() {
  lastRecord = 0
}

/** Make the next change part of the current undo step (e.g. laying out a model that was just loaded). */
export function continueStep() {
  lastRecord = Date.now()
}

export function undo() {
  const { past, future } = useHistory.getState()
  const prev = past.at(-1)
  if (!prev) return
  const cur = snapshot(useStore.getState())
  useHistory.setState({ past: past.slice(0, -1), future: [cur, ...future] })
  apply(prev)
}

export function redo() {
  const { past, future } = useHistory.getState()
  const next = future[0]
  if (!next) return
  const cur = snapshot(useStore.getState())
  useHistory.setState({ past: [...past, cur].slice(-LIMIT), future: future.slice(1) })
  apply(next)
}

/** Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z — except while typing in a field, where the browser's own text undo applies. */
export function installUndoKeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault()
      undo()
    } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault()
      redo()
    }
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}
