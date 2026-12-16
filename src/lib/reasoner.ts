import type { AppNode, OntologyMeta, AppEdge } from '../types'
import { bestHandles, individualLocalName } from './model'
import { nameOfIri, ownNamespace, termIri } from './terms'
import { propKey } from './properties'

/**
 * Client for the reasoner service (npm run reasoner → HermiT on 127.0.0.1:8095, proxied by Vite at /reasoner).
 * The service answers by IRI; this module maps IRIs back to canvas elements.
 */

/** What the service returns from /reason. */
export type ReasonerResult = {
  reasoner: string
  consistent: boolean
  elapsedMs: number
  unsatisfiable: string[]
  subClassOf: { sub: string; sup: string }[]
  equivalent: string[][]
  types: { individual: string; cls: string }[]
  facts: { subject: string; property: string; object: string }[]
  notes: string[]
}

/** One statement of an explanation, in Manchester syntax, with the IRIs it mentions. */
export type Statement = { text: string; iris: string[] }

/** An inference to explain. */
export type Question =
  | { kind: 'subClassOf' | 'equivalent'; sub: string; sup: string }
  | { kind: 'type'; individual: string; cls: string }
  | { kind: 'fact'; subject: string; property: string; object: string }
  | { kind: 'unsatisfiable'; cls: string }
  | { kind: 'inconsistent' }

/** The reasoner's findings, by canvas element. Kept outside the model: never saved, undone or exported. */
export type Inferences = {
  /** the Turtle that was reasoned over; explanations are asked about the same text */
  turtle: string
  reasoner: string
  elapsedMs: number
  consistent: boolean
  notes: string[]
  /** class ids that can have no members */
  unsatisfiable: string[]
  /** a class found to be below another one (not stated) */
  subClassOf: { sub: string; sup: string; why: Question }[]
  /** groups of classes found to be the same */
  equivalent: { classes: string[]; why: Question }[]
  /** an individual found to be a member of a class */
  types: { individual: string; cls: string; why: Question }[]
  /** a fact between individuals that follows (property is the model's name) */
  facts: { subject: string; property: string; object: string; why: Question }[]
  /** IRIs the service named that aren't on the canvas (from imports, or renamed since) */
  unknown: number
}

export class ReasonerUnavailable extends Error {}

/** An inference to state in the model: an individual's class, a subclass link, or a fact between individuals. */
export type Acceptable =
  | { kind: 'type'; individual: string; cls: string }
  | { kind: 'subClassOf'; sub: string; sup: string }
  | { kind: 'fact'; subject: string; property: string; object: string }

const sameItem = (a: Acceptable, b: Acceptable) => JSON.stringify(a) === JSON.stringify(b)

/** Everything in the results that can be accepted. */
export function acceptable(inf: Inferences): Acceptable[] {
  return [
    ...inf.types.map((t): Acceptable => ({ kind: 'type', individual: t.individual, cls: t.cls })),
    ...inf.subClassOf.map((x): Acceptable => ({ kind: 'subClassOf', sub: x.sub, sup: x.sup })),
    ...inf.facts.map((f): Acceptable => ({ kind: 'fact', subject: f.subject, property: f.property, object: f.object })),
  ]
}

/** The links that state these inferences (instance of, subclass, fact), leaving out any already on the canvas. */
export function edgesFor(items: Acceptable[], nodes: AppNode[], edges: AppEdge[], newId: () => string): AppEdge[] {
  const out: AppEdge[] = []
  const exists = (kind: string, source: string, target: string, label = '') =>
    [...edges, ...out].some((e) => e.data?.kind === kind && e.source === source && e.target === target && (!label || propKey(e.data.label) === propKey(label)))
  for (const it of items) {
    const [kind, source, target, label] =
      it.kind === 'type'
        ? (['instanceOf', it.individual, it.cls, ''] as const)
        : it.kind === 'subClassOf'
          ? (['subClassOf', it.sub, it.sup, ''] as const)
          : (['assertion', it.subject, it.object, it.property] as const)
    const a = nodes.find((n) => n.id === source)
    const b = nodes.find((n) => n.id === target)
    if (!a || !b || exists(kind, source, target, label)) continue
    const handles = source === target ? { sourceHandle: 'r', targetHandle: 't' } : bestHandles(a, b)
    out.push({
      id: newId(),
      source,
      target,
      ...handles,
      type: 'labeled',
      data: { kind, label, cardinality: '0..*', inverse: '', description: '' },
    } as AppEdge)
  }
  return out
}

