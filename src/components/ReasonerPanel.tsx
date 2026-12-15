import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useStore } from '../store'
import { toTurtle } from '../lib/turtle'
import { explain, iriIndex, MANCHESTER_HELP, ReasonerUnavailable, type DataProblem, type Question, type Statement } from '../lib/reasoner'
import { toShacl } from '../lib/shacl'

/** The toolbar button: runs HermiT on the current model. */
export function ReasonButton() {
  const reason = useStore((s) => s.reason)
  const reasoning = useStore((s) => s.reasoning)
  const select = useStore((s) => s.select)
  return (
    <button
      className="reason-btn"
      disabled={reasoning}
      title="Run the HermiT OWL reasoner: finds what follows from the model (classes of individuals, hidden subclasses, chain facts) and whether anything contradicts itself"
      onClick={() => {
        select('')
        void reason()
      }}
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
      {error && (
        <div className="field-msg error">
          {error.message}
          {error.unavailable && (
            <>
              {' '}
              Start it in a terminal, in the project folder: <code>npm run reasoner</code> (Java 17 or later; the first start builds it).
            </>
          )}
        </div>
      )}
      {inference && (
        <>
          {stale && (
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
                <b>The ontology is inconsistent</b>: some of its statements contradict each other, so nothing can satisfy all
                of them (and a reasoner can conclude anything from it). Fix one of the statements below.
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
      <p className="ok">Consistent.</p>
      {inf.unsatisfiable.length > 0 && (
        <Group title="Classes that can have no members" tone="error">
          {inf.unsatisfiable.map((c) => (
            <Item key={c} question={{ kind: 'unsatisfiable', cls: iriFor(c) }}>
              <Name id={c} /> <span className="muted">— its conditions contradict each other</span>
            </Item>
          ))}
        </Group>
      )}
      {inf.types.length > 0 && (
        <Group title="Individuals' classes">
          {inf.types.map((t) => (
            <Item key={t.individual + t.cls} question={t.why}>
              <Name id={t.individual} /> is a <Name id={t.cls} />
            </Item>
          ))}
        </Group>
      )}
      {inf.subClassOf.length > 0 && (
        <Group title="Subclasses">
          {inf.subClassOf.map((s) => (
            <Item key={s.sub + s.sup} question={s.why}>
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
        <Group title="Facts">
          {inf.facts.map((f) => (
            <Item key={f.subject + f.property + f.object} question={f.why}>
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

function Group({ title, tone, children }: { title: string; tone?: 'error'; children: ReactNode }) {
  return (
    <div className={`inf-group ${tone ?? ''}`}>
      <h4>{title}</h4>
      <ul>{children}</ul>
    </div>
  )
}

function Item({ question, children }: { question: Question; children: ReactNode }) {
  return (
    <li className="inf-item">
      <span>{children}</span>
      <Why question={question} />
    </li>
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
          error: e instanceof ReasonerUnavailable ? 'The reasoner service stopped. Start it with npm run reasoner.' : String(e instanceof Error ? e.message : e),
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
          <Item key={t.cls} question={t.why}>
            is a <Name id={t.cls} />
          </Item>
        ))}
        {out.map((f) => (
          <Item key={f.property + f.object} question={f.why}>
            <i>{f.property}</i> <Name id={f.object} />
          </Item>
        ))}
        {incoming.map((f) => (
          <Item key={f.subject + f.property} question={f.why}>
            <Name id={f.subject} /> <i>{f.property}</i> this
          </Item>
        ))}
      </ul>
    </div>
  )
}

// ---------- SHACL data checks ----------

/** true once the model differs from what the last data check saw */
function useDataStale(): boolean {
  const check = useStore((s) => s.dataCheck)
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const [stale, setStale] = useState(false)
  useEffect(() => {
    if (!check) return setStale(false)
    const t = setTimeout(() => setStale(toTurtle(meta, nodes, edges) + toShacl(meta, nodes, edges) !== check.key), 400)
    return () => clearTimeout(t)
  }, [check, meta, nodes, edges])
  return stale
}

function ProblemText({ p, withFocus }: { p: DataProblem; withFocus: boolean }) {
  return (
    <>
      {withFocus && (p.node ? <Name id={p.node} /> : <b>{p.focus}</b>)}
      {withFocus && p.property && ' · '}
      {p.property && <code>{p.inverse ? `(${p.property} of)` : p.property}</code>}
      {(p.valueNode || p.value) && (
        <span className="muted">
          {' '}
          = {p.valueNode ? <Name id={p.valueNode} /> : <q>{p.value}</q>}
        </span>
      )}
      <div className="problem-msg">{p.message}</div>
    </>
  )
}

/** The model panel's section: validate the individuals with the SHACL shapes generated from the model. */
export function DataCheckSection() {
  const check = useStore((s) => s.dataCheck)
  const error = useStore((s) => s.dataCheckError)
  const checking = useStore((s) => s.checkingData)
  const run = useStore((s) => s.checkData)
  const clear = useStore((s) => s.clearDataCheck)
  const hasIndividuals = useStore((s) => s.nodes.some((n) => n.type === 'individual'))
  const stale = useDataStale()

  // group by individual, in canvas order of first appearance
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
      <h3>Data check (SHACL)</h3>
      {!check && !error && (
        <p className="muted">
          Checks the individuals against the rules the model sets — required values, how many, value types and lists,
          keys, restrictions — taking the data exactly as stated. The same rules are in <b>Export… → SHACL shapes</b>, for
          checking data anywhere.
        </p>
      )}
      <p>
        <button className="reason-btn" disabled={checking || !hasIndividuals} onClick={() => void run()} title={hasIndividuals ? '' : 'Add individuals to check'}>
          {checking ? 'Checking…' : check ? 'Check again' : 'Check individuals'}
        </button>
        {check && (
          <>
            {' '}
            <span className="muted">{check.elapsedMs} ms.</span>{' '}
            <button className="link" onClick={clear}>
              Clear
            </button>
          </>
        )}
      </p>
      {error && (
        <div className="field-msg error">
          {error.message}
          {error.unavailable && (
            <>
              {' '}
              The check runs in the reasoner service: <code>npm run reasoner</code> in the project folder.
            </>
          )}
        </div>
      )}
      {check && stale && <div className="field-msg warning">The model changed since this check.</div>}
      {check &&
        (check.conforms ? (
          <p className="ok">Every individual meets the model's rules.</p>
        ) : (
          <div className="inf-group error">
            <h4>
              {check.problems.length} problem{check.problems.length === 1 ? '' : 's'} in {groups.length} individual{groups.length === 1 ? '' : 's'}
            </h4>
            <ul>
              {groups.map((g) => (
                <li key={g[0].node ?? g[0].focus} className="problem-group">
                  {g[0].node ? <Name id={g[0].node} /> : <b>{g[0].focus}</b>}
                  <ul>
                    {g.map((p, i) => (
                      <li key={i} className={`problem ${p.severity.toLowerCase()}`}>
                        <ProblemText p={p} withFocus={false} />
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
            <ProblemText p={p} withFocus={false} />
          </li>
        ))}
      </ul>
    </div>
  )
}
