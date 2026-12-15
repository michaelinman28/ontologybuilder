import type { AppEdge, AppNode, FillerExpr, Range, Restriction } from '../types'
import { toLocalName } from './names'
import { enumIdOf, isEnumRange, typesOf } from './model'
import { selfAndAncestors } from './disjoint'

/**
 * Properties live on links (object properties) and in class rows (data properties); a name used in several
 * places is one property. These helpers give the model's property vocabulary, the sub-property hierarchy and
 * readable text for class restrictions.
 */

/** comparison key for a property name ("placed by" and "placedBy" are the same property) */
export const propKey = (name: string) => toLocalName(name, false)

export type PropertyEntry = { name: string; kind: 'object' | 'data'; range?: Range; inverseOf?: string }

/** Object property names: every link name plus every inverse name (usable in restrictions). */
export function objectProperties(edges: AppEdge[]): PropertyEntry[] {
  const out = new Map<string, PropertyEntry>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    const name = e.data.label.trim()
    if (name && !out.has(propKey(name))) out.set(propKey(name), { name, kind: 'object' })
  }
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    const inv = e.data.inverse.trim()
    if (inv && !out.has(propKey(inv))) out.set(propKey(inv), { name: inv, kind: 'object', inverseOf: e.data.label })
  }
  return [...out.values()]
}

/** Data property names (first use decides the range shown). */
export function dataProperties(nodes: AppNode[]): PropertyEntry[] {
  const out = new Map<string, PropertyEntry>()
  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) {
      const name = p.name.trim()
      if (name && !out.has(propKey(name))) out.set(propKey(name), { name, kind: 'data', range: p.range })
    }
  }
  return [...out.values()]
}

/** property key → keys of its direct super-properties */
export function superPropertyMap(kind: 'object' | 'data', nodes: AppNode[], edges: AppEdge[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>()
  const add = (child: string, parent: string | undefined) => {
    if (!child.trim() || !parent?.trim()) return
    const k = propKey(child)
    map.set(k, (map.get(k) ?? new Set()).add(propKey(parent)))
  }
  if (kind === 'object') {
    for (const e of edges) if (e.data?.kind === 'objectProperty') add(e.data.label, e.data.superProperty)
  } else {
    for (const n of nodes) if (n.type === 'class') for (const p of n.data.dataProperties) add(p.name, p.superProperty)
  }
  return map
}

/** every property above `key` (not including it) */
export function ancestorsOf(key: string, map: Map<string, Set<string>>): Set<string> {
  const out = new Set<string>()
  const stack = [...(map.get(key) ?? [])]
  while (stack.length) {
    const k = stack.pop()!
    if (out.has(k)) continue
    out.add(k)
    stack.push(...(map.get(k) ?? []))
  }
  return out
}

/**
 * OWL 2 DL "non-simple" object properties: transitive ones (and their inverses) plus every property above them.
 * These may not carry cardinality limits or be functional, inverse functional, irreflexive or asymmetric.
 */
export function nonSimpleProperties(nodes: AppNode[], edges: AppEdge[]): Set<string> {
  const map = superPropertyMap('object', nodes, edges)
  const out = new Set<string>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    // a property implied by a chain is composite (non-simple) too, and so is everything above it
    if (e.data.chains?.some((c) => c.length > 1) && e.data.label.trim()) {
      out.add(propKey(e.data.label))
      for (const a of ancestorsOf(propKey(e.data.label), map)) out.add(a)
    }
    if (!e.data.characteristics?.includes('transitive')) continue
    for (const name of [e.data.label, e.data.inverse]) {
      if (!name.trim()) continue
      out.add(propKey(name))
      for (const a of ancestorsOf(propKey(name), map)) out.add(a)
    }
  }
  return out
}

export const QUANTIFIER_INFO: Record<Restriction['quantifier'], { label: string; explain: string; owl: string }> = {
  some: { label: 'some', explain: 'at least one value is a …', owl: 'owl:someValuesFrom' },
  only: { label: 'only', explain: 'every value (if any) is a …', owl: 'owl:allValuesFrom' },
  value: { label: 'value', explain: 'has this particular value (an individual, or a data value)', owl: 'owl:hasValue' },
  min: { label: 'min', explain: 'at least n values', owl: 'owl:minQualifiedCardinality' },
  max: { label: 'max', explain: 'at most n values', owl: 'owl:maxQualifiedCardinality' },
  exactly: { label: 'exactly', explain: 'exactly n values', owl: 'owl:qualifiedCardinality' },
}

export const isCounted = (q: Restriction['quantifier']) => q === 'min' || q === 'max' || q === 'exactly'

/** The filler's display name: a class, a type, an enumeration, or "Thing" / "Literal" when open. */
export function fillerLabel(r: Restriction, nodes: AppNode[]): string {
  if (!r.filler) return r.propertyKind === 'object' ? 'Thing' : 'Literal'
  if (r.propertyKind === 'object') return nodes.find((n) => n.id === r.filler)?.data.label ?? '(deleted class)'
  const range = r.filler as Range
  if (isEnumRange(range)) return nodes.find((n) => n.id === enumIdOf(range))?.data.label ?? '(deleted enumeration)'
  return range
}

