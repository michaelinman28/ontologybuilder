import { useMemo, useState } from 'react'
import { toSavedModel, useStore } from '../store'
import { changeLines, diffModels } from '../lib/diff'
import { mergeModels, resolveConflicts, valueText, type MergeConflict } from '../lib/merge'
import { closeMerge, type MergeRequest } from '../lib/compareState'
import { newStep } from '../lib/history'
import type { SavedModel } from '../types'

/**
 * Merge their version into the canvas: what merges cleanly is listed, and each conflict asks "mine or theirs".
 * Apply replaces the canvas with the result as one undo step. Also settles the conflicts a file came with (from the
 * Git merge driver): then the canvas already holds my side, and only the conflicts are asked.
 */
export function MergeDialog({ request }: { request: MergeRequest }) {
  const load = useStore((s) => s.load)
  // worked out once, when the dialog opens: the canvas is "mine" as it was then
  const plan = useMemo(() => {
    const ours = toSavedModel()
    if (request.kind === 'conflicts') return { ours, merged: ours, conflicts: request.conflicts, dropped: [] as string[], twoWay: false }
    const r = mergeModels(request.base, ours, request.theirs)
    return { ours, ...r, twoWay: !request.base }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request])
  const [choice, setChoice] = useState<Record<string, 'ours' | 'theirs'>>({})
  const clean = useMemo(() => changeLines(diffModels(plan.ours, plan.merged)), [plan])
  const all = (side: 'ours' | 'theirs') => setChoice(Object.fromEntries(plan.conflicts.map((c) => [c.id, side])))

  const apply = () => {
    const result: SavedModel = resolveConflicts(plan.merged, plan.conflicts, choice)
    // its own undo step, even right after an edit
    newStep()
    load(result)
    closeMerge()
  }

  const theirsName = request.kind === 'merge' ? request.labels.theirs : request.label
  return (
    <div className="modal-backdrop" onClick={closeMerge}>
      <div className="modal merge-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Merge">
        <div className="modal-head">
          <b>{request.kind === 'merge' ? `Merge ${theirsName} into the canvas` : `Settle the conflicts in ${theirsName}`}</b>
          <div>
            <button onClick={closeMerge}>Cancel</button>
            <button className="primary" onClick={apply}>
              Apply
            </button>
          </div>
        </div>
        <div className="collab-body">
          {plan.twoWay && (
            <p className="hint">
              Without the version you both started from, everything either of you has is kept, and every difference is asked about.
            </p>
          )}
          {request.kind === 'merge' && (
            <section>
              <h3>Their changes that merge cleanly ({clean.length})</h3>
              {clean.length ? (
                <ul className="merge-clean">
                  {clean.slice(0, 200).map((l, i) => (
                    <li key={i}>{l}</li>
                  ))}
                  {clean.length > 200 && <li className="muted">… and {clean.length - 200} more</li>}
                </ul>
              ) : (
                <p className="hint">None: {plan.conflicts.length ? 'only the conflicts below' : 'their version has nothing new'}.</p>
              )}
              {plan.dropped.length > 0 && <p className="hint">Links dropped because one of their ends was deleted: {plan.dropped.join(', ')}.</p>}
            </section>
          )}
          <section>
            <h3>
              Conflicts ({plan.conflicts.length})
              {plan.conflicts.length > 1 && (
                <>
                  {' '}
                  <button className="link" onClick={() => all('ours')}>
                    all mine
                  </button>{' '}
                  ·{' '}
                  <button className="link" onClick={() => all('theirs')}>
                    all theirs
                  </button>
                </>
              )}
            </h3>
            {plan.conflicts.length === 0 ? (
              <p className="hint">None: nothing was changed two ways.</p>
            ) : (
              <ul className="merge-conflicts">
                {plan.conflicts.map((c) => (
                  <ConflictRow key={c.id} c={c} value={choice[c.id] ?? 'ours'} onChange={(v) => setChoice({ ...choice, [c.id]: v })} />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

function ConflictRow({ c, value, onChange }: { c: MergeConflict; value: 'ours' | 'theirs'; onChange: (v: 'ours' | 'theirs') => void }) {
  const side = (v: unknown, other: unknown) => (c.kind === 'deleteEdit' && v === undefined ? 'deleted it' : c.kind === 'deleteEdit' && other === undefined ? 'changed it' : valueText(v))
  return (
    <li className="merge-conflict">
      <div className="merge-conflict-label">{c.label}</div>
      {c.base !== undefined && c.kind === 'edit' && <div className="hint">was {valueText(c.base)}</div>}
      <label className="check">
        <input type="radio" name={c.id} checked={value === 'ours'} onChange={() => onChange('ours')} />
        Mine: {side(c.ours, c.theirs)}
      </label>
      <label className="check">
        <input type="radio" name={c.id} checked={value === 'theirs'} onChange={() => onChange('theirs')} />
        Theirs: {side(c.theirs, c.ours)}
      </label>
    </li>
  )
}
