import { useEffect, useMemo, useRef, useState } from 'react'
import { useReactFlow, type Edge, type Node } from '@xyflow/react'
import { useStore } from '../store'
import { diffModels, kindWord, type Change, type ChangeStatus, type ModelDiff } from '../lib/diff'
import { closeCompare, openCompare, openCompareChooser, openMerge, useCollab } from '../lib/compareState'
import { parseModelFile, type ModelFile } from '../lib/modelFile'
import { MergeDialog } from './MergeDialog'
import type { SavedModel } from '../types'

/** Ids of the removed elements drawn as ghosts while comparing (never part of the model). */
export const GHOST_PREFIX = 'ghost:'
export const isGhostId = (id: string) => id.startsWith(GHOST_PREFIX)

/** A model from a file: a saved model (.json), or an OWL file read with the importer. */
export async function readModelFile(f: File): Promise<ModelFile> {
  const text = await f.text()
  if (/\.json$/i.test(f.name) && !/\.jsonld$/i.test(f.name)) return parseModelFile(text)
  if (text.trimStart().startsWith('{') && text.includes('"nodes"')) return parseModelFile(text)
  const { importOwl } = await import('../lib/importOwl')
  return importOwl(text).model
}

/** The compare being shown, and its diff (worked out again as the canvas changes, when comparing with the canvas). */
export function useCompareView(): { diff: ModelDiff | null; onCanvas: boolean; left: SavedModel | null } {
  const compare = useCollab((s) => s.compare)
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const onCanvas = !!compare && !compare.right
  const right = compare?.right ?? null
  const diff = useMemo(() => {
    if (!compare) return null
    return diffModels(compare.left, right ?? { version: 1, meta, nodes, edges })
    // the canvas only matters when it is one of the two sides
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, right, ...(onCanvas ? [meta, nodes, edges] : [])])
  return { diff, onCanvas, left: compare?.left ?? null }
}

/**
 * The canvas while comparing with it: added elements green, changed amber, and what was removed drawn where it was,
 * as a red dashed ghost. Worked out when drawing, like the focus view: nothing here is saved or undone.
 */
export function decorateForCompare<N extends Node, E extends Edge>(nodes: N[], edges: E[], view: ReturnType<typeof useCompareView>): { nodes: N[]; edges: E[] } {
  const { diff, onCanvas, left } = view
  if (!diff || !onCanvas || !left) return { nodes, edges }
  const status = new Map<string, ChangeStatus>()
  const removedNodes = new Set<string>()
  const removedEdges = new Set<string>()
  for (const c of diff.changes) {
    if (c.rightId) status.set(c.rightId, c.status)
    if (c.status === 'removed' && c.leftId) (c.key.startsWith('node') ? removedNodes : removedEdges).add(c.leftId)
  }
  const mark = <T extends { id: string; className?: string }>(x: T): T => {
    const s = status.get(x.id)
    return s ? { ...x, className: `${x.className ?? ''} cmp-${s}`.trim() } : x
  }
  const ghostNodes = left.nodes
    .filter((n) => removedNodes.has(n.id))
    .map((n) => ({ ...n, id: GHOST_PREFIX + n.id, className: 'cmp-removed', selected: false, draggable: false, selectable: false, connectable: false, deletable: false, focusable: false }) as unknown as N)
  const end = (id: string) => (removedNodes.has(id) ? GHOST_PREFIX + id : diff.matched[id])
  const ghostEdges = left.edges
    .filter((e) => removedEdges.has(e.id) && end(e.source) && end(e.target))
    .map((e) => ({ ...e, id: GHOST_PREFIX + e.id, source: end(e.source), target: end(e.target), className: 'cmp-removed', selected: false, selectable: false, deletable: false, focusable: false, reconnectable: false }) as unknown as E)
  return { nodes: [...ghostNodes, ...nodes.map(mark)], edges: [...ghostEdges, ...edges.map(mark)] }
}

const STATUS_WORD: Record<ChangeStatus, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' }

