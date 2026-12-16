import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useStore } from '../store'
import { toTurtle } from '../lib/turtle'
import { dataProblemTip, explanationTips, REASONER_HELP, type Fix } from '../lib/fixTips'
import { uid } from '../lib/names'
import { acceptable, explain, HOSTED, iriIndex, MANCHESTER_HELP, ReasonerUnavailable, type Acceptable, type DataProblem, type Question, type Statement } from '../lib/reasoner'

/** The toolbar button: runs HermiT on the current model. */
/**
 * ⚙ Reason, from the toolbar or the ⋯ menu: the results (or why it couldn't run) show in the model's details, so
 * those are opened, also where the panel is hidden (iPad portrait, phones).
 */
export function reasonFromToolbar() {
  const { select, setInspectorCollapsed, reason } = useStore.getState()
  select('')
  setInspectorCollapsed(false)
  void reason()
}

export function ReasonButton() {
  const reasoning = useStore((s) => s.reasoning)
  return (
    <button
      className="reason-btn"
      disabled={reasoning}
      title="Run the HermiT OWL reasoner: finds what follows from the model (classes of individuals, hidden subclasses, chain facts) and whether anything contradicts itself"
      onClick={reasonFromToolbar}
    >
      {reasoning ? 'Reasoning…' : '⚙ Reason'}
    </button>
  )
}

/** True when the model changed since the reasoner last ran (checked a moment after edits stop). */
function useStale(): boolean {
  const inference = useStore((s) => s.inference)
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!inference) return setStale(false)
    const t = setTimeout(() => setStale(toTurtle(meta, nodes, edges) !== inference.turtle), 400)
    return () => clearTimeout(t)
  }, [inference, meta, nodes, edges])
  return stale
}

const label = (id: string) => useStore.getState().nodes.find((n) => n.id === id)?.data.label ?? '?'

function Name({ id }: { id: string }) {
  const select = useStore((s) => s.select)
  return (
    <button className="link" onClick={() => select(id)}>
      {label(id)}
    </button>
  )
}

/** The model panel's Reasoner section: run status and everything that was inferred. */
export function ReasonerSection() {
  const inference = useStore((s) => s.inference)
  const error = useStore((s) => s.reasonError)
  const reasoning = useStore((s) => s.reasoning)
  const showInferred = useStore((s) => s.showInferred)
  const setShowInferred = useStore((s) => s.setShowInferred)
  const reason = useStore((s) => s.reason)
  const clear = useStore((s) => s.clearInference)
  const stale = useStale()

  return (
    <div className="reasoner">
      <h3>Reasoner</h3>
      {!inference && !error && (
        <p className="muted">
          <b>⚙ Reason</b> runs HermiT, a complete OWL 2 DL reasoner, on the model: it finds the classes individuals
          belong to, subclasses that follow from definitions, facts implied by chains and inverses, and contradictions.
        </p>
      )}
      <AutoReasonSwitch />
      {error && (
        <div className="field-msg error">
          {error.message}
          {error.unavailable && !HOSTED && (
            <>
              {' '}
              Start it in a terminal, in the project folder: <code>npm run reasoner</code> (Java 17 or later; the first start builds it).
            </>
          )}
          {error.unavailable && HOSTED && (
            <>
              {' '}
              To reason, run the app on your computer: see{' '}
              <a href="https://github.com/michaelinman28/ontologybuilder#reasoning-hermit" target="_blank" rel="noreferrer">
                Reasoning in the README
              </a>
              . Everything else, SHACL checks included, works here.
            </>
          )}
          {error.autoOff && ' Reason after each edit was turned off; turn it on again once the service is running.'}
        </div>
      )}
      {inference && (
        <>
          {stale && !reasoning && (
            <div className="field-msg warning">
              The model changed since this ran.{' '}
              <button className="link" disabled={reasoning} onClick={() => void reason()}>
                Run again
              </button>
            </div>
          )}
          <p className="muted">
            {inference.reasoner}, {inference.elapsedMs} ms.{' '}
            <button className="link" onClick={clear}>
              Clear
            </button>
          </p>
          {!inference.consistent ? (
            <div className="inconsistent">
              <div className="field-msg error">
                <b>The ontology is inconsistent.</b> {REASONER_HELP.inconsistent}
              </div>
              <Why question={{ kind: 'inconsistent' }} open label="Which statements?" />
            </div>
          ) : (
            <Results />
          )}
          {inference.notes.map((n, i) => (
            <div key={i} className="field-msg warning">
              {n}
            </div>
          ))}
          {inference.consistent && (
            <label className="check">
              <input type="checkbox" checked={showInferred} onChange={(e) => setShowInferred(e.target.checked)} />
              Show inferred links on the canvas
            </label>
          )}
        </>
      )}
    </div>
  )
}

