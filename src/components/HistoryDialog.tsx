import { useState } from 'react'
import { toSavedModel, useStore } from '../store'
import { toLocalName } from '../lib/names'
import { newStep } from '../lib/history'
import { when } from '../lib/comments'
import { deleteVersion, renameVersion, saveVersion, totalSize, useVersions, WARN_SIZE, type Version } from '../lib/versions'
import { openCompare } from '../lib/compareState'

/**
 * History: named versions of the model kept in this browser. Save one with a name and a note; restore one (one undo
 * step), compare it with the canvas, download it as a file or delete it. Snapshots taken automatically before the
 * canvas was replaced are listed too.
 */

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)

/** Toolbar button for the History dialog. */
export function HistoryButton() {
  const open = useStore((s) => s.historyDialog)
  const setOpen = useStore((s) => s.setHistoryDialog)
  return (
    <>
      <button title="Save a named version of the model, or go back to an earlier one" onClick={() => setOpen(true)}>
        History…
      </button>
      {open && <HistoryDialog onClose={() => setOpen(false)} />}
    </>
  )
}

export function HistoryDialog({ onClose }: { onClose: () => void }) {
  const versions = useVersions((s) => s.versions)
  const error = useVersions((s) => s.error)
  const author = useStore((s) => s.commentAuthor)
  const modelName = useStore((s) => s.meta.name)
  const [name, setName] = useState('')
  const [note, setNote] = useState('')
  const [saved, setSaved] = useState<string | null>(null)
  const size = totalSize(versions)

  const save = () => {
    const n = name.trim() || `Version of ${new Date().toLocaleString()}`
    if (saveVersion(toSavedModel(), { name: n, note, author })) {
      setSaved(n)
      setName('')
      setNote('')
    }
  }
  const restore = (v: Version) => {
    if (!confirm(`Replace the canvas with “${v.name}”? (You can undo this, and the canvas as it is now is kept in the history.)`)) return
    newStep()
    useStore.getState().load(v.model, `Before restoring “${v.name}”`)
    onClose()
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal history-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="History">
        <div className="modal-head">
          <b>History</b>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="history-body">
          <div className="history-save">
            <div className="history-save-row">
              <input value={name} placeholder="Version name, e.g. Reviewed with clinicians" aria-label="Version name" onChange={(e) => setName(e.target.value)} />
              <button className="primary" onClick={save}>
                Save version
              </button>
            </div>
            <textarea rows={2} value={note} placeholder="What changed? (optional)" aria-label="What changed" onChange={(e) => setNote(e.target.value)} />
            {saved && <div className="history-saved">✓ Saved “{saved}”.</div>}
            <p className="muted">
              Versions are kept in this browser, as your own save points. To share one, download it; to share the history, keep the model file
              in Git or a shared folder.
            </p>
          </div>
          {error && <div className="import-error">{error}</div>}
          {size > WARN_SIZE && (
            <div className="history-warning">
              The versions take {kb(size)} of the browser's space (about 5 MB in all). Download the ones you want to keep and delete some.
            </div>
          )}
          {versions.length === 0 && <p className="muted">No versions yet.</p>}
          <ul className="version-list">
            {versions.map((v) => (
              <li key={v.id} className={`version ${v.auto ? 'auto' : ''}`}>
                <div className="version-main">
                  <div>
                    <b className="version-name">{v.name}</b>
                    {v.auto && <span className="version-tag" title="Taken automatically before the canvas was replaced">automatic</span>}
                  </div>
                  {v.note && <div className="version-note">{v.note}</div>}
                  <div className="muted version-meta">
                    {when(v.time)}
                    {v.author ? ` · ${v.author}` : ''} · {v.model.meta.name || 'Untitled'} · {v.counts.classes} classes, {v.counts.properties} properties,{' '}
                    {v.counts.individuals} individuals
                    {v.counts.comments ? `, ${v.counts.comments} open comments` : ''} · {kb(v.size)}
                  </div>
                </div>
                <div className="version-actions">
                  <button onClick={() => restore(v)} title="Put this version on the canvas (one undo step)">
                    Restore
                  </button>
                  <button
                    onClick={() => {
                      // compared with the canvas itself: what changed since is marked on it
                      openCompare(v.model, null, { left: v.name, right: 'now' })
                      onClose()
                    }}
                    title="See what changed between this version and the canvas"
                  >
                    Compare with now
                  </button>
                  <button
                    onClick={() => download(`${toLocalName(v.model.meta.name || modelName || 'model', false)}-${toLocalName(v.name, false) || 'version'}.json`, JSON.stringify(v.model, null, 2))}
                    title="Download this version as a model file"
                  >
                    Download
                  </button>
                  {v.auto && (
                    <button className="link" onClick={() => renameVersion(v.id, { name: v.name.replace(/^Before /, 'Kept: ') })} title="Keep it as a named version">
                      Keep
                    </button>
                  )}
                  <button className="link danger" onClick={() => confirm(`Delete “${v.name}”? This can't be undone.`) && deleteVersion(v.id)}>
                    Delete
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
