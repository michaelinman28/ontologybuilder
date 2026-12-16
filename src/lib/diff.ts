import type { Annotation, AppEdge, AppNode, ClassData, DataProperty, EdgeData, EnumData, IndividualData, OntologyMeta, SavedModel } from '../types'
import { BUILTIN_ANNOTATION_PROPERTIES } from './annotations'
import { facetText } from './facets'
import { restrictionText } from './properties'

/**
 * What changed between two versions of a model, element by element, in plain words. Elements are matched by id
 * (they keep theirs through edits, renames and saves); elements made again with new ids — a model imported from an
 * OWL file, say — are matched by kind and name. Moving things on the canvas is counted, not listed as a change.
 */

export type ChangeStatus = 'added' | 'removed' | 'changed'
export type ElementKind = 'model' | 'class' | 'enum' | 'individual' | 'link' | 'subclass' | 'type' | 'fact'

export type Change = {
  /** unique within the diff */
  key: string
  status: ChangeStatus
  kind: ElementKind
  /** the element's name (in the newer version, or the older one when removed) */
  name: string
  /** the element's id in the older (left) version */
  leftId?: string
  /** the element's id in the newer (right) version */
  rightId?: string
  /** field by field, in plain words: "data property birthDate: type date → dateTime" */
  details: string[]
}

export type ModelDiff = {
  changes: Change[]
  /** elements (right ids) that only moved on the canvas */
  moved: string[]
  counts: Record<ChangeStatus, number> & { moved: number }
  /** left id → right id, for every matched node and link */
  matched: Record<string, string>
}

const KIND_WORD: Record<ElementKind, string> = {
  model: 'Model',
  class: 'Class',
  enum: 'Enumeration',
  individual: 'Individual',
  link: 'Link',
  subclass: 'Subclass link',
  type: 'Type',
  fact: 'Fact',
}
export const kindWord = (k: ElementKind) => KIND_WORD[k]

const nodeKind = (n: AppNode): ElementKind => (n.type === 'class' ? 'class' : n.type === 'enum' ? 'enum' : 'individual')
const edgeKind = (e: AppEdge): ElementKind =>
  e.data?.kind === 'subClassOf' ? 'subclass' : e.data?.kind === 'instanceOf' ? 'type' : e.data?.kind === 'assertion' ? 'fact' : 'link'

/** JSON with object keys sorted, so key order (which saving changes) doesn't count as a difference */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v ?? null)
const same = (a: unknown, b: unknown) => stable(a) === stable(b)
const short = (s: unknown, max = 60) => {
  const t = typeof s === 'string' ? s : s === undefined || s === null ? '' : JSON.stringify(s)
  const one = t.replace(/\s+/g, ' ').trim()
  return one ? (one.length > max ? `“${one.slice(0, max - 1)}…”` : `“${one}”`) : '(empty)'
}
const yesNo = (b: unknown) => (b ? 'yes' : 'no')

/** "added a, b; removed c" for two lists of words */
function listChange(what: string, before: string[], after: string[]): string[] {
  const added = after.filter((x) => !before.includes(x))
  const removed = before.filter((x) => !after.includes(x))
  const out: string[] = []
  if (added.length) out.push(`${what} added: ${added.join(', ')}`)
  if (removed.length) out.push(`${what} removed: ${removed.join(', ')}`)
  return out
}

function annotationName(meta: OntologyMeta, prop: string): string {
  const custom = meta.customAnnotationProperties?.find((c) => c.id === prop)
  if (custom) return custom.label || custom.localName
  return BUILTIN_ANNOTATION_PROPERTIES.find((b) => b.curie === prop)?.label ?? prop
}
const annotationTexts = (meta: OntologyMeta, xs: Annotation[] | undefined) =>
  (xs ?? []).filter((a) => a.value.trim()).map((a) => `${annotationName(meta, a.property)}${a.lang ? `@${a.lang}` : ''} ${short(a.value, 40)}`)