function Results() {
  const inf = useStore((s) => s.inference)!
  const nothing = !inf.unsatisfiable.length && !inf.subClassOf.length && !inf.equivalent.length && !inf.types.length && !inf.facts.length
  if (nothing) return <p className="ok">Consistent. Nothing follows beyond what the model states.</p>
  return (
    <>
      <p className="ok">
        Consistent.{' '}
        {acceptable(inf).length > 1 && (
          <AcceptButton items={acceptable(inf)} label={`Accept all ${acceptable(inf).length}`} title="State every inference below in the model (one undo step)" />
        )}
      </p>
      <p className="muted group-help">{REASONER_HELP.inferred}</p>
      {inf.unsatisfiable.length > 0 && (
        <Group title="Classes that can have no members" tone="error">
          <li className="group-help muted">{REASONER_HELP.unsatisfiable}</li>
          {inf.unsatisfiable.map((c) => (
            <Item key={c} question={{ kind: 'unsatisfiable', cls: iriFor(c) }}>
              <Name id={c} /> <span className="muted">— its conditions contradict each other</span>
            </Item>
          ))}
        </Group>
      )}
      {inf.types.length > 0 && (
        <Group title="Individuals' classes" accept={inf.types.map((t) => ({ kind: 'type', individual: t.individual, cls: t.cls }))}>
          {inf.types.map((t) => (
            <Item key={t.individual + t.cls} question={t.why} accept={{ kind: 'type', individual: t.individual, cls: t.cls }}>
              <Name id={t.individual} /> is a <Name id={t.cls} />
            </Item>
          ))}
        </Group>
      )}
      {inf.subClassOf.length > 0 && (
        <Group title="Subclasses" accept={inf.subClassOf.map((x) => ({ kind: 'subClassOf', sub: x.sub, sup: x.sup }))}>
          {inf.subClassOf.map((s) => (
            <Item key={s.sub + s.sup} question={s.why} accept={{ kind: 'subClassOf', sub: s.sub, sup: s.sup }}>
              every <Name id={s.sub} /> is a <Name id={s.sup} />
            </Item>
          ))}
        </Group>
      )}
      {inf.equivalent.length > 0 && (
        <Group title="Classes that are the same">
          {inf.equivalent.map((g) => (
            <Item key={g.classes.join()} question={g.why}>
              {g.classes.map((c, i) => (
                <Fragment key={c}>
                  {i > 0 && ' ≡ '}
                  <Name id={c} />
                </Fragment>
              ))}
            </Item>
          ))}
        </Group>
      )}
      {inf.facts.length > 0 && (
        <Group title="Facts" accept={inf.facts.map((f) => ({ kind: 'fact', subject: f.subject, property: f.property, object: f.object }))}>
          {inf.facts.map((f) => (
            <Item key={f.subject + f.property + f.object} question={f.why} accept={{ kind: 'fact', subject: f.subject, property: f.property, object: f.object }}>
              <Name id={f.subject} /> <i>{f.property}</i> <Name id={f.object} />
            </Item>
          ))}
        </Group>
      )}
      {inf.unknown > 0 && <p className="muted">{inf.unknown} inference(s) about things not on the canvas are not shown.</p>}
    </>
  )
}

function iriFor(id: string): string {
  const { meta, nodes } = useStore.getState()
  return iriIndex(meta, nodes).iri(id) ?? ''
}

function Group({ title, tone, accept, children }: { title: string; tone?: 'error'; accept?: Acceptable[]; children: ReactNode }) {
  return (
    <div className={`inf-group ${tone ?? ''}`}>
      <h4>
        {title}
        {accept && accept.length > 1 && <AcceptButton items={accept} label="Accept all" title="State all of these in the model (one undo step)" />}
      </h4>
      <ul>{children}</ul>
    </div>
  )
}

function Item({ question, accept, children }: { question: Question; accept?: Acceptable; children: ReactNode }) {
  return (
    <li className="inf-item">
      <span>{children}</span>
      {accept && <AcceptButton items={[accept]} label="Accept" title="State this in the model: adds the link to the canvas (Ctrl+Z undoes it)" />}
      <Why question={question} />
    </li>
  )
}