/** The results without the accepted inferences (they are stated now). */
export function withoutAccepted(inf: Inferences, items: Acceptable[]): Inferences {
  const gone = (x: Acceptable) => items.some((i) => sameItem(i, x))
  return {
    ...inf,
    types: inf.types.filter((t) => !gone({ kind: 'type', individual: t.individual, cls: t.cls })),
    subClassOf: inf.subClassOf.filter((x) => !gone({ kind: 'subClassOf', sub: x.sub, sup: x.sup })),
    facts: inf.facts.filter((f) => !gone({ kind: 'fact', subject: f.subject, property: f.property, object: f.object })),
  }
}

const BASE = '/reasoner'

/**
 * This copy is the hosted one (GitHub Pages): a static site, with no reasoner service behind it. Reasoning needs the
 * app running on your own computer (npm run dev and npm run reasoner).
 */
export const HOSTED = import.meta.env.VITE_HOSTED === 'true'

/** The IRI of every class, enumeration and individual, and of property names, as the Turtle export writes them. */
export function iriIndex(meta: OntologyMeta, nodes: AppNode[]) {
  const ns = ownNamespace(meta)
  const byIri = new Map<string, string>()
  const iriOf = new Map<string, string>()
  for (const n of nodes) {
    const iri = n.type === 'individual' ? ns + individualLocalName(n.data.label) : termIri(meta, n.data.label, true)
    byIri.set(iri, n.id)
    iriOf.set(n.id, iri)
  }
  return {
    ns,
    /** canvas id of a class, enumeration or individual */
    node: (iri: string) => byIri.get(iri),
    /** IRI of a canvas element */
    iri: (id: string) => iriOf.get(id),
    /** a property's model name from its IRI (local names are the model's names) */
    property: (iri: string) => nameOfIri(meta, iri),
    /** IRI of a property name */
    propertyIri: (name: string) => termIri(meta, name, false),
  }
}

/** Map the service's answer onto canvas elements. */
export function mapResult(result: ReasonerResult, turtle: string, meta: OntologyMeta, nodes: AppNode[]): Inferences {
  const idx = iriIndex(meta, nodes)
  let unknown = 0
  const known = <T>(x: T | undefined): x is T => {
    if (x === undefined) unknown++
    return x !== undefined
  }
  const out: Inferences = {
    turtle,
    reasoner: result.reasoner,
    elapsedMs: result.elapsedMs,
    consistent: result.consistent,
    notes: result.notes ?? [],
    unsatisfiable: result.unsatisfiable.map(idx.node).filter(known),
    subClassOf: [],
    equivalent: [],
    types: [],
    facts: [],
    unknown: 0,
  }
  for (const r of result.subClassOf) {
    const sub = idx.node(r.sub)
    const sup = idx.node(r.sup)
    if (known(sub) && known(sup)) out.subClassOf.push({ sub, sup, why: { kind: 'subClassOf', sub: r.sub, sup: r.sup } })
  }
  for (const g of result.equivalent) {
    const classes = g.map(idx.node)
    if (classes.every(known) && classes.length > 1) {
      out.equivalent.push({ classes: classes as string[], why: { kind: 'equivalent', sub: g[0], sup: g[1] } })
    }
  }
  for (const t of result.types) {
    const individual = idx.node(t.individual)
    const cls = idx.node(t.cls)
    if (known(individual) && known(cls)) out.types.push({ individual, cls, why: { kind: 'type', ...t } })
  }
  for (const f of result.facts) {
    const subject = idx.node(f.subject)
    const object = idx.node(f.object)
    const property = idx.property(f.property)
    if (known(subject) && known(object) && known(property)) out.facts.push({ subject, property, object, why: { kind: 'fact', ...f } })
  }
  out.unknown = unknown
  return out
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  if (HOSTED) throw new ReasonerUnavailable('The reasoner needs its Java service, which this hosted copy of the app can\'t run.')
  let res: Response
  try {
    res = await fetch(BASE + path, init)
  } catch {
    throw new ReasonerUnavailable('The reasoner service is not running.')
  }
  // with nothing listening on the port, the dev server's proxy answers an error status (500 in Vite) with no JSON body
  const text = await res.text()
  let body: unknown
  try {
    body = text ? JSON.parse(text) : undefined
  } catch {
    body = undefined
  }
  const error = typeof body === 'object' && body && 'error' in body ? String((body as { error: unknown }).error) : undefined
  if (!res.ok) {
    if (!error && (res.status >= 500 || res.status === 404)) {
      throw new ReasonerUnavailable('The reasoner service is not running.')
    }
    throw new Error(error ?? `The reasoner answered ${res.status}.`)
  }
  if (body === undefined) throw new Error('The reasoner sent an empty answer.')
  return body as T
}

