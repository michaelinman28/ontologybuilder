import type { Annotation, AppEdge, AppNode, OntologyMeta } from '../types'
import { isDeprecated, propertyInfo } from './annotations'
import { toLocalName } from './names'
import { isOutside, termRef } from './terms'
import { characteristicProblems } from './characteristics'
import { disjointPairs, selfAndAncestors, subclassesOf, unsatisfiableClasses } from './disjoint'
import { enumIdOf, individualLocalName, isEnumRange, membersOf } from './model'
import { ancestorsOf, assertionCandidates, classesOfIndividual, dataProperties, valueCandidates, isCounted, nonSimpleProperties, objectProperties, propKey, restrictionText, superPropertyMap } from './properties'
import type { Range } from '../types'
import { facetProblems } from './facets'
import { checkClassExpr, propertiesIn, Resolver } from './classExpr'

export type Issue = { level: 'error' | 'warning'; message: string; targetId?: string }

export function validate(nodes: AppNode[], edges: AppEdge[], meta?: OntologyMeta): Issue[] {
  const issues: Issue[] = []
  const typeNames = new Map<string, string>() // classes and enumerations share one namespace
  const byId = new Map(nodes.map((n) => [n.id, n]))

  for (const n of nodes) {
    if (!n.data.label.trim()) {
      issues.push({ level: 'error', message: `A ${n.type} has no name`, targetId: n.id })
      continue
    }
    if (n.type === 'class' || n.type === 'enum') {
      const key = toLocalName(n.data.label, true)
      if (typeNames.has(key)) issues.push({ level: 'error', message: `Duplicate type name "${key}"`, targetId: n.id })
      typeNames.set(key, n.id)
    }

    if (n.type === 'class') {
      const props = new Set<string>()
      for (const dp of n.data.dataProperties) {
        const k = toLocalName(dp.name, false)
        if (!dp.name.trim()) issues.push({ level: 'error', message: `${n.data.label}: data property without a name`, targetId: n.id })
        else if (props.has(k)) issues.push({ level: 'error', message: `${n.data.label}: duplicate property "${k}"`, targetId: n.id })
        props.add(k)
        if (isEnumRange(dp.range) && byId.get(enumIdOf(dp.range))?.type !== 'enum') {
          issues.push({ level: 'error', message: `${n.data.label}.${dp.name}: its enumeration was deleted`, targetId: n.id })
        }
        if (dp.key && dp.multiple) {
          issues.push({ level: 'error', message: `${n.data.label}.${dp.name}: a key can't allow many values`, targetId: n.id })
        }
      }
      if (n.data.dataProperties.filter((p) => p.key).length > 1) {
        issues.push({ level: 'warning', message: `${n.data.label}: several keys, so an instance is identified by all of them together`, targetId: n.id })
      }

    } else if (n.type === 'enum') {
      const vals = n.data.values.filter((v) => v.trim())
      if (vals.length === 0) issues.push({ level: 'error', message: `Enumeration "${n.data.label}" has no values`, targetId: n.id })
      if (new Set(vals).size !== vals.length) {
        issues.push({ level: 'warning', message: `Enumeration "${n.data.label}" repeats a value`, targetId: n.id })
      }
      const used = nodes.some((c) => c.type === 'class' && c.data.dataProperties.some((p) => p.range === `enum:${n.id}`))
      if (!used) issues.push({ level: 'warning', message: `Enumeration "${n.data.label}" isn't used by any property`, targetId: n.id })
    }
  }

  for (const e of edges) {
    if ((e.data?.kind === 'objectProperty' || e.data?.kind === 'assertion') && !e.data.label.trim()) {
      issues.push({ level: 'error', message: 'A link has no name', targetId: e.id })
    }
  }

  if (meta) issues.push(...validateAnnotations(meta, nodes, edges))
  issues.push(...validateCharacteristics(nodes, edges))
  issues.push(...validateProperties(nodes, edges))
  issues.push(...validateDisjointness(nodes, edges))
  issues.push(...validateIndividuals(nodes, edges, !!meta?.distinctIndividuals))
  issues.push(...validateExpressivity(nodes, edges, meta))

  // subClassOf cycles
  const supers = new Map<string, string[]>()
  for (const e of edges) if (e.data?.kind === 'subClassOf') supers.set(e.source, [...(supers.get(e.source) ?? []), e.target])
  const state = new Map<string, 1 | 2>()
  const visit = (id: string): boolean => {
    if (state.get(id) === 1) return true
    if (state.get(id) === 2) return false
    state.set(id, 1)
    const cyc = (supers.get(id) ?? []).some(visit)
    state.set(id, 2)
    return cyc
  }
  for (const id of supers.keys()) {
    if (visit(id)) {
      issues.push({ level: 'error', message: 'Subclass hierarchy contains a cycle', targetId: id })
      break
    }
  }
  if (meta) issues.push(...validateOutsideTerms(meta, nodes, edges))
  return issues
}