/** A filler class expression as text: "not Hospital", "(Ward or Room)", "(partOf some Building)". */
export function fillerExprText(x: FillerExpr, nodes: AppNode[]): string {
  const name = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '(deleted)'
  if (x.op === 'nested') return `(${x.property || '(property)'} ${x.quantifier} ${x.target ? name(x.target) : 'Thing'})`
  if (x.op === 'not') return `not ${x.classes[0] ? name(x.classes[0]) : '…'}`
  return `(${x.classes.map(name).join(` ${x.op} `) || '…'})`
}

/** Manchester-style text, as Protégé shows it: "partOf some Ward", "hasPrescription min 5 MedicationRequest". */
export function restrictionText(r: Restriction, nodes: AppNode[]): string {
  const p = r.property || '(property)'
  if (r.propertyKind === 'object' && r.fillerExpr && r.quantifier !== 'value') {
    const f = fillerExprText(r.fillerExpr, nodes)
    return isCounted(r.quantifier) ? `${p} ${r.quantifier} ${r.count ?? '?'} ${f}` : `${p} ${r.quantifier} ${f}`
  }
  if (r.quantifier === 'value' && r.propertyKind === 'object') return `${p} value ${nodes.find((n) => n.id === r.filler)?.data.label ?? '(individual)'}`
  if (r.quantifier === 'value') return `${p} value ${JSON.stringify(r.value ?? '')}`
  if (isCounted(r.quantifier)) return `${p} ${r.quantifier} ${r.count ?? '?'}${r.filler ? ` ${fillerLabel(r, nodes)}` : ''}`
  return `${p} ${r.quantifier} ${fillerLabel(r, nodes)}`
}

/** "Patient and (hasCondition some SevereCondition)" — a defined class's definition, from its superclasses and defining restrictions. */
export function definitionText(superLabels: string[], defining: Restriction[], nodes: AppNode[]): string {
  return [...superLabels, ...defining.map((r) => `(${restrictionText(r, nodes)})`)].join(' and ')
}

/** Properties that `name` may become a sub-property of: same kind, not itself, nothing below it (no loops). */
export function superCandidates(kind: 'object' | 'data', name: string, nodes: AppNode[], edges: AppEdge[]): PropertyEntry[] {
  const own = propKey(name)
  const map = superPropertyMap(kind, nodes, edges)
  const all = kind === 'object' ? objectProperties(edges) : dataProperties(nodes)
  return all.filter((p) => {
    const k = propKey(p.name)
    return k !== own && !ancestorsOf(k, map).has(own)
  })
}

/** Every class an individual belongs to: its types and everything above them. */
export function classesOfIndividual(id: string, nodes: AppNode[], edges: AppEdge[]): Set<string> {
  const out = new Set<string>()
  for (const t of typesOf(id, nodes, edges)) for (const c of selfAndAncestors(t.id, edges)) out.add(c)
  return out
}

/**
 * Object properties for an assertion from one individual to another. `fits` = a link with that name (or inverse
 * name) runs from one of the source's classes to one of the target's classes.
 */
export function assertionCandidates(sourceId: string, targetId: string, nodes: AppNode[], edges: AppEdge[]): (PropertyEntry & { fits: boolean })[] {
  const from = classesOfIndividual(sourceId, nodes, edges)
  const to = classesOfIndividual(targetId, nodes, edges)
  const fitting = new Set<string>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    if (e.data.label.trim() && from.has(e.source) && to.has(e.target)) fitting.add(propKey(e.data.label))
    if (e.data.inverse.trim() && from.has(e.target) && to.has(e.source)) fitting.add(propKey(e.data.inverse))
  }
  return objectProperties(edges)
    .map((p) => ({ ...p, fits: fitting.has(propKey(p.name)) }))
    .sort((a, b) => Number(b.fits) - Number(a.fits))
}

/** Data properties an individual can have a value for (declared on its classes) — and the rest. */
export function valueCandidates(id: string, nodes: AppNode[], edges: AppEdge[]): (PropertyEntry & { fits: boolean; multiple: boolean })[] {
  const classes = classesOfIndividual(id, nodes, edges)
  const own = new Map<string, { range: Range; multiple: boolean }>()
  for (const n of nodes) {
    if (n.type !== 'class' || !classes.has(n.id)) continue
    for (const p of n.data.dataProperties) if (p.name.trim() && !own.has(propKey(p.name))) own.set(propKey(p.name), { range: p.range, multiple: p.multiple })
  }
  return dataProperties(nodes)
    .map((p) => {
      const o = own.get(propKey(p.name))
      return { ...p, range: o?.range ?? p.range, fits: !!o, multiple: o?.multiple ?? true }
    })
    .sort((a, b) => Number(b.fits) - Number(a.fits))
}