/** The list of changes beside the canvas while comparing, with filters and the way out. */
export function ComparePanel() {
  const compare = useCollab((s) => s.compare)
  const view = useCompareView()
  const select = useStore((s) => s.select)
  const rf = useReactFlow()
  const [show, setShow] = useState<Record<ChangeStatus, boolean>>({ added: true, removed: true, changed: true })
  const active = !!compare
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal-backdrop:not(.hidden)')) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      closeCompare()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active])
  if (!compare || !view.diff) return null
  const { diff, onCanvas } = view
  const shown = diff.changes.filter((c) => show[c.status])

  const centre = (id: string) => {
    const n = rf.getNode(id)
    if (n) {
      const w = n.measured?.width ?? 180
      const h = n.measured?.height ?? 80
      void rf.setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: Math.max(rf.getZoom(), 0.9), duration: 300 })
      return
    }
    const e = rf.getEdge(id)
    const s = e && rf.getNode(e.source)
    const t = e && rf.getNode(e.target)
    if (s && t) void rf.setCenter((s.position.x + t.position.x) / 2 + 90, (s.position.y + t.position.y) / 2 + 40, { zoom: Math.max(rf.getZoom(), 0.8), duration: 300 })
  }
  const go = (c: Change) => {
    if (!onCanvas) return
    if (c.rightId) {
      select(c.rightId)
      centre(c.rightId)
    } else if (c.leftId) centre(GHOST_PREFIX + c.leftId)
  }

  return (
    <div className="compare-panel" role="region" aria-label="Changes">
      <div className="compare-head">
        <div>
          <b>Comparing</b> {compare.labels.left} <span className="muted-inline">→</span> {compare.labels.right}
        </div>
        <button className="secondary small" onClick={closeCompare} title="Back to the model as it is (Esc)">
          Exit compare
        </button>
      </div>
      <div className="compare-filters">
        {(['added', 'removed', 'changed'] as ChangeStatus[]).map((s) => (
          <label key={s} className={`cmp-chip cmp-chip-${s}`}>
            <input type="checkbox" checked={show[s]} onChange={(e) => setShow({ ...show, [s]: e.target.checked })} />
            {STATUS_WORD[s]} {diff.counts[s]}
          </label>
        ))}
        {diff.counts.moved > 0 && <span className="muted-inline" title="Elements that only moved on the canvas">{diff.counts.moved} moved</span>}
      </div>
      {!onCanvas && <p className="hint">Neither version is the canvas, so nothing is marked on it.</p>}
      {diff.changes.length === 0 ? (
        <p className="hint">No differences{diff.counts.moved ? ' apart from where things are on the canvas' : ''}.</p>
      ) : (
        <ul className="compare-list">
          {shown.map((c) => (
            <li key={c.key} className={`cmp-item cmp-item-${c.status}`}>
              <button className="link" onClick={() => go(c)} disabled={!onCanvas} title={onCanvas ? 'Show it on the canvas' : undefined}>
                <span className={`cmp-badge cmp-badge-${c.status}`}>{STATUS_WORD[c.status]}</span> {kindWord(c.kind)} <b>{c.name}</b>
              </button>
              {c.details.length > 0 && (
                <ul className="cmp-details">
                  {c.details.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Choose a file to compare with the canvas, or to merge into it. */
function CompareChooser() {
  const [error, setError] = useState('')
  const [theirs, setTheirs] = useState<{ model: ModelFile; name: string } | null>(null)
  const [base, setBase] = useState<{ model: ModelFile; name: string } | null>(null)
  const compareRef = useRef<HTMLInputElement>(null)
  const meta = useStore((s) => s.meta)
  const read = async (f: File | undefined, then: (m: ModelFile, name: string) => void) => {
    if (!f) return
    setError('')
    try {
      then(await readModelFile(f), f.name)
    } catch (err) {
      setError(`Couldn't read ${f.name}: ${(err as Error).message}`)
    }
  }
  const accept = '.json,.ttl,.owl,.rdf,.xml,.nt,.jsonld,application/json'
  return (
    <div className="modal-backdrop" onClick={() => openCompareChooser(false)}>
      <div className="modal collab-chooser" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Compare or merge">
        <div className="modal-head">
          <b>Compare or merge</b>
          <button onClick={() => openCompareChooser(false)}>Close</button>
        </div>
        <div className="collab-body">
          <section>
            <h3>Compare with another version</h3>
            <p className="hint">
              See what's different between the canvas and another version of {meta.name || 'the model'}: an older save, a colleague's copy
              or an OWL file. Added elements are marked green, changed ones amber, and removed ones are drawn as red ghosts.
            </p>
            <button className="primary" onClick={() => compareRef.current?.click()}>
              Choose a file to compare…
            </button>
            <input
              ref={compareRef}
              type="file"
              accept={accept}
              hidden
              aria-label="File to compare with"
              onChange={(e) => read(e.target.files?.[0], (m, name) => openCompare(m, null, { left: name, right: 'the canvas' }))}
            />
          </section>
          <section>
            <h3>Merge in someone else's version</h3>
            <p className="hint">
              Bring their changes into the canvas. If you have the version you both started from, give it too: then the merge can tell who
              changed what, and only asks where you both changed the same thing.
            </p>
            <label className="field">
              <span>Their version</span>
              <input type="file" accept={accept} aria-label="Their version" onChange={(e) => read(e.target.files?.[0], (model, name) => setTheirs({ model, name }))} />
            </label>
            <label className="field">
              <span>The version you both started from (optional)</span>
              <input type="file" accept={accept} aria-label="Common version" onChange={(e) => read(e.target.files?.[0], (model, name) => setBase({ model, name }))} />
            </label>
            <button
              className="primary"
              disabled={!theirs}
              onClick={() => theirs && openMerge({ kind: 'merge', theirs: theirs.model, base: base?.model ?? null, labels: { theirs: theirs.name, base: base?.name } })}
            >
              Merge…
            </button>
          </section>
          {error && <div className="import-error">{error}</div>}
        </div>
      </div>
    </div>
  )
}

/** The compare/merge dialogs (mounted once, in the toolbar). */
export function CollabDialogs() {
  const chooser = useCollab((s) => s.chooser)
  const merge = useCollab((s) => s.merge)
  return (
    <>
      {chooser && <CompareChooser />}
      {merge && <MergeDialog request={merge} />}
    </>
  )
}