/** Names from outside vocabularies: the prefix must be declared, and their definitions aren't the model's to change. */
function validateOutsideTerms(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): Issue[] {
  const issues: Issue[] = []
  const undeclared = (name: string) => {
    const m = /^\s*([A-Za-z][\w-]*):[^\s:/]/.exec(name)
    return m && m[1] !== (meta.prefix || 'ex') && !isOutside(meta, name) ? m[1] : null
  }
  const unknown = (name: string, what: string, targetId: string) => {
    const pre = undeclared(name)
    if (pre) issues.push({ level: 'warning', message: `${what} ${name}: “${pre}:” isn't a declared vocabulary, so it's exported as ${termRef(meta, name, what === 'Class')}; add the vocabulary under Vocabularies…`, targetId })
  }
  for (const n of nodes) {
    if (n.type === 'class') {
      unknown(n.data.label, 'Class', n.id)
      for (const dp of n.data.dataProperties) unknown(dp.name, 'Property', n.id)
    }
  }
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    unknown(e.data.label, 'Property', e.id)
    const d = e.data
    if (isOutside(meta, d.label) && (d.characteristics?.length || d.chains?.some((c) => c.length > 1) || d.superProperty?.trim() || d.equivalentProperty?.trim() || d.declaredDomain || d.declaredRange)) {
      issues.push({
        level: 'warning',
        message: `${d.label} belongs to an outside vocabulary: its characteristics, chains, super-properties and domain or range aren't exported (they'd change the vocabulary's meaning). Use a property of your own as a sub-property of it instead.`,
        targetId: e.id,
      })
    }
  }
  return issues
}

const LANG_TAG = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*$/

/** Annotation-related checks: definitions, deprecation, custom properties, language tags. */
function validateAnnotations(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): Issue[] {
  const issues: Issue[] = []
  const byId = new Map(nodes.map((n) => [n.id, n]))

  const locals = new Set<string>()
  for (const c of meta.customAnnotationProperties ?? []) {
    const local = toLocalName(c.localName || c.label, false)
    if (!c.localName.trim() && !c.label.trim()) issues.push({ level: 'error', message: 'A custom annotation property has no name' })
    else if (locals.has(local)) issues.push({ level: 'error', message: `Custom annotation property "${local}" is defined twice` })
    locals.add(local)
  }

  /** checks shared by every element's annotation list */
  const checkList = (anns: Annotation[] | undefined, where: string, targetId?: string) => {
    const prefLangs = new Set<string>()
    for (const a of anns ?? []) {
      if (!a.value.trim()) continue
      if (!propertyInfo(meta, a.property)) {
        issues.push({ level: 'warning', message: `${where}: annotation uses a deleted property (not exported)`, targetId })
      }
      if (a.lang && !LANG_TAG.test(a.lang)) {
        issues.push({ level: 'error', message: `${where}: "${a.lang}" is not a valid language tag (e.g. en, fr, en-GB)`, targetId })
      }
      if (a.property === 'skos:prefLabel') {
        const l = a.lang ?? ''
        if (prefLangs.has(l)) issues.push({ level: 'warning', message: `${where}: more than one preferred label${l ? ` in "${l}"` : ''}`, targetId })
        prefLangs.add(l)
      }
    }
  }

  checkList(meta.annotations, 'Model')
  for (const n of nodes) {
    checkList(n.data.annotations, n.data.label || n.type, n.id)
    if (n.type === 'class') {
      if (!n.data.description.trim()) {
        issues.push({ level: 'warning', message: `${n.data.label}: no definition`, targetId: n.id })
      }
      for (const p of n.data.dataProperties) checkList(p.annotations, `${n.data.label}.${p.name}`, n.id)
      // using a deprecated enumeration
      for (const p of n.data.dataProperties) {
        const en = isEnumRange(p.range) ? byId.get(enumIdOf(p.range)) : undefined
        if (en && isDeprecated(en.data.annotations) && !isDeprecated(n.data.annotations)) {
          issues.push({ level: 'warning', message: `${n.data.label}.${p.name} uses deprecated ${en.data.label}`, targetId: n.id })
        }
      }
    }
  }
  for (const e of edges) {
    const s = byId.get(e.source)
    const t = byId.get(e.target)
    checkList(e.data?.annotations, `${s?.data.label ?? '?'} → ${t?.data.label ?? '?'}`, e.id)
    // a live element pointing at a deprecated class
    if (t && s && isDeprecated(t.data.annotations) && !isDeprecated(s.data.annotations) && !isDeprecated(e.data?.annotations)) {
      issues.push({ level: 'warning', message: `${s.data.label} still links to deprecated ${t.data.label}`, targetId: e.id })
    }
  }
  return issues
}