/** States inferences in the model: they become instance-of, subclass or fact links. */
function AcceptButton({ items, label, title }: { items: Acceptable[]; label: string; title: string }) {
  const accept = useStore((s) => s.acceptInferences)
  return (
    <button className="link accept-btn" title={title} onClick={() => accept(items)}>
      {label}
    </button>
  )
}

/** Reasoning after each edit (it needs the service; it turns itself off when the service isn't there). */
function AutoReasonSwitch() {
  const on = useStore((s) => s.autoReason)
  const set = useStore((s) => s.setAutoReason)
  return (
    <label className="check" title="Run the reasoner a moment after each change, so its results and the data check stay current">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      Reason after each edit
    </label>
  )
}

/** "Why?": asks the reasoner for justifications and shows them; statements link to their elements. */
export function Why({ question, open: startOpen = false, label: text = 'Why?' }: { question: Question; open?: boolean; label?: string }) {
  const turtle = useStore((s) => s.inference?.turtle)
  const [open, setOpen] = useState(startOpen)
  const [state, setState] = useState<{ loading: boolean; error?: string; explanations?: Statement[][] }>({ loading: false })
  const key = JSON.stringify(question)
  useEffect(() => {
    if (!open || !turtle || state.explanations || state.loading || state.error) return
    setState({ loading: true })
    explain(turtle, question).then(
      (explanations) => setState({ loading: false, explanations }),
      (e) =>
        setState({
          loading: false,
          error: e instanceof ReasonerUnavailable ? (HOSTED ? e.message : 'The reasoner service stopped. Start it with npm run reasoner.') : String(e instanceof Error ? e.message : e),
        }),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, turtle, key])
  return (
    <span className="why">
      {!startOpen && (
        <button className="link why-btn" onClick={() => setOpen(!open)} title="Show the statements this follows from">
          {open ? 'Hide' : text}
        </button>
      )}
      {open && (
        <div className="explanations">
          {state.loading && <span className="muted">Finding the reasons…</span>}
          {state.error && <span className="field-msg error">{state.error}</span>}
          {state.explanations?.length === 0 && <span className="muted">No explanation found.</span>}
          {state.explanations?.map((ex, i) => (
            <div key={i} className="explanation">
              {state.explanations!.length > 1 && <div className="muted">Reason {i + 1} of {state.explanations!.length}{i === 0 && ' (each is enough on its own)'}</div>}
              <ul>
                {ex.map((st, k) => (
                  <li key={k}>
                    <StatementText s={st} />
                  </li>
                ))}
              </ul>
              <ul className="tips">
                {explanationTips(ex, question.kind).map((t, k) => (
                  <li key={k}>{t}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </span>
  )
}

/** A Manchester-syntax statement with each named element clickable and keywords explained on hover. */
function StatementText({ s }: { s: Statement }) {
  const select = useStore((st) => st.select)
  const meta = useStore((st) => st.meta)
  const nodes = useStore((st) => st.nodes)
  const edges = useStore((st) => st.edges)
  const idx = useMemo(() => iriIndex(meta, nodes), [meta, nodes])
  const targets = useMemo(() => {
    const m = new Map<string, string>()
    for (const iri of s.iris) {
      const local = iri.slice(iri.lastIndexOf('#') + 1)
      const node = idx.node(iri)
      const edge = node ? undefined : edges.find((e) => e.data?.kind === 'objectProperty' && idx.propertyIri(e.data.label) === iri)?.id
      const owner = node ?? edge ?? nodes.find((n) => n.type === 'class' && n.data.dataProperties.some((p) => idx.propertyIri(p.name) === iri))?.id
      if (owner) m.set(local, owner)
    }
    return m
  }, [s, idx, edges, nodes])
  const parts = s.text.split(/(\s+|[(),])/)
  return (
    <span className="statement">
      {parts.map((w, i) => {
        const id = targets.get(w)
        if (id) {
          return (
            <button key={i} className="link" onClick={() => select(id)}>
              {w}
            </button>
          )
        }
        const help = MANCHESTER_HELP[w]
        return help ? (
          <abbr key={i} title={help}>
            {w}
          </abbr>
        ) : (
          <Fragment key={i}>{w}</Fragment>
        )
      })}
    </span>
  )
}

/** A class panel's "Inferred" section. */
export function ClassInferences({ id }: { id: string }) {
  const inf = useStore((s) => s.inference)
  if (!inf?.consistent) return null
  const unsat = inf.unsatisfiable.includes(id)
  const supers = inf.subClassOf.filter((s) => s.sub === id)
  const subs = inf.subClassOf.filter((s) => s.sup === id)
  const equiv = inf.equivalent.filter((g) => g.classes.includes(id))
  const members = inf.types.filter((t) => t.cls === id)
  if (!unsat && !supers.length && !subs.length && !equiv.length && !members.length) return null
  return (
    <div className="reasoner inferred-section">
      <h3>Inferred by the reasoner</h3>
      {unsat && (
        <div className="field-msg error">
          Nothing can be a member of this class: its conditions contradict each other.{' '}
          <Why question={{ kind: 'unsatisfiable', cls: iriFor(id) }} />
        </div>
      )}
      <ul>
        {supers.map((s) => (
          <Item key={s.sup} question={s.why}>
            is a kind of <Name id={s.sup} />
          </Item>
        ))}
        {subs.map((s) => (
          <Item key={s.sub} question={s.why}>
            <Name id={s.sub} /> is a kind of it
          </Item>
        ))}
        {equiv.map((g) => (
          <Item key={g.classes.join()} question={g.why}>
            the same as {g.classes.filter((c) => c !== id).map((c) => <Name key={c} id={c} />)}
          </Item>
        ))}
        {members.map((t) => (
          <Item key={t.individual} question={t.why}>
            <Name id={t.individual} /> is a member
          </Item>
        ))}
      </ul>
    </div>
  )
}

/** An individual panel's "Inferred" section. */
export function IndividualInferences({ id }: { id: string }) {
  const inf = useStore((s) => s.inference)
  if (!inf?.consistent) return null
  const types = inf.types.filter((t) => t.individual === id)
  const out = inf.facts.filter((f) => f.subject === id)
  const incoming = inf.facts.filter((f) => f.object === id && f.subject !== id)
  if (!types.length && !out.length && !incoming.length) return null
  return (
    <div className="reasoner inferred-section">
      <h3>Inferred by the reasoner</h3>
      <ul>
        {types.map((t) => (
          <Item key={t.cls} question={t.why} accept={{ kind: 'type', individual: t.individual, cls: t.cls }}>
            is a <Name id={t.cls} />
          </Item>
        ))}
        {out.map((f) => (
          <Item key={f.property + f.object} question={f.why} accept={{ kind: 'fact', subject: f.subject, property: f.property, object: f.object }}>
            <i>{f.property}</i> <Name id={f.object} />
          </Item>
        ))}
        {incoming.map((f) => (
          <Item key={f.subject + f.property} question={f.why} accept={{ kind: 'fact', subject: f.subject, property: f.property, object: f.object }}>
            <Name id={f.subject} /> <i>{f.property}</i> this
          </Item>
        ))}
      </ul>
    </div>
  )
}

// ---------- SHACL data checks ----------

function ProblemText({ p, open = false }: { p: DataProblem; open?: boolean }) {
  return (
    <>
      {p.property && <code>{p.inverse ? `(${p.property} of)` : p.property}</code>}
      {(p.valueNode || p.value) && (
        <span className="muted">
          {' '}
          = {p.valueNode ? <Name id={p.valueNode} /> : <q>{p.value}</q>}
        </span>
      )}
      <div className="problem-msg">{p.message}</div>
      <FixTip p={p} open={open} />
    </>
  )
}

/** What a problem means and how to fix it, with one-click fixes where the change is clear. */
function FixTip({ p, open: startOpen }: { p: DataProblem; open: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const tip = useMemo(() => (open ? dataProblemTip(p, { nodes, edges }) : null), [open, p, nodes, edges])
  if (!open || !tip) {
    return (
      <button className="link why-btn" onClick={() => setOpen(true)}>
        How to fix?
      </button>
    )
  }
  return (
    <div className="fix-tip">
      {tip.text}
      {tip.fixes.length > 0 && (
        <div className="fixes">
          {tip.fixes.map((f, i) => (
            <button key={i} className={f.kind === 'select' ? 'link' : 'fix-btn'} onClick={() => applyFix(f)}>
              {f.label}
            </button>
          ))}
        </div>
      )}
      {!startOpen && (
        <button className="link why-btn" onClick={() => setOpen(false)}>
          Hide
        </button>
      )}
    </div>
  )
}

/** Carry out a one-click fix (it can be undone like any edit). */
export function applyFix(f: Fix) {
  const s = useStore.getState()
  switch (f.kind) {
    case 'addValue': {
      const ind = s.nodes.find((n) => n.id === f.individual)
      if (ind?.type !== 'individual') return
      s.updateIndividual(ind.id, { values: [...ind.data.values, { id: uid('pv'), property: f.property, value: '' }] })
      // its panel opens with the new, empty value at the end of Data values
      s.select(ind.id)
      return
    }
    case 'makeOptional':
    case 'allowMany': {
      const cls = s.nodes.find((n) => n.id === f.cls)
      if (cls?.type !== 'class') return
      s.updateClass(cls.id, {
        dataProperties: cls.data.dataProperties.map((dp) => (dp.id !== f.propId ? dp : f.kind === 'makeOptional' ? { ...dp, required: false } : { ...dp, multiple: true, key: false })),
      })
      return
    }
    case 'addEnumValue': {
      const en = s.nodes.find((n) => n.id === f.enumId)
      if (en?.type !== 'enum' || en.data.values.includes(f.value)) return
      s.updateEnum(en.id, { values: [...en.data.values, f.value] })
      return
    }
    case 'select':
      s.select(f.id)
  }
}

/** The model panel's section: the individuals checked with SHACL against the model's rules, as you edit. */
export function DataCheckSection() {
  const check = useStore((s) => s.dataCheck)
  const error = useStore((s) => s.dataCheckError)
  const checking = useStore((s) => s.checkingData)
  const hasIndividuals = useStore((s) => s.nodes.some((n) => n.type === 'individual'))

  // grouped by individual
  const groups = useMemo(() => {
    const out = new Map<string, DataProblem[]>()
    for (const p of check?.problems ?? []) {
      const k = p.node ?? p.focus
      out.set(k, [...(out.get(k) ?? []), p])
    }
    return [...out.values()]
  }, [check])

  return (
    <div className="reasoner">
      <h3>
        Data check (SHACL) {checking && <span className="muted checking">checking…</span>}
      </h3>
      <p className="muted">
        The individuals are checked against the model's rules as you edit — required values, how many, value types
        and lists, keys, restrictions — taking the data exactly as stated. The rules are in{' '}
        <b>Export… → SHACL shapes</b>, for checking data anywhere.
      </p>
      {hasIndividuals && <InferredDataSwitch used={check?.inferred} />}
      {!hasIndividuals && <p className="muted">No individuals yet.</p>}
      {error && <div className="field-msg error">The check failed: {error}</div>}
      {hasIndividuals &&
        check &&
        (check.conforms ? (
          <p className="ok">Every individual meets the model's rules.</p>
        ) : (
          <div className="inf-group error">
            <h4>
              {check.problems.length} problem{check.problems.length === 1 ? '' : 's'} in {groups.length} individual
              {groups.length === 1 ? '' : 's'}
            </h4>
            <ul>
              {groups.map((g) => (
                <li key={g[0].node ?? g[0].focus} className="problem-group">
                  {g[0].node ? <Name id={g[0].node} /> : <b>{g[0].focus}</b>}
                  <ul>
                    {g.map((p, i) => (
                      <li key={i} className={`problem ${p.severity.toLowerCase()}`}>
                        <ProblemText p={p} />
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        ))}
    </div>
  )
}

/** Whether the check counts the reasoner's findings, and whether it did this time. */
function InferredDataSwitch({ used }: { used?: { types: number; facts: number } }) {
  const on = useStore((s) => s.checkInferred)
  const set = useStore((s) => s.setCheckInferred)
  const hasInference = useStore((s) => !!s.inference?.consistent)
  return (
    <>
      <label className="check" title="An individual the reasoner puts in a class must meet that class's rules; an inferred fact can supply a required link">
        <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
        Include what the reasoner inferred
      </label>
      {on && used && (
        <p className="muted">
          Counting {used.types} inferred class{used.types === 1 ? '' : 'es'} of individuals and {used.facts} inferred fact
          {used.facts === 1 ? '' : 's'}.
        </p>
      )}
      {on && !used && (
        <p className="muted">
          {hasInference ? 'The reasoner’s results are out of date, so only stated data is checked: run it again' : 'Only stated data is checked until the reasoner runs'}
          {' '}(or turn on <i>Reason after each edit</i>).
        </p>
      )}
    </>
  )
}

/** An individual's panel: its problems from the last data check. */
export function IndividualDataProblems({ id }: { id: string }) {
  const check = useStore((s) => s.dataCheck)
  const mine = check?.problems.filter((p) => p.node === id) ?? []
  if (!mine.length) return null
  return (
    <div className="inferred-section data-problems">
      <h4>Data check problems</h4>
      <ul>
        {mine.map((p, i) => (
          <li key={i} className={`problem ${p.severity.toLowerCase()}`}>
            <ProblemText p={p} open />
          </li>
        ))}
      </ul>
    </div>
  )
}