/** Compare two versions of a model: `a` the older (left), `b` the newer (right). */
export function diffModels(a: SavedModel, b: SavedModel, opts: { ignoreLayout?: boolean } = {}): ModelDiff {
  const ignoreLayout = opts.ignoreLayout ?? true
  const changes: Change[] = []
  const moved: string[] = []
  const matched: Record<string, string> = {}

  // ---------- model settings ----------
  const metaDetails = diffMeta(a.meta, b.meta)
  if (metaDetails.length) changes.push({ key: 'model', status: 'changed', kind: 'model', name: b.meta.name || a.meta.name, details: metaDetails })

  // ---------- nodes: by id, then by kind and name ----------
  const bById = new Map(b.nodes.map((n) => [n.id, n]))
  const usedB = new Set<string>()
  for (const n of a.nodes) {
    const m = bById.get(n.id)
    if (m && m.type === n.type) {
      matched[n.id] = m.id
      usedB.add(m.id)
    }
  }
  const byName = new Map<string, AppNode[]>()
  for (const n of b.nodes) {
    if (usedB.has(n.id)) continue
    const k = `${n.type}|${n.data.label}`
    byName.set(k, [...(byName.get(k) ?? []), n])
  }
  for (const n of a.nodes) {
    if (matched[n.id]) continue
    const cands = byName.get(`${n.type}|${n.data.label}`)
    const m = cands?.shift()
    if (m) {
      matched[n.id] = m.id
      usedB.add(m.id)
    }
  }
  const nameA = (id: string) => a.nodes.find((n) => n.id === id)?.data.label ?? '(deleted)'
  const nameB = (id: string) => b.nodes.find((n) => n.id === id)?.data.label ?? '(deleted)'

  for (const n of a.nodes) {
    const id = matched[n.id]
    if (!id) {
      changes.push({ key: `node:${n.id}`, status: 'removed', kind: nodeKind(n), name: n.data.label || '(unnamed)', leftId: n.id, details: [] })
      continue
    }
    const m = bById.get(id)!
    const details = diffNode(n, m, a, b, nameA, nameB)
    if (details.length) changes.push({ key: `node:${n.id}`, status: 'changed', kind: nodeKind(m), name: m.data.label || '(unnamed)', leftId: n.id, rightId: m.id, details })
    else if (Math.round(n.position.x) !== Math.round(m.position.x) || Math.round(n.position.y) !== Math.round(m.position.y)) {
      if (ignoreLayout) moved.push(m.id)
      else changes.push({ key: `node:${n.id}`, status: 'changed', kind: nodeKind(m), name: m.data.label, leftId: n.id, rightId: m.id, details: ['moved'] })
    }
  }
  for (const m of b.nodes) {
    if (usedB.has(m.id)) continue
    changes.push({ key: `node+${m.id}`, status: 'added', kind: nodeKind(m), name: m.data.label || '(unnamed)', rightId: m.id, details: nodeSummary(m, b, nameB) })
  }

  // ---------- links: by id, then by kind, name and (matched) ends ----------
  const eB = new Map(b.edges.map((e) => [e.id, e]))
  const usedE = new Set<string>()
  const edgeMatch: Record<string, string> = {}
  for (const e of a.edges) {
    const m = eB.get(e.id)
    if (m && m.data?.kind === e.data?.kind) {
      edgeMatch[e.id] = m.id
      usedE.add(m.id)
    }
  }
  const sig = (e: AppEdge, map: (id: string) => string) => `${e.data?.kind}|${e.data?.label}|${map(e.source)}|${map(e.target)}`
  const bySig = new Map<string, AppEdge[]>()
  for (const e of b.edges) {
    if (usedE.has(e.id)) continue
    const k = sig(e, (id) => id)
    bySig.set(k, [...(bySig.get(k) ?? []), e])
  }
  for (const e of a.edges) {
    if (edgeMatch[e.id]) continue
    const m = bySig.get(sig(e, (id) => matched[id] ?? `?${id}`))?.shift()
    if (m) {
      edgeMatch[e.id] = m.id
      usedE.add(m.id)
    }
  }
  const edgeName = (e: AppEdge, name: (id: string) => string) => {
    const s = name(e.source)
    const t = name(e.target)
    switch (e.data?.kind) {
      case 'subClassOf':
        return `${s} is a kind of ${t}`
      case 'instanceOf':
        return `${s} is a ${t}`
      default:
        return `${s} —${e.data?.label || '(unnamed)'}→ ${t}`
    }
  }
  for (const e of a.edges) {
    const id = edgeMatch[e.id]
    if (!id) {
      changes.push({ key: `edge:${e.id}`, status: 'removed', kind: edgeKind(e), name: edgeName(e, nameA), leftId: e.id, details: [] })
      continue
    }
    matched[e.id] = id
    const m = eB.get(id)!
    const details = diffEdge(e, m, a, b, nameA, nameB)
    if (details.length) changes.push({ key: `edge:${e.id}`, status: 'changed', kind: edgeKind(m), name: edgeName(m, nameB), leftId: e.id, rightId: m.id, details })
    else if (!ignoreLayout && !same(layoutOf(e), layoutOf(m))) {
      changes.push({ key: `edge:${e.id}`, status: 'changed', kind: edgeKind(m), name: edgeName(m, nameB), leftId: e.id, rightId: m.id, details: ['moved'] })
    }
  }
  for (const m of b.edges) {
    if (usedE.has(m.id)) continue
    changes.push({ key: `edge+${m.id}`, status: 'added', kind: edgeKind(m), name: edgeName(m, nameB), rightId: m.id, details: edgeSummary(m) })
  }

  const counts = { added: 0, removed: 0, changed: 0, moved: moved.length }
  for (const c of changes) counts[c.status]++
  return { changes, moved, counts, matched }
}