/** Object property characteristics: conflicts per link, and links that share a name but disagree. */
function validateCharacteristics(nodes: AppNode[], edges: AppEdge[]): Issue[] {
  const issues: Issue[] = []
  const label = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'
  const byName = new Map<string, { chars: string; edgeId: string }[]>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    const where = `${label(e.source)} ${e.data.label || '(unnamed)'} ${label(e.target)}`
    const self = e.source === e.target
    for (const p of characteristicProblems(e.data.characteristics, {
      selfLink: self,
      cardinality: e.data.cardinality,
      inverse: e.data.inverse,
      label: e.data.label,
    })) {
      // only contradictions and DL violations go to the checks list; hints stay in the link panel
      if (p.level === 'error') issues.push({ level: 'error', message: `${where}: ${p.message}`, targetId: e.id })
    }
    const name = toLocalName(e.data.label, false)
    if (name) byName.set(name, [...(byName.get(name) ?? []), { chars: [...(e.data.characteristics ?? [])].sort().join(','), edgeId: e.id }])
  }
  for (const [name, list] of byName) {
    if (new Set(list.map((x) => x.chars)).size > 1) {
      issues.push({
        level: 'warning',
        message: `"${name}" is used on several links with different characteristics; OWL treats it as one property with all of them`,
        targetId: list[0].edgeId,
      })
    }
  }
  return issues
}

/** Classes that can never have members, and subclass rules that do nothing. */
function validateDisjointness(nodes: AppNode[], edges: AppEdge[]): Issue[] {
  const issues: Issue[] = []
  const label = (id: string) => nodes.find((n) => n.id === id)?.data.label || '?'
  for (const u of unsatisfiableClasses(nodes, edges)) {
    const self = u.id === u.a || u.id === u.b
    issues.push({
      level: 'error',
      message: self
        ? `${label(u.id)} is disjoint with its own superclass ${label(u.id === u.a ? u.b : u.a)}, so it can never have members`
        : `${label(u.id)} can never have members: it would be both ${label(u.a)} and ${label(u.b)}, which are disjoint`,
      targetId: u.id,
    })
  }
  for (const n of nodes) {
    if (n.type !== 'class') continue
    if (n.data.disjointSubclasses && !n.data.completeSubclasses && subclassesOf(n.id, nodes, edges).length < 2) {
      issues.push({ level: 'warning', message: `${n.data.label}: "disjoint subclasses" has no effect with fewer than two subclasses`, targetId: n.id })
    }
    if (n.data.completeSubclasses && subclassesOf(n.id, nodes, edges).length === 0) {
      issues.push({ level: 'warning', message: `${n.data.label}: "complete" is set but there are no subclasses`, targetId: n.id })
    }
  }
  return issues
}

const VALUE_PATTERNS: Partial<Record<string, RegExp>> = {
  integer: /^[+-]?\d+$/,
  decimal: /^[+-]?(\d+\.?\d*|\.\d+)$/,
  boolean: /^(true|false|1|0)$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  dateTime: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/,
}

