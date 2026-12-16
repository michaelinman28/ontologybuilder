import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { newStep } from '../lib/history'
import type { CommentTarget, CommentThread } from '../types'
import {
  addReply,
  deleteComment,
  describeTarget,
  isOrphan,
  newThread,
  openCounts,
  setResolved,
  targetElement,
  threadsFor,
  when,
} from '../lib/comments'

/**
 * Review comments: a section in the details panel for whatever is selected (or the model), a 💬 count on the canvas,
 * and a list of every thread. Comments are signed with a name asked for once and kept in this browser.
 */

/** Change the comments as an undo step of its own (each comment action is one step, however quick). */
function useCommitComments() {
  const set = useStore((s) => s.setComments)
  return (threads: CommentThread[]) => {
    newStep()
    set(threads)
  }
}

/** "Your name" field shown the first time someone comments. */
function AuthorField() {
  const setAuthor = useStore((s) => s.setCommentAuthor)
  const [name, setName] = useState('')
  return (
    <div className="comment-author-ask">
      <span>Your name, to sign comments with (kept in this browser only):</span>
      <div className="comment-form-row">
        <input
          value={name}
          placeholder="e.g. Ana Lopez"
          aria-label="Your name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && setAuthor(name)}
        />
        <button disabled={!name.trim()} onClick={() => setAuthor(name)}>
          OK
        </button>
      </div>
    </div>
  )
}

/** A text box with a button; Ctrl+Enter sends. */
function CommentBox({ placeholder, button, onSend }: { placeholder: string; button: string; onSend: (text: string) => void }) {
  const [text, setText] = useState('')
  const send = () => {
    if (!text.trim()) return
    onSend(text)
    setText('')
  }
  return (
    <div className="comment-box">
      <textarea
        rows={2}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            send()
          }
        }}
      />
      <button className="secondary" disabled={!text.trim()} onClick={send} title="Ctrl+Enter">
        {button}
      </button>
    </div>
  )
}

function Thread({ thread }: { thread: CommentThread }) {
  const author = useStore((s) => s.commentAuthor)
  const comments = useStore((s) => s.comments)
  const setComments = useCommitComments()
  const [replying, setReplying] = useState(false)
  return (
    <div className={`comment-thread ${thread.resolved ? 'resolved' : ''}`} data-thread={thread.id}>
      {thread.comments.map((c, i) => (
        <div key={c.id} className={`comment ${i > 0 ? 'reply' : ''}`}>
          <div className="comment-meta">
            <b>{c.author}</b> <span className="muted" title={new Date(c.time).toLocaleString()}>{when(c.time)}</span>
            {c.edited && <span className="muted"> (edited)</span>}
            {c.author === author && (
              <button className="icon comment-delete" title="Delete this comment" onClick={() => setComments(deleteComment(comments, thread.id, c.id))}>
                ×
              </button>
            )}
          </div>
          <div className="comment-text">{c.text}</div>
        </div>
      ))}
      {thread.resolved && (
        <div className="comment-resolved muted">
          ✓ Resolved{thread.resolvedBy ? ` by ${thread.resolvedBy}` : ''}
          {thread.resolvedAt ? `, ${when(thread.resolvedAt)}` : ''}
        </div>
      )}
      <div className="comment-actions">
        {!thread.resolved && author && (
          <button className="link" onClick={() => setReplying(!replying)}>
            Reply
          </button>
        )}
        {author && (
          <button className="link" onClick={() => setComments(setResolved(comments, thread.id, !thread.resolved, author))}>
            {thread.resolved ? 'Reopen' : 'Resolve'}
          </button>
        )}
      </div>
      {replying && !thread.resolved && author && (
        <CommentBox
          placeholder="Write a reply…"
          button="Reply"
          onSend={(text) => {
            setComments(addReply(useStore.getState().comments, thread.id, author, text))
            setReplying(false)
          }}
        />
      )}
    </div>
  )
}

/** Comment threads about `target`: open ones, resolved ones on request, and a box to start a new one. */
export function CommentsSection({ target, title = 'Comments' }: { target: CommentTarget; title?: string }) {
  const all = useStore((s) => s.comments)
  const author = useStore((s) => s.commentAuthor)
  const setComments = useCommitComments()
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const [showResolved, setShowResolved] = useState(false)
  const threads = useMemo(() => threadsFor(all, target), [all, target])
  const open = threads.filter((t) => !t.resolved)
  const resolved = threads.length - open.length
  const shown = showResolved ? threads : open
  return (
    <div className="comments-section">
      <h3>
        {title}
        {open.length > 0 && <span className="comment-count">{open.length}</span>}
        {resolved > 0 && (
          <button className="link comments-toggle" onClick={() => setShowResolved(!showResolved)}>
            {showResolved ? 'hide resolved' : `show ${resolved} resolved`}
          </button>
        )}
      </h3>
      {shown.map((t) => (
        <Thread key={t.id} thread={t} />
      ))}
      {author ? (
        <CommentBox
          placeholder={threads.length ? 'Start another thread…' : 'Add a comment for your reviewers…'}
          button="Comment"
          onSend={(text) => setComments([...useStore.getState().comments, newThread(target, describeTarget(target, nodes, edges) ?? '', author, text)])}
        />
      ) : (
        <AuthorField />
      )}
    </div>
  )
}