const layoutOf = (e: AppEdge) => ({ s: e.sourceHandle, t: e.targetHandle, l: e.data?.lineStyle, o: e.data?.labelOffset, b: e.data?.bend })

function diffMeta(a: OntologyMeta, b: OntologyMeta): string[] {
  const out: string[] = []
  const field = (label: string, x: unknown, y: unknown) => {
    if (!same(x, y)) out.push(`${label}: ${short(x)} → ${short(y)}`)
  }
  field('name', a.name, b.name)
  field('IRI', a.baseIri, b.baseIri)
  field('prefix', a.prefix, b.prefix)
  field('version', a.version, b.version)
  if (!!a.distinctIndividuals !== !!b.distinctIndividuals) out.push(`every individual is a different thing: ${yesNo(a.distinctIndividuals)} → ${yesNo(b.distinctIndividuals)}`)
  out.push(...listChange('annotation', annotationTexts(a, a.annotations), annotationTexts(b, b.annotations)))
  const cap = (m: OntologyMeta) => (m.customAnnotationProperties ?? []).map((c) => `${c.label || c.localName} (${c.kind})`)
  out.push(...listChange('custom annotation property', cap(a), cap(b)))
  const vocab = (m: OntologyMeta) => (m.vocabularies ?? []).map((v) => `${v.prefix}: <${v.namespace}>${v.imported ? ' (imported)' : ''}`)
  out.push(...listChange('vocabulary', vocab(a), vocab(b)))
  if (!same(a.annotationTemplate, b.annotationTemplate)) out.push('annotation settings changed')
  return out
}

/** what a new element contains, briefly */
function nodeSummary(n: AppNode, m: SavedModel, name: (id: string) => string): string[] {
  if (n.type === 'class') {
    const d = n.data as ClassData
    const out: string[] = []
    if (d.dataProperties.length) out.push(`data properties: ${d.dataProperties.map((p) => p.name).join(', ')}`)
    if (d.restrictions?.length) out.push(`restrictions: ${d.restrictions.map((r) => restrictionText(r, m.nodes)).join('; ')}`)
    return out
  }
  if (n.type === 'enum') return (n.data as EnumData).values.length ? [`values: ${(n.data as EnumData).values.join(', ')}`] : []
  const types = m.edges.filter((e) => e.source === n.id && e.data?.kind === 'instanceOf').map((e) => name(e.target))
  return types.length ? [`a ${types.join(', ')}`] : []
}

function edgeSummary(e: AppEdge): string[] {
  const d = e.data
  if (!d || d.kind !== 'objectProperty') return []
  return [`how many: ${d.cardinality}${d.inverse ? `, inverse ${d.inverse}` : ''}`]
}

function dataPropertyText(p: DataProperty): string {
  return `${p.name} (${p.range.startsWith('enum:') ? 'enumeration' : p.range}${p.required ? ', required' : ''}${p.multiple ? ', many' : ''}${p.key ? ', key' : ''})`
}