/** Sub-properties (parents exist, no cycles, OWL 2 DL simplicity) and class restrictions. */
function validateProperties(nodes: AppNode[], edges: AppEdge[]): Issue[] {
  const issues: Issue[] = []
  const objKeys = new Set(objectProperties(edges).map((p) => propKey(p.name)))
  const dataByKey = new Map(dataProperties(nodes).map((p) => [propKey(p.name), p]))
  const nonSimple = nonSimpleProperties(nodes, edges)

  // ---- sub-properties ----
  const objMap = superPropertyMap('object', nodes, edges)
  const dataMap = superPropertyMap('data', nodes, edges)
  const reported = new Set<string>()
  const checkSuper = (name: string, parent: string | undefined, kind: 'object' | 'data', targetId: string) => {
    if (!parent?.trim() || !name.trim()) return
    const k = propKey(name)
    const once = (msg: string) => {
      if (reported.has(kind + k + msg)) return
      reported.add(kind + k + msg)
      issues.push({ level: 'error', message: msg, targetId })
    }
    const exists = kind === 'object' ? objKeys.has(propKey(parent)) : dataByKey.has(propKey(parent))
    if (!exists && !reported.has(kind + k + 'missing')) {
      reported.add(kind + k + 'missing')
      issues.push({
        level: 'warning',
        message: `${name} is a sub-property of "${parent}", which isn't used anywhere in this model (it will be exported as a property of its own)`,
        targetId,
      })
    }
    if (ancestorsOf(k, kind === 'object' ? objMap : dataMap).has(k)) once(`${name}: the sub-property chain loops back to itself`)
  }
  for (const e of edges) if (e.data?.kind === 'objectProperty') checkSuper(e.data.label, e.data.superProperty, 'object', e.id)
  for (const n of nodes) if (n.type === 'class') for (const p of n.data.dataProperties) checkSuper(p.name, p.superProperty, 'data', n.id)

  // a property above a transitive one is non-simple too, so the DL restrictions apply to it
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || e.data.characteristics?.includes('transitive')) continue
    if (!nonSimple.has(propKey(e.data.label))) continue
    const clash = (e.data.characteristics ?? []).filter((c) => ['functional', 'inverseFunctional', 'asymmetric', 'irreflexive'].includes(c))
    if (clash.length) {
      issues.push({
        level: 'error',
        message: `${e.data.label} is implied by a chain or is above a transitive property, and OWL 2 DL doesn't allow ${clash.join(' or ')} on it`,
        targetId: e.id,
      })
    }
  }

  // ---- property chains, equivalent properties, declared domain and range ----
  const classIds = new Set(nodes.filter((n) => n.type === 'class').map((n) => n.id))
  const subsumedBy = (child: string, parent: string) => selfAndAncestors(child, edges).has(parent)
  const seenProp = new Set<string>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || !e.data.label.trim()) continue
    const k = propKey(e.data.label)
    const name = e.data.label
    const once = !seenProp.has(k)
    seenProp.add(k)
    if (once) {
      for (const chain of e.data.chains ?? []) {
        if (chain.length < 2) issues.push({ level: 'error', message: `${name}: a property chain needs at least two properties`, targetId: e.id })
        for (const step of chain) {
          if (!objKeys.has(propKey(step))) issues.push({ level: 'error', message: `${name}: the chain uses "${step}", which isn't an object property in this model`, targetId: e.id })
        }
        // OWL 2 DL regularity: the property may only start or end its own chain
        if (chain.slice(1, -1).some((s) => propKey(s) === k)) {
          issues.push({ level: 'error', message: `${name}: it can only appear first or last in its own chain (OWL 2 DL)`, targetId: e.id })
        }
      }
      const eq = e.data.equivalentProperty
      if (eq?.trim()) {
        if (propKey(eq) === k) issues.push({ level: 'error', message: `${name} is equivalent to itself`, targetId: e.id })
        else if (!objKeys.has(propKey(eq))) issues.push({ level: 'warning', message: `${name} is equivalent to "${eq}", which isn't used anywhere in this model`, targetId: e.id })
      }
    }
    if (nonSimple.has(k) && !e.data.characteristics?.includes('transitive') && e.data.cardinality !== '0..*') {
      issues.push({
        level: 'warning',
        message: `${name}: the cardinality ${e.data.cardinality} isn't exported, as OWL 2 DL forbids counting a property implied by a chain (or one above it)`,
        targetId: e.id,
      })
    }
    for (const [end, declared, what] of [[e.source, e.data.declaredDomain, 'domain'], [e.target, e.data.declaredRange, 'range']] as const) {
      if (!declared) continue
      if (!classIds.has(declared)) issues.push({ level: 'error', message: `${name}: its declared ${what} class was deleted`, targetId: e.id })
      else if (!subsumedBy(end, declared)) {
        const lbl = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'
        issues.push({
          level: 'warning',
          message: `${lbl(e.source)} ${name} ${lbl(e.target)}: ${lbl(end)} isn't a subclass of the declared ${what} ${lbl(declared)}, so a reasoner will infer every ${lbl(end)} with this link is one`,
          targetId: e.id,
        })
      }
    }
  }
  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) {
      const eq = p.equivalentProperty
      if (!eq?.trim() || !p.name.trim()) continue
      if (propKey(eq) === propKey(p.name)) issues.push({ level: 'error', message: `${p.name} is equivalent to itself`, targetId: n.id })
      else if (!dataByKey.has(propKey(eq))) issues.push({ level: 'warning', message: `${p.name} is equivalent to "${eq}", which isn't used anywhere in this model`, targetId: n.id })
    }
  }

  // ---- a sub-property used outside its parent's domain ----
  const a = (word: string) => (/^[AEIOU]/i.test(word) ? `an ${word}` : `a ${word}`)
  // every value of a sub-property is a value of its parent, so the parent's domain applies to it too: a reasoner
  // infers that anything with the sub-property belongs to one of the parent's classes (or finds a contradiction)
  const labelOf = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'
  const inDomain = (cls: string, domain: string[]) => domain.some((d) => subsumedBy(cls, d))
  const dataDomain = new Map<string, string[]>()
  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) if (p.name.trim()) dataDomain.set(propKey(p.name), [...(dataDomain.get(propKey(p.name)) ?? []), n.id])
  }
  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const p of n.data.dataProperties) {
      const domain = p.superProperty?.trim() ? dataDomain.get(propKey(p.superProperty)) : undefined
      if (!domain?.length || inDomain(n.id, domain)) continue
      issues.push({
        level: 'warning',
        message: `${n.data.label}.${p.name} is a sub-property of ${p.superProperty}, which only ${domain.map(labelOf).join(', ')} have: a reasoner will infer that every ${n.data.label} with ${a(p.name)} is one of those (add ${p.superProperty} to ${n.data.label} as well)`,
        targetId: n.id,
      })
    }
  }
  const objDomain = new Map<string, string[]>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || !e.data.label.trim()) continue
    const k = propKey(e.data.label)
    objDomain.set(k, e.data.declaredDomain ? [e.data.declaredDomain] : [...(objDomain.get(k) ?? []), e.source])
  }
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || !e.data.superProperty?.trim()) continue
    const domain = objDomain.get(propKey(e.data.superProperty))
    if (!domain?.length || inDomain(e.source, domain)) continue
    issues.push({
      level: 'warning',
      message: `${labelOf(e.source)} ${e.data.label}: it is a sub-property of ${e.data.superProperty}, whose links start only from ${[...new Set(domain)].map(labelOf).join(', ')}, so a reasoner will infer every ${labelOf(e.source)} with this link is one of those`,
      targetId: e.id,
    })
  }

  // ---- class restrictions (and individuals' memberships given as restrictions) ----
  for (const n of nodes) {
    const list = n.type === 'class' ? n.data.restrictions : n.type === 'individual' ? n.data.typeRestrictions : undefined
    for (const r of list ?? []) {
      const where = `${n.data.label}: ${restrictionText(r, nodes)}`
      const err = (m: string) => issues.push({ level: 'error', message: `${where} — ${m}`, targetId: n.id })
      if (!r.property.trim()) {
        issues.push({ level: 'error', message: `${n.data.label}: a restriction has no property`, targetId: n.id })
        continue
      }
      const k = propKey(r.property)
      if (r.propertyKind === 'object' ? !objKeys.has(k) : !dataByKey.has(k)) err("that property isn't in the model any more")
      const x = r.propertyKind === 'object' ? r.fillerExpr : undefined
      if (x) {
        const isClass = (id: string) => nodes.find((y) => y.id === id)?.type === 'class'
        if (x.op === 'nested') {
          if (!x.property.trim()) err('the nested restriction has no property')
          else if (!objKeys.has(propKey(x.property))) err(`the nested property ${x.property} isn't in the model`)
          if (x.quantifier === 'value' ? nodes.find((y) => y.id === x.target)?.type !== 'individual' : x.target && !isClass(x.target)) {
            err(`the nested restriction's ${x.quantifier === 'value' ? 'individual' : 'class'} is missing`)
          }
        } else {
          if (x.classes.some((c) => !isClass(c))) err('a class in its expression was deleted')
          if (x.op === 'not' && x.classes.length !== 1) err('"not" takes one class')
          if (x.op !== 'not' && x.classes.length < 2) err(`"${x.op}" needs at least two classes`)
        }
      } else if (r.filler) {
        const want = r.propertyKind === 'object' && r.quantifier === 'value' ? 'individual' : 'class'
        if (r.propertyKind === 'object' && nodes.find((x) => x.id === r.filler)?.type !== want) err(`its ${want} was deleted`)
        if (r.propertyKind === 'data' && isEnumRange(r.filler as Range) && nodes.find((x) => x.id === enumIdOf(r.filler as `enum:${string}`))?.type !== 'enum') {
          err('its enumeration was deleted')
        }
      }
      if (r.quantifier === 'value') {
        if (r.propertyKind === 'object') {
          if (!r.filler) err('pick the individual it must have as a value')
        } else if (!r.value?.trim()) err('no value given')
        else {
          const range = dataByKey.get(k)?.range
          if (range && isEnumRange(range)) {
            const en = nodes.find((x) => x.id === enumIdOf(range))
            if (en?.type === 'enum' && !en.data.values.includes(r.value)) err(`"${r.value}" isn't one of ${en.data.label}'s values`)
          } else if (range && VALUE_PATTERNS[range] && !VALUE_PATTERNS[range]!.test(r.value.trim())) {
            issues.push({ level: 'warning', message: `${where} — "${r.value}" doesn't look like a${range === 'integer' ? 'n' : ''} ${range}`, targetId: n.id })
          }
        }
      }
      if (isCounted(r.quantifier)) {
        if (r.count === undefined || !Number.isInteger(r.count) || r.count < 0) err('needs a whole number')
        if (r.propertyKind === 'object' && nonSimple.has(k)) err("OWL 2 DL doesn't allow counting the values of a transitive property, one implied by a chain, or one above them")
      }
    }
  }
  return issues
}

