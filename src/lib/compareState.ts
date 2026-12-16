import { create } from 'zustand'
import type { SavedModel } from '../types'
import type { MergeConflict } from './merge'

/**
 * What the compare view and the merge dialog show. A view setting only: not saved, not part of undo.
 *
 * Compare: `left` is the older version; `right` the newer one, or null for the canvas as it is now (then the
 * canvas itself is marked: added green, changed amber, removed shown as red ghosts where they were).
 */
export type CompareState = {
  left: SavedModel
  right: SavedModel | null
  labels: { left: string; right: string }
}

/** A merge to settle: their file, and the common version if known; or conflicts a merged file came with. */
export type MergeRequest =
  | { kind: 'merge'; theirs: SavedModel; base: SavedModel | null; labels: { theirs: string; base?: string } }
  | { kind: 'conflicts'; conflicts: MergeConflict[]; label: string }

type State = {
  compare: CompareState | null
  merge: MergeRequest | null
  /** the start dialog (choose a file to compare or merge) */
  chooser: boolean
}

export const useCollab = create<State>(() => ({ compare: null, merge: null, chooser: false }))

/**
 * Compare two versions. `right` null compares `left` with the canvas. Labels name the two sides in the panel
 * ("Saved on 3 May", "Now").
 */
export function openCompare(left: SavedModel, right: SavedModel | null, labels: { left: string; right: string }) {
  useCollab.setState({ compare: { left, right, labels }, chooser: false })
}
export const closeCompare = () => useCollab.setState({ compare: null })

export function openMerge(req: MergeRequest) {
  useCollab.setState({ merge: req, chooser: false })
}
export const closeMerge = () => useCollab.setState({ merge: null })

export const openCompareChooser = (open = true) => useCollab.setState({ chooser: open })