/** Classify the ontology. */
export function runReasoner(turtle: string): Promise<ReasonerResult> {
  return call<ReasonerResult>('/reason', { method: 'POST', headers: { 'Content-Type': 'text/turtle' }, body: turtle })
}

/** Justifications for one inference: each is a smallest set of statements it follows from. */
export async function explain(turtle: string, question: Question): Promise<Statement[][]> {
  const r = await call<{ explanations: Statement[][] }>('/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ turtle, question }),
  })
  return r.explanations
}

/** Manchester keywords in plain words, for tooltips. */
export const MANCHESTER_HELP: Record<string, string> = {
  SubClassOf: 'every member of the first is a member of the second',
  EquivalentTo: 'the two have exactly the same members',
  DisjointWith: 'nothing is a member of both',
  Type: 'the individual is a member of the class',
  Domain: 'anything that has this property is a member of the class',
  Range: 'every value of this property is a member of the class',
  InverseOf: 'the same relationship read the other way round',
  'SubPropertyOf:': 'every pair related by the first is related by the second',
  some: 'at least one value is a member of the class',
  only: 'every value (if there are any) is a member of the class',
  value: 'has this particular value',
  exactly: 'exactly this many values',
  min: 'at least this many values',
  max: 'at most this many values',
}

// ---------- SHACL data checks ----------

/** One SHACL result as the service reports it (IRIs; null where absent). */
export type ShaclProblem = {
  severity: string
  focusNode: string | null
  path: string | null
  value: string | null
  message: string | null
  shape: string | null
  constraint: string | null
}
export type ShaclReport = { conforms: boolean; elapsedMs: number; problems: ShaclProblem[] }

/** A problem with the data, by canvas element. */
export type DataProblem = {
  severity: 'Violation' | 'Warning' | 'Info'
  /** the individual it's about (canvas id), when it is one of the model's */
  node?: string
  /** its name otherwise */
  focus: string
  /** the property's name; inverse = read backwards (the value points at the individual) */
  property?: string
  inverse: boolean
  /** the offending value: a canvas id when it's an element, or its text */
  valueNode?: string
  value?: string
  message: string
  constraint?: string
}
export type DataCheck = {
  key: string
  conforms: boolean
  elapsedMs: number
  problems: DataProblem[]
  /** what the reasoner inferred and the check took into account, when it did */
  inferred?: { types: number; facts: number }
}

const shortName = (iri: string) => iri.replace(/^.*[#/]/, '')

/** Map a SHACL report onto canvas elements. `key` is what was checked, to tell when it is out of date. */
export function mapReport(report: ShaclReport, key: string, meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[] = []): DataCheck {
  const idx = iriIndex(meta, nodes)
  // a path read backwards is shown by its inverse's name, when the model gives one
  const inverseName = new Map<string, string>()
  for (const e of edges) if (e.data?.kind === 'objectProperty' && e.data.inverse.trim()) inverseName.set(propKey(e.data.label), e.data.inverse.trim())
  const problems = report.problems.map((p): DataProblem => {
    const backwards = !!p.path?.startsWith('^')
    const pathIri = p.path?.replace(/^\^/, '').replace(/\/…$/, '')
    const name = pathIri ? (idx.property(pathIri) ?? shortName(pathIri)) : undefined
    const named = backwards && name ? inverseName.get(propKey(name)) : undefined
    const inverse = backwards && !named
    const valueNode = p.value ? idx.node(p.value) : undefined
    const sev = p.severity === 'Warning' || p.severity === 'Info' ? p.severity : 'Violation'
    return {
      severity: sev,
      node: p.focusNode ? idx.node(p.focusNode) : undefined,
      focus: p.focusNode ? shortName(p.focusNode) : '(unnamed)',
      property: named ?? name,
      inverse,
      valueNode,
      value: valueNode ? undefined : (p.value ?? undefined),
      message: p.message ?? `${p.constraint ?? 'A'} constraint failed`,
      constraint: p.constraint ?? undefined,
    }
  })
  return { key, conforms: report.conforms, elapsedMs: report.elapsedMs, problems }
}

/** Validate data (Turtle, with the ontology) against SHACL shapes (Turtle). */
export function validateData(data: string, shapes: string): Promise<ShaclReport> {
  return call<ShaclReport>('/validate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data, shapes }) })
}