/**
 * Individuals: names, classes, values and facts. Also a small consistency check: an individual can't belong to two
 * disjoint classes, and a closed (oneOf) class can't have members it doesn't list.
 */
function validateIndividuals(nodes: AppNode[], edges: AppEdge[], distinct: boolean): Issue[] {
  const a = (word: string) => (/^[AEIOU]/i.test(word) ? `an ${word}` : `a ${word}`)
  const issues: Issue[] = []
  const individuals = nodes.filter((n) => n.type === 'individual')
  if (!individuals.length && !nodes.some((n) => n.type === 'class' && n.data.enumerated)) return issues
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const label = (id: string) => byId.get(id)?.data.label ?? '?'

  // individuals share the model's namespace with classes, enumerations and properties
  const taken = new Map<string, string>()
  for (const n of nodes) if (n.type !== 'individual' && n.data.label.trim()) taken.set(toLocalName(n.data.label, true).toLowerCase(), `the ${n.type === 'class' ? 'class' : 'enumeration'} ${n.data.label}`)
  for (const p of [...objectProperties(edges), ...dataProperties(nodes)]) taken.set(propKey(p.name).toLowerCase(), `the property ${p.name}`)
  const seen = new Set<string>()
  const pairs = disjointPairs(nodes, edges)
  for (const n of individuals) {
    if (n.type !== 'individual' || !n.data.label.trim()) continue
    const name = n.data.label
    const local = individualLocalName(name)
    if (seen.has(local)) issues.push({ level: 'error', message: `Two individuals are both named "${local}"`, targetId: n.id })
    seen.add(local)
    const clash = taken.get(local.toLowerCase())
    if (clash) issues.push({ level: 'warning', message: `Individual ${name} has the same name as ${clash}; give it its own name (OWL 2 DL allows this only as punning)`, targetId: n.id })

    // classes, and whether any two of them are disjoint
    const types = edges.filter((e) => e.data?.kind === 'instanceOf' && e.source === n.id).map((e) => e.target)
    if (!types.length) issues.push({ level: 'warning', message: `Individual ${name} isn't an instance of any class`, targetId: n.id })
    const all = classesOfIndividual(n.id, nodes, edges)
    const bad = pairs.find((p) => all.has(p.a) && all.has(p.b))
    if (bad) {
      issues.push({
        level: 'error',
        message: `Individual ${name} is both ${a(label(bad.a))} and ${a(label(bad.b))}, which are disjoint: the ontology is inconsistent`,
        targetId: n.id,
      })
    }
    for (const c of all) {
      const cls = byId.get(c)
      if (cls?.type === 'class' && cls.data.enumerated && !types.includes(c) && !membersOf(c, nodes, edges).some((m) => m.id === n.id)) {
        issues.push({ level: 'error', message: `Individual ${name} is ${a(cls.data.label)}, whose members are only the individuals it lists`, targetId: n.id })
      }
    }

    // data values: known property, right kind of value, not too many
    const cands = valueCandidates(n.id, nodes, edges)
    const counts = new Map<string, number>()
    for (const v of n.data.values) {
      if (!v.property.trim()) {
        issues.push({ level: 'error', message: `${name}: a value has no property`, targetId: n.id })
        continue
      }
      const k = propKey(v.property)
      counts.set(k, (counts.get(k) ?? 0) + 1)
      const c = cands.find((x) => propKey(x.name) === k)
      const where = `${name}.${v.property}`
      if (!c) {
        issues.push({ level: 'error', message: `${where}: no data property with this name`, targetId: n.id })
        continue
      }
      if (!c.fits && types.length) {
        issues.push({ level: 'warning', message: `${where}: none of ${name}'s classes has this property, so a reasoner will infer it belongs to the classes that do`, targetId: n.id })
      }
      if (!v.value.trim()) issues.push({ level: 'warning', message: `${where}: empty value (not exported)`, targetId: n.id })
      else if (c.range && isEnumRange(c.range)) {
        const en = byId.get(enumIdOf(c.range))
        if (en?.type === 'enum' && !en.data.values.includes(v.value)) issues.push({ level: 'error', message: `${where}: "${v.value}" isn't one of ${en.data.label}'s values`, targetId: n.id })
      } else if (c.range && VALUE_PATTERNS[c.range] && !VALUE_PATTERNS[c.range]!.test(v.value.trim())) {
        issues.push({ level: 'error', message: `${where}: "${v.value}" isn't a valid ${c.range}`, targetId: n.id })
      }
      if (v.lang && !LANG_TAG.test(v.lang)) issues.push({ level: 'error', message: `${where}: "${v.lang}" is not a valid language tag`, targetId: n.id })
    }
    for (const [k, count] of counts) {
      const c = cands.find((x) => propKey(x.name) === k)
      if (c?.fits && !c.multiple && count > 1) issues.push({ level: 'error', message: `${name}.${c.name}: ${count} values, but the property allows only one`, targetId: n.id })
    }
  }

  // same and different
  for (const n of individuals) {
    if (n.type !== 'individual') continue
    for (const sid of n.data.sameAs ?? []) {
      if (n.data.differentFrom?.includes(sid) && n.id < sid) {
        issues.push({ level: 'error', message: `${n.data.label} is said to be both the same as and different from ${label(sid)}: the ontology is inconsistent`, targetId: n.id })
      } else if (distinct && n.id < sid) {
        issues.push({ level: 'error', message: `${n.data.label} is the same as ${label(sid)}, but every individual is declared different: the ontology is inconsistent`, targetId: n.id })
      }
    }
    // negative facts: known property, a target, and not contradicted by a stated fact
    for (const f of n.data.negatives ?? []) {
      const where = `${n.data.label} not ${f.property || '…'}`
      if (!f.property.trim()) {
        issues.push({ level: 'error', message: `${n.data.label}: a negative fact has no property`, targetId: n.id })
        continue
      }
      const known = f.kind === 'object' ? objectProperties(edges).some((x) => propKey(x.name) === propKey(f.property)) : dataProperties(nodes).some((x) => propKey(x.name) === propKey(f.property))
      if (!known) issues.push({ level: 'error', message: `${where}: no ${f.kind} property with this name`, targetId: n.id })
      if (f.kind === 'object') {
        if (byId.get(f.target ?? '')?.type !== 'individual') issues.push({ level: 'error', message: `${where}: pick the individual it is not related to`, targetId: n.id })
        else if (edges.some((e) => e.data?.kind === 'assertion' && e.source === n.id && e.target === f.target && propKey(e.data.label) === propKey(f.property))) {
          issues.push({ level: 'error', message: `${n.data.label} ${f.property} ${label(f.target!)} is stated both as a fact and as false: the ontology is inconsistent`, targetId: n.id })
        }
      } else if (!f.value?.trim()) issues.push({ level: 'error', message: `${where}: no value given`, targetId: n.id })
      else if (n.data.values.some((v) => propKey(v.property) === propKey(f.property) && v.value.trim() === f.value!.trim())) {
        issues.push({ level: 'error', message: `${n.data.label}.${f.property} = ${f.value} is stated both as a value and as false: the ontology is inconsistent`, targetId: n.id })
      }
    }
  }

  // facts between individuals
  for (const e of edges) {
    if (e.data?.kind !== 'assertion' || !e.data.label.trim()) continue
    const opts = assertionCandidates(e.source, e.target, nodes, edges)
    const o = opts.find((x) => propKey(x.name) === propKey(e.data!.label))
    const where = `${label(e.source)} ${e.data.label} ${label(e.target)}`
    if (!o) issues.push({ level: 'error', message: `${where}: no object property with this name`, targetId: e.id })
    else if (!o.fits && classesOfIndividual(e.source, nodes, edges).size && classesOfIndividual(e.target, nodes, edges).size) {
      issues.push({ level: 'warning', message: `${where}: no ${e.data.label} link joins their classes, so a reasoner will infer extra classes for them`, targetId: e.id })
    }
  }
  // functional properties: one value per individual (two different named values mean they're the same thing)
  const functional = new Set(
    edges
      .filter((e) => e.data?.kind === 'objectProperty' && e.data.characteristics?.includes('functional'))
      .map((e) => propKey(e.data!.label)),
  )
  const byPair = new Map<string, Set<string>>()
  for (const e of edges) {
    if (e.data?.kind !== 'assertion' || !functional.has(propKey(e.data.label))) continue
    const k = `${e.source}|${propKey(e.data.label)}`
    byPair.set(k, (byPair.get(k) ?? new Set()).add(e.target))
  }
  for (const [k, targets] of byPair) {
    if (targets.size < 2) continue
    const [src, prop] = k.split('|')
    const ts = [...targets]
    const declaredDifferent = ts.some((t) => ts.some((u) => {
      const n = byId.get(t)
      return n?.type === 'individual' && !!n.data.differentFrom?.includes(u)
    }))
    issues.push(
      distinct || declaredDifferent
        ? {
            level: 'error',
            message: `${label(src)} has ${targets.size} values for the functional property ${prop}, but they are declared different individuals: the ontology is inconsistent`,
            targetId: src,
          }
        : {
            level: 'warning',
            message: `${label(src)} has ${targets.size} values for the functional property ${prop}, so a reasoner will conclude ${[...targets].map(label).join(' and ')} are the same individual`,
            targetId: src,
          },
    )
  }

  // closed classes
  for (const n of nodes) {
    if (n.type === 'class' && n.data.enumerated && membersOf(n.id, nodes, edges).length === 0) {
      issues.push({ level: 'error', message: `${n.data.label} lists its members (owl:oneOf) but has no individuals: it can never have any members`, targetId: n.id })
    }
  }
  return issues
}