/** The comments for whatever the details panel shows: the selected element, or the model when nothing is selected. */
export function SelectionComments() {
  const id = useStore((s) => s.nodes.find((n) => n.selected)?.id ?? s.edges.find((e) => e.selected)?.id)
  const target = useMemo<CommentTarget>(() => (id ? { type: 'element', id } : { type: 'model' }), [id])
  return <CommentsSection target={target} title={id ? 'Comments' : 'Comments on the model'} />
}

/** Comments on one data property of the selected class (in its row's details). */
export function DataPropertyComments({ propertyId }: { propertyId: string }) {
  const classId = useStore((s) => s.nodes.find((n) => n.selected && n.type === 'class')?.id)
  const target = useMemo<CommentTarget | null>(() => (classId ? { type: 'dataProperty', classId, propertyId } : null), [classId, propertyId])
  return target ? <CommentsSection target={target} title="Comments on this property" /> : null
}

/** 💬 with the number of open threads on an element (its data properties included); nothing when there are none. */
export function CommentBadge({ id }: { id: string }) {
  const n = useStore((s) => openCounts(s.comments).get(id) ?? 0)
  if (!n) return null
  return (
    <span className="comment-badge" title={`${n} open comment thread${n === 1 ? '' : 's'}`}>
      💬{n > 1 ? n : ''}
    </span>
  )
}

/** Toolbar button: the number of open threads; opens the list of all comments. */
export function CommentsButton() {
  const open = useStore((s) => s.comments.filter((t) => !t.resolved).length)
  const setPanel = useStore((s) => s.setCommentsPanel)
  const panel = useStore((s) => s.commentsPanel)
  return (
    <>
      <button title="Review comments on the model and its elements" onClick={() => setPanel(true)}>
        💬 Comments{open ? ` (${open})` : ''}
      </button>
      {panel && <CommentsList onClose={() => setPanel(false)} />}
    </>
  )
}

/** Every thread in the model: click one to go to its element. Threads about deleted elements are kept and marked. */
export function CommentsList({ onClose }: { onClose: () => void }) {
  const threads = useStore((s) => s.comments)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const select = useStore((s) => s.select)
  const setComments = useCommitComments()
  const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const shown = threads.filter((t) => (filter === 'all' ? true : filter === 'open' ? !t.resolved : !!t.resolved))
  const count = (f: typeof filter) => threads.filter((t) => (f === 'all' ? true : f === 'open' ? !t.resolved : !!t.resolved)).length
  const go = (t: CommentThread) => {
    const id = targetElement(t.target)
    select(id ?? '')
    onClose()
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal comments-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Comments">
        <div className="modal-head">
          <div className="tabs">
            {(['open', 'resolved', 'all'] as const).map((f) => (
              <button key={f} className={f === filter ? 'tab active' : 'tab'} onClick={() => setFilter(f)}>
                {f === 'open' ? 'Open' : f === 'resolved' ? 'Resolved' : 'All'} ({count(f)})
              </button>
            ))}
          </div>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="modal-body comments-list">
          <p className="muted">
            Comments are saved in the model file, so everyone who opens it sees them. They aren't part of the ontology: the OWL and
            SHACL exports leave them out.
          </p>
          {shown.length === 0 && <p className="muted">{threads.length ? 'Nothing here.' : 'No comments yet. Select something and write one in its details panel.'}</p>}
          {shown.map((t) => {
            const orphan = isOrphan(t, nodes, edges)
            const about = orphan ? `${t.about || 'an element'} (deleted)` : describeTarget(t.target, nodes, edges)
            const first = t.comments[0]
            return (
              <div key={t.id} className={`comment-item ${t.resolved ? 'resolved' : ''} ${orphan ? 'orphan' : ''}`}>
                <button className="comment-item-main" disabled={orphan} onClick={() => go(t)} title={orphan ? 'Its element was deleted' : 'Go to it'}>
                  <span className="comment-about">{about}</span>
                  <span className="comment-snippet">
                    <b>{first.author}</b>: {first.text.length > 140 ? first.text.slice(0, 140) + '…' : first.text}
                  </span>
                  <span className="muted">
                    {when(first.time)}
                    {t.comments.length > 1 ? ` · ${t.comments.length - 1} repl${t.comments.length === 2 ? 'y' : 'ies'}` : ''}
                    {t.resolved ? ' · resolved' : ''}
                  </span>
                </button>
                {orphan && (
                  <button className="link" onClick={() => setComments(threads.filter((x) => x.id !== t.id))}>
                    Delete thread
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