function diffDataProperties(a: DataProperty[], b: DataProperty[], ma: SavedModel, mb: SavedModel, nameA: (id: string) => string, nameB: (id: string) => string): string[] {
  const out: string[] = []
  const used = new Set<string>()
  const find = (p: DataProperty) => b.find((q) => q.id === p.id && !used.has(q.id)) ?? b.find((q) => q.name === p.name && !used.has(q.id))
  const rangeName = (r: string, name: (id: string) => string) => (r.startsWith('enum:') ? name(r.slice(5)) : r)
  for (const p of a) {
    const q = find(p)
    if (!q) {
      out.push(`data property ${p.name} removed`)
      continue
    }
    used.add(q.id)
    const w = `data property ${q.name}`
    const f = (label: string, x: unknown, y: unknown) => {
      if (!same(x, y)) out.push(`${w}: ${label} ${short(x, 40)} → ${short(y, 40)}`)
    }
    if (p.name !== q.name) out.push(`data property ${p.name} renamed to ${q.name}`)
    if (rangeName(p.range, nameA) !== rangeName(q.range, nameB)) out.push(`${w}: type ${rangeName(p.range, nameA)} → ${rangeName(q.range, nameB)}`)
    if (!!p.required !== !!q.required) out.push(`${w}: required ${yesNo(p.required)} → ${yesNo(q.required)}`)
    if (!!p.multiple !== !!q.multiple) out.push(`${w}: many ${yesNo(p.multiple)} → ${yesNo(q.multiple)}`)
    if (!!p.key !== !!q.key) out.push(`${w}: key ${yesNo(p.key)} → ${yesNo(q.key)}`)
    f('specialises', p.superProperty, q.superProperty)
    f('same as', p.equivalentProperty, q.equivalentProperty)
    if (facetText(p.facets) !== facetText(q.facets)) out.push(`${w}: limits ${facetText(p.facets) || '(none)'} → ${facetText(q.facets) || '(none)'}`)
    out.push(...listChange(`${w}: disjoint with`, p.disjointWith ?? [], q.disjointWith ?? []))
    f('description', p.description, q.description)
    out.push(...listChange(`${w}: annotation`, annotationTexts(ma.meta, p.annotations), annotationTexts(mb.meta, q.annotations)))
  }
  for (const q of b) if (!used.has(q.id)) out.push(`data property ${dataPropertyText(q)} added`)
  return out
}