/** Limits on values (facets), disjoint properties and class axioms written as class expressions. */
function validateExpressivity(nodes: AppNode[], edges: AppEdge[], meta?: OntologyMeta): Issue[] {
  const issues: Issue[] = []
  const objNames = new Set(objectProperties(edges).map((p) => propKey(p.name)))
  const dataNames = new Set(dataProperties(nodes).map((p) => propKey(p.name)))
  const nonSimple = nonSimpleProperties(nodes, edges)
  const outside = (name: string) => !!meta && isOutside(meta, name)

  /** a "disjoint with" list on a property: names that exist, of the same kind, not itself or above it */
  const disjointChecks = (owner: string, name: string, list: string[] | undefined, kind: 'object' | 'data', targetId: string) => {
    if (!list?.length) return
    const names = kind === 'object' ? objNames : dataNames
    const supers = ancestorsOf(propKey(name), superPropertyMap(kind, nodes, edges))
    if (outside(name)) {
      issues.push({ level: 'warning', message: `${owner}: ${name} belongs to an outside vocabulary, so “disjoint with” isn't exported for it; state it on the other property instead`, targetId })
      return
    }
    for (const other of list) {
      if (!other.trim()) continue
      const k = propKey(other)
      if (k === propKey(name)) issues.push({ level: 'error', message: `${owner}: ${name} can't be disjoint with itself`, targetId })
      else if (supers.has(k) || ancestorsOf(k, superPropertyMap(kind, nodes, edges)).has(propKey(name))) {
        issues.push({ level: 'error', message: `${owner}: ${name} and ${other} are disjoint, but one is a sub-property of the other, so ${name} could never be used`, targetId })
      } else if (!names.has(k) && !outside(other)) {
        const wrongKind = (kind === 'object' ? dataNames : objNames).has(k)
        issues.push({ level: 'error', message: wrongKind ? `${owner}: ${name} is ${kind === 'object' ? 'an object' : 'a data'} property, so it can only be disjoint with another ${kind === 'object' ? 'link' : 'data property'}, not ${other}` : `${owner}: “disjoint with” names ${other}, which isn't a property in the model`, targetId })
      } else if (kind === 'object' && (nonSimple.has(propKey(name)) || nonSimple.has(k))) {
        issues.push({ level: 'error', message: `${owner}: ${nonSimple.has(propKey(name)) ? name : other} is transitive (or built from a chain), and OWL 2 doesn't allow such properties to be disjoint with others`, targetId })
      }
    }
  }

  for (const n of nodes) {
    if (n.type !== 'class') continue
    for (const dp of n.data.dataProperties) {
      if (!dp.name.trim()) continue
      for (const problem of facetProblems(dp.facets, dp.range)) issues.push({ level: 'error', message: `${n.data.label}.${dp.name}: ${problem}`, targetId: n.id })
      if (dp.range === 'date' && dp.facets && Object.values(dp.facets).some((v) => v !== undefined && v !== '')) {
        issues.push({ level: 'warning', message: `${n.data.label}.${dp.name}: the reasoner ignores limits on dates (OWL has no plain date type; use dateTime for that); the data check still applies them`, targetId: n.id })
      }
      disjointChecks(n.data.label, dp.name, dp.disjointWith, 'data', n.id)
    }
  }
  const seen = new Set<string>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || !e.data.disjointWith?.length) continue
    const k = `${propKey(e.data.label)}|${e.data.disjointWith.join(',')}`
    if (seen.has(k)) continue
    seen.add(k)
    disjointChecks(e.data.label, e.data.label, e.data.disjointWith, 'object', e.id)
  }

  // written axioms: they must parse against the model
  if (nodes.some((n) => n.type === 'class' && n.data.axioms?.some((a) => a.text.trim()))) {
    const resolver = new Resolver(meta ?? { name: '', baseIri: 'https://example.org/model', prefix: 'ex' }, nodes, edges)
    for (const n of nodes) {
      if (n.type !== 'class') continue
      ;(n.data.axioms ?? []).forEach((ax, i) => {
        const where = `${n.data.label}: ${ax.kind === 'equivalentTo' ? 'definition' : 'condition'} ${i + 1}`
        if (!ax.text.trim()) {
          issues.push({ level: 'warning', message: `${where} is empty`, targetId: n.id })
          return
        }
        const { expr, error } = checkClassExpr(ax.text, resolver)
        if (error) {
          issues.push({ level: 'error', message: `${where}: ${error.message} (at character ${error.pos + 1}); it's left out of the export`, targetId: n.id })
          return
        }
        for (const u of propertiesIn(expr!)) {
          if (u.counted && u.kind === 'object' && nonSimple.has(propKey(u.name))) {
            issues.push({ level: 'error', message: `${where}: counts values of ${u.name}, which is transitive (or built from a chain); OWL 2 doesn't allow that, so it's left out of the export`, targetId: n.id })
            break
          }
        }
      })
    }
  }
  return issues
}