function diffNode(n: AppNode, m: AppNode, ma: SavedModel, mb: SavedModel, nameA: (id: string) => string, nameB: (id: string) => string): string[] {
  const out: string[] = []
  if (n.data.label !== m.data.label) out.push(`renamed ${short(n.data.label)} → ${short(m.data.label)}`)
  if (!same(n.data.description, m.data.description)) out.push(`description ${short(n.data.description)} → ${short(m.data.description)}`)
  out.push(...listChange('annotation', annotationTexts(ma.meta, n.data.annotations), annotationTexts(mb.meta, m.data.annotations)))
  const ids = (xs: string[] | undefined, name: (id: string) => string) => (xs ?? []).map(name)
  if (n.type === 'class' && m.type === 'class') {
    const x = n.data
    const y = m.data
    out.push(...diffDataProperties(x.dataProperties, y.dataProperties, ma, mb, nameA, nameB))
    const rText = (d: ClassData, mm: SavedModel) => (d.restrictions ?? []).map((r) => `${restrictionText(r, mm.nodes)}${r.defining ? ' (part of the definition)' : ''}`)
    out.push(...listChange('restriction', rText(x, ma), rText(y, mb)))
    const ax = (d: ClassData) => (d.axioms ?? []).filter((a) => a.text.trim()).map((a) => `${a.kind === 'equivalentTo' ? 'is the same as' : 'is a kind of'} ${a.text.trim()}`)
    out.push(...listChange('class expression', ax(x), ax(y)))
    out.push(...listChange('disjoint with', ids(x.disjointWith, nameA), ids(y.disjointWith, nameB)))
    if (!!x.disjointSubclasses !== !!y.disjointSubclasses) out.push(`subclasses disjoint: ${yesNo(x.disjointSubclasses)} → ${yesNo(y.disjointSubclasses)}`)
    if (!!x.completeSubclasses !== !!y.completeSubclasses) out.push(`subclasses complete: ${yesNo(x.completeSubclasses)} → ${yesNo(y.completeSubclasses)}`)
    if (!!x.enumerated !== !!y.enumerated) out.push(`exactly its individuals: ${yesNo(x.enumerated)} → ${yesNo(y.enumerated)}`)
  } else if (n.type === 'enum' && m.type === 'enum') {
    out.push(...listChange('value', n.data.values, m.data.values))
    if (!out.length && !same(n.data.values, m.data.values)) out.push('values reordered')
  } else if (n.type === 'individual' && m.type === 'individual') {
    const x = n.data
    const y = m.data
    const vals = (d: IndividualData) => d.values.filter((v) => v.value.trim()).map((v) => `${v.property} ${short(v.value, 40)}${v.lang ? `@${v.lang}` : ''}`)
    out.push(...listChange('value', vals(x), vals(y)))
    out.push(...listChange('same as', ids(x.sameAs, nameA), ids(y.sameAs, nameB)))
    out.push(...listChange('different from', ids(x.differentFrom, nameA), ids(y.differentFrom, nameB)))
    const tr = (d: IndividualData, mm: SavedModel) => (d.typeRestrictions ?? []).map((r) => restrictionText(r, mm.nodes))
    out.push(...listChange('membership', tr(x, ma), tr(y, mb)))
    const neg = (d: IndividualData, name: (id: string) => string) =>
      (d.negatives ?? []).map((f) => `not ${f.property} ${f.kind === 'object' ? (f.target ? name(f.target) : '?') : short(f.value, 30)}`)
    out.push(...listChange('negative fact', neg(x, nameA), neg(y, nameB)))
  }
  return out
}

function diffEdge(e: AppEdge, m: AppEdge, ma: SavedModel, mb: SavedModel, nameA: (id: string) => string, nameB: (id: string) => string): string[] {
  const out: string[] = []
  const x = e.data as EdgeData
  const y = m.data as EdgeData
  if (nameA(e.source) !== nameB(m.source) || nameA(e.target) !== nameB(m.target)) {
    out.push(`now from ${nameB(m.source)} to ${nameB(m.target)} (was ${nameA(e.source)} to ${nameA(e.target)})`)
  }
  if (!x || !y) return out
  if (x.label !== y.label) out.push(`renamed ${short(x.label)} → ${short(y.label)}`)
  const f = (label: string, p: unknown, q: unknown) => {
    if (!same(p, q)) out.push(`${label} ${short(p, 40)} → ${short(q, 40)}`)
  }
  if (x.kind === 'objectProperty') {
    f('how many:', x.cardinality, y.cardinality)
    f('inverse:', x.inverse || undefined, y.inverse || undefined)
    out.push(...listChange('characteristic', x.characteristics ?? [], y.characteristics ?? []))
    f('specialises:', x.superProperty, y.superProperty)
    f('same as:', x.equivalentProperty, y.equivalentProperty)
    out.push(...listChange('chain', (x.chains ?? []).map((c) => c.join(' ∘ ')), (y.chains ?? []).map((c) => c.join(' ∘ '))))
    out.push(...listChange('disjoint with', x.disjointWith ?? [], y.disjointWith ?? []))
    f('domain:', x.declaredDomain ? nameA(x.declaredDomain) : undefined, y.declaredDomain ? nameB(y.declaredDomain) : undefined)
    f('range:', x.declaredRange ? nameA(x.declaredRange) : undefined, y.declaredRange ? nameB(y.declaredRange) : undefined)
  }
  f('description:', x.description || undefined, y.description || undefined)
  out.push(...listChange('annotation', annotationTexts(ma.meta, x.annotations), annotationTexts(mb.meta, y.annotations)))
  return out
}

/** one line per change, for a log or a merge summary: "Class Patient changed: description …" */
export function changeLines(d: ModelDiff): string[] {
  return d.changes.map((c) => {
    const head = `${kindWord(c.kind)} ${c.name} ${c.status}`
    return c.details.length ? `${head}: ${c.details.join('; ')}` : head
  })
}
