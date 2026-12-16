import type { Annotation, AppEdge, AppNode, Cardinality, ClassNodeT, FillerExpr, OntologyMeta, Range, Restriction, XsdType } from '../types'
import { annotationProperties, propertyInfo, turtleValue, usable } from './annotations'
import { CHARACTERISTIC_INFO } from './characteristics'
import { disjointPairs, subclassesOf } from './disjoint'
import { CHARACTERISTICS, type Characteristic } from '../types'
import { importsOf, isOutside, termRef, vocabularyPrefixes } from './terms'
import { enumIdOf, isEnum, isEnumRange, autoPropName, superclassesOf, individualLocalName, membersOf } from './model'
import { dataProperties, isCounted, nonSimpleProperties, propKey } from './properties'
import { facetDatatype, hasFacets } from './facets'
import { checkClassExpr, exprTurtle, propertiesIn, Resolver } from './classExpr'

export { esc, lit } from './literals'
import { lit } from './literals'
const nn = (n: number) => `"${n}"^^xsd:nonNegativeInteger`

/** A data value as a Turtle literal, typed by the property's range (strings may carry a language). */
export function valueLiteral(value: string, range: Range | undefined, lang?: string): string {
  const v = value.trim()
  if (!range || range === 'string' || isEnumRange(range)) return lang && (!range || range === 'string') ? `${lit(v)}@${lang}` : lit(v)
  return `${lit(v)}^^xsd:${range}`
}

function domainExpr(classes: string[]): string {
  const uniq = [...new Set(classes)]
  return uniq.length === 1 ? uniq[0] : `[ a owl:Class ; owl:unionOf ( ${uniq.join(' ')} ) ]`
}

function cardinalityRestriction(prop: string, card: Cardinality, onClass?: string): string | null {
  const q = onClass ? 'Qualified' : ''
  const qc = (k: string) => (onClass ? `owl:${k}${q}Cardinality` : `owl:${k}Cardinality`)
  const on = onClass ? ` ; owl:onClass ${onClass}` : ''
  const exact = onClass ? 'owl:qualifiedCardinality' : 'owl:cardinality'
  switch (card) {
    case '1':
      return `[ a owl:Restriction ; owl:onProperty ${prop} ; ${exact} ${nn(1)}${on} ]`
    case '0..1':
      return `[ a owl:Restriction ; owl:onProperty ${prop} ; ${qc('max')} ${nn(1)}${on} ]`
    case '1..*':
      return `[ a owl:Restriction ; owl:onProperty ${prop} ; ${qc('min')} ${nn(1)}${on} ]`
    default:
      return null
  }
}

/**
 * Serialise the model as OWL 2 in Turtle.
 * Ontology classes become owl:Class; data properties become owl:DatatypeProperty with
 * per-class cardinality restrictions; class→class links become owl:ObjectProperty.
 */
export function toTurtle(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): string {
  const base = meta.baseIri.replace(/[#/]+$/, '')
  const p = meta.prefix || 'ex'
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const classes = nodes.filter((n): n is ClassNodeT => n.type === 'class')
  const cls = (n: AppNode) => termRef(meta, n.data.label, true)
  const ind = (n: AppNode) => `${p}:${individualLocalName(n.data.label)}`
  /** a property's name as Turtle writes it */
  const P = (name: string) => termRef(meta, name, false)
  /** outside vocabularies' terms are used, not defined: the export doesn't restate their definitions */
  const outsideRefs = new Set<string>()
  const outsideRef = (name: string, upperFirst: boolean) => {
    const ref = termRef(meta, name, upperFirst)
    if (isOutside(meta, name)) outsideRefs.add(ref)
    return ref
  }

  // ---- annotations ----
  const usedAnnotationProps = new Set<string>()
  /** "    curie value" lines for an element's annotations (plus its definition). */
  const annLines = (anns: Annotation[] | undefined, definition?: string): string[] => {
    const lines: string[] = []
    if (definition?.trim()) {
      lines.push(`    skos:definition ${lit(definition)}`)
      usedAnnotationProps.add('skos:definition')
    }
    for (const a of usable(meta, anns)) {
      const info = propertyInfo(meta, a.property)!
      usedAnnotationProps.add(info.curie)
      lines.push(`    ${info.curie} ${turtleValue(info, a)}`)
    }
    return lines
  }
  /** Annotations on a statement (OWL axiom annotation via owl:Axiom). */
  const axiomAnnotation = (s: string, prop: string, o: string, anns: Annotation[] | undefined, definition?: string) => {
    const lines = annLines(anns, definition)
    if (lines.length === 0) return null
    return [
      '[] a owl:Axiom',
      `    owl:annotatedSource ${s}`,
      `    owl:annotatedProperty ${prop}`,
      `    owl:annotatedTarget ${o}`,
      ...lines,
    ].join(' ;\n') + ' .'
  }

  const header = [`<${base}> a owl:Ontology`, `    rdfs:label ${lit(meta.name)}`]
  if (meta.version) header.push(`    owl:versionInfo ${lit(meta.version)}`)
  for (const iri of importsOf(meta)) header.push(`    owl:imports <${iri}>`)
  header.push(...annLines(meta.annotations))

  const body: string[] = ['# ---------- Classes ----------']

  // Restrictions collected per class, emitted as rdfs:subClassOf.
  const restrictions = new Map<string, string[]>()
  const addRestriction = (c: string, r: string | null) => {
    if (r) restrictions.set(c, [...(restrictions.get(c) ?? []), r])
  }

  // Data properties (grouped by name; same name on several classes = one property, union domain)
  const dataProps = new Map<string, { range: string; domains: string[]; ann: Set<string>; supers: Set<string>; equiv: Set<string>; disjoint: Set<string> }>()
  const keys = new Map<string, string[]>()
  const rangeIri = (r: Range) => {
    if (!isEnumRange(r)) return `xsd:${r}`
    const en = byId.get(enumIdOf(r))
    return en ? termRef(meta, en.data.label, true) : 'xsd:string'
  }
  for (const c of classes) {
    for (const dp of c.data.dataProperties) {
      if (!dp.name.trim()) continue // unfinished row in the inspector
      const prop = outsideRef(dp.name, false)
      if (dp.key) keys.set(cls(c), [...(keys.get(cls(c)) ?? []), prop])
      const entry = dataProps.get(prop) ?? { range: rangeIri(dp.range), domains: [], ann: new Set<string>(), supers: new Set<string>(), equiv: new Set<string>(), disjoint: new Set<string>() }
      entry.domains.push(cls(c))
      if (dp.superProperty?.trim()) entry.supers.add(P(dp.superProperty))
      if (dp.equivalentProperty?.trim()) entry.equiv.add(P(dp.equivalentProperty))
      for (const d of dp.disjointWith ?? []) if (d.trim() && propKey(d) !== propKey(dp.name)) entry.disjoint.add(P(d))
      for (const l of annLines(dp.annotations, dp.description)) entry.ann.add(l)
      dataProps.set(prop, entry)
      const card = dp.required ? (dp.multiple ? '1..*' : '1') : dp.multiple ? '0..*' : '0..1'
      addRestriction(cls(c), cardinalityRestriction(prop, card))
      // limits on the values (facets): every value of it, on this class, is in the restricted type
      if (hasFacets(dp.facets) && !isEnumRange(dp.range)) {
        addRestriction(cls(c), `[ a owl:Restriction ; owl:onProperty ${prop} ; owl:allValuesFrom ${facetDatatype(dp.range as XsdType, dp.facets!)} ]`)
      }
    }
  }

  // Object properties + subclass axioms
  const objProps = new Map<
    string,
    { domains: string[]; ranges: string[]; inverse: string; ann: Set<string>; chars: Set<Characteristic>; supers: Set<string>; equiv: Set<string>; chains: Set<string>; disjoint: Set<string>; domain?: string; range?: string }
  >()
  const pname = P
  // OWL 2 DL: no cardinality limits on non-simple properties (transitive ones and everything above them)
  const nonSimpleKeys = nonSimpleProperties(nodes, edges)
  const nonSimple = new Set<string>()
  const superOf = new Map<string, string[]>()
  const restrictionCandidates: { c: string; prop: string; card: Cardinality; target: string }[] = []
  const axiomAnnotations: string[] = []
  for (const e of edges) {
    const s = byId.get(e.source)
    const t = byId.get(e.target)
    if (!s || !t || !e.data) continue
    if (e.data.kind === 'subClassOf' && s.type === 'class' && t.type === 'class') {
      superOf.set(cls(s), [...(superOf.get(cls(s)) ?? []), cls(t)])
      const ax = axiomAnnotation(cls(s), 'rdfs:subClassOf', cls(t), e.data.annotations, e.data.description)
      if (ax) axiomAnnotations.push(ax)
    } else if (e.data.kind === 'objectProperty' && s.type === 'class' && t.type === 'class') {
      const name = e.data.label || autoPropName(s.data.label, t.data.label, e.source === e.target)
      const prop = outsideRef(name, false)
      if (nonSimpleKeys.has(propKey(name))) nonSimple.add(prop)
      const entry = objProps.get(prop) ?? {
        domains: [], ranges: [], inverse: '', ann: new Set<string>(), chars: new Set<Characteristic>(), supers: new Set<string>(), equiv: new Set<string>(), chains: new Set<string>(), disjoint: new Set<string>(),
      }
      if (e.data.superProperty?.trim()) entry.supers.add(P(e.data.superProperty))
      if (e.data.equivalentProperty?.trim()) entry.equiv.add(pname(e.data.equivalentProperty))
      for (const d of e.data.disjointWith ?? []) if (d.trim() && propKey(d) !== propKey(name)) entry.disjoint.add(pname(d))
      for (const chain of e.data.chains ?? []) {
        const names = chain.filter((x) => x.trim())
        if (names.length > 1) entry.chains.add(`( ${names.map(pname).join(' ')} )`)
      }
      const dd = e.data.declaredDomain ? byId.get(e.data.declaredDomain) : undefined
      const dr = e.data.declaredRange ? byId.get(e.data.declaredRange) : undefined
      if (dd?.type === 'class') entry.domain = cls(dd)
      if (dr?.type === 'class') entry.range = cls(dr)
      for (const ch of e.data.characteristics ?? []) entry.chars.add(ch)
      entry.domains.push(cls(s))
      entry.ranges.push(cls(t))
      if (e.data.inverse) {
        entry.inverse = outsideRef(e.data.inverse, false)
        if (nonSimpleKeys.has(propKey(e.data.inverse))) nonSimple.add(entry.inverse)
      }
      for (const l of annLines(e.data.annotations, e.data.description)) entry.ann.add(l)
      objProps.set(prop, entry)
      restrictionCandidates.push({ c: cls(s), prop, card: e.data.cardinality, target: cls(t) })
    }
  }

  for (const r of restrictionCandidates) {
    if (nonSimple.has(r.prop)) continue
    const declared = objProps.get(r.prop)
    // with a declared domain or range the links' own classes aren't in rdfs:domain/range any more; an "at least 0"
    // restriction (always true, so no new inferences) records which classes the property links
    if (r.card === '0..*' && (declared?.domain || declared?.range || outsideRefs.has(r.prop))) {
      addRestriction(r.c, `[ a owl:Restriction ; owl:onProperty ${r.prop} ; owl:minQualifiedCardinality ${nn(0)} ; owl:onClass ${r.target} ]`)
    } else addRestriction(r.c, cardinalityRestriction(r.prop, r.card, r.target))
  }

  // Class restrictions: necessary conditions (rdfs:subClassOf) and definitions (owl:equivalentClass)
  const dataRange = new Map(dataProperties(nodes).map((d) => [propKey(d.name), d.range]))
  const restrictionProps = new Map<string, 'object' | 'data'>()
  const definitions = new Map<string, string>()
  /** a class expression filler: complement, union, intersection or a nested restriction (null if a class is gone) */
  const fillerExpr = (x: FillerExpr): string | null => {
    if (x.op === 'nested') {
      if (!x.property.trim()) return null
      const prop = P(x.property)
      restrictionProps.set(prop, 'object')
      const t = byId.get(x.target)
      if (x.quantifier === 'value') return t?.type === 'individual' ? `[ a owl:Restriction ; owl:onProperty ${prop} ; owl:hasValue ${ind(t)} ]` : null
      const target = !x.target ? 'owl:Thing' : t?.type === 'class' ? cls(t) : null
      if (!target) return null
      return `[ a owl:Restriction ; owl:onProperty ${prop} ; ${x.quantifier === 'some' ? 'owl:someValuesFrom' : 'owl:allValuesFrom'} ${target} ]`
    }
    const members = x.classes.map((id) => byId.get(id))
    if (!members.length || members.some((m) => m?.type !== 'class')) return null
    const names = members.map((m) => cls(m!))
    if (x.op === 'not') return `[ a owl:Class ; owl:complementOf ${names[0]} ]`
    if (names.length === 1) return names[0]
    return `[ a owl:Class ; ${x.op === 'or' ? 'owl:unionOf' : 'owl:intersectionOf'} ( ${names.join(' ')} ) ]`
  }
  const restrictionExpr = (r: Restriction): string | null => {
    if (!r.property.trim()) return null
    const prop = P(r.property)
    restrictionProps.set(prop, r.propertyKind)
    const head = `[ a owl:Restriction ; owl:onProperty ${prop} ; `
    const obj = r.propertyKind === 'object'
    if (r.quantifier === 'value' && obj) {
      // an object property's value is an individual
      const n = byId.get(r.filler)
      return n?.type === 'individual' ? `${head}owl:hasValue ${ind(n)} ]` : null
    }
    const filler = obj && r.fillerExpr
      ? fillerExpr(r.fillerExpr)
      : !r.filler
      ? obj ? 'owl:Thing' : 'rdfs:Literal'
      : obj
        ? (() => { const n = byId.get(r.filler); return n ? cls(n) : null })()
        : rangeIri(r.filler as Range)
    if (filler === null) return null // its class was deleted (the checks report it)
    if (r.quantifier === 'some') return `${head}owl:someValuesFrom ${filler} ]`
    if (r.quantifier === 'only') return `${head}owl:allValuesFrom ${filler} ]`
    if (r.quantifier === 'value') {
      const range = dataRange.get(propKey(r.property))
      const typed = range && !isEnumRange(range) && range !== 'string' ? `^^xsd:${range as XsdType}` : ''
      return `${head}owl:hasValue ${lit(r.value ?? '')}${typed} ]`
    }
    if (!isCounted(r.quantifier) || r.count === undefined || r.count < 0 || nonSimple.has(prop) || nonSimpleKeys.has(propKey(r.property))) return null
    const kw = r.quantifier === 'exactly' ? '' : r.quantifier
    if (!r.filler) return `${head}owl:${kw}${kw ? 'C' : 'c'}ardinality ${nn(r.count)} ]`
    const kq = kw ? `${kw}QualifiedCardinality` : 'qualifiedCardinality'
    return `${head}owl:${kq} ${nn(r.count)} ; ${obj ? 'owl:onClass' : 'owl:onDataRange'} ${filler} ]`
  }
  for (const c of classes) {
    const rs = c.data.restrictions ?? []
    for (const r of rs.filter((x) => !x.defining)) addRestriction(cls(c), restrictionExpr(r))
    const defining = rs.filter((x) => x.defining).map(restrictionExpr).filter((x): x is string => !!x)
    if (defining.length) {
      // a defined class: its direct superclasses plus the defining restrictions, necessary and sufficient
      const parts = [...superclassesOf(c.id, nodes, edges).map(cls), ...defining]
      definitions.set(cls(c), parts.length === 1 ? parts[0] : `[ a owl:Class ; owl:intersectionOf ( ${parts.join(' ')} ) ]`)
    }
  }

  // class axioms written as class expressions (Manchester syntax); ones that don't parse are left out (the checks say why)
  const axiomLines = new Map<string, string[]>()
  if (classes.some((c) => c.data.axioms?.some((a) => a.text.trim()))) {
    const resolver = new Resolver(meta, nodes, edges)
    for (const c of classes) {
      for (const ax of c.data.axioms ?? []) {
        if (!ax.text.trim()) continue
        const { expr } = checkClassExpr(ax.text, resolver)
        if (!expr) continue
        // no counting on non-simple properties in OWL 2 DL (the checks report it)
        if (propertiesIn(expr).some((u) => u.counted && u.kind === 'object' && nonSimpleKeys.has(propKey(u.name)))) continue
        const ttl = exprTurtle(expr, resolver, (prop, kind) => {
          if (!restrictionProps.has(prop)) restrictionProps.set(prop, kind)
        })
        const line = `    ${ax.kind === 'equivalentTo' ? 'owl:equivalentClass' : 'rdfs:subClassOf'} ${ttl}`
        axiomLines.set(cls(c), [...(axiomLines.get(cls(c)) ?? []), line])
      }
    }
  }

  for (const c of classes) {
    const id = cls(c)
    // an outside class: only what this model says about it (its superclasses here, restrictions, keys)
    const lines = isOutside(meta, c.data.label)
      ? [`${id} a owl:Class`]
      : [`${id} a owl:Class`, `    rdfs:label ${lit(c.data.label)}`, ...annLines(c.data.annotations, c.data.description)]
    for (const sup of superOf.get(id) ?? []) lines.push(`    rdfs:subClassOf ${sup}`)
    for (const r of restrictions.get(id) ?? []) lines.push(`    rdfs:subClassOf ${r}`)
    const def = definitions.get(id)
    if (def) lines.push(`    owl:equivalentClass ${def}`)
    lines.push(...(axiomLines.get(id) ?? []))
    // a closed class: exactly its individuals
    if (c.data.enumerated) {
      const members = membersOf(c.id, nodes, edges).map(ind)
      if (members.length) lines.push(`    owl:equivalentClass [ a owl:Class ; owl:oneOf ( ${members.join(' ')} ) ]`)
    }
    const k = keys.get(id)
    if (k) lines.push(`    owl:hasKey ( ${k.join(' ')} )`)
    body.push(lines.join(' ;\n') + ' .', '')
  }

  // Disjointness and covering
  const disjoint: string[] = []
  for (const c of classes) {
    const subs = subclassesOf(c.id, nodes, edges).map(cls)
    if (subs.length === 0) continue
    const { disjointSubclasses: dis, completeSubclasses: com } = c.data
    if (com && subs.length === 1) disjoint.push(`${cls(c)} owl:equivalentClass ${subs[0]} .`)
    else if (com && dis) disjoint.push(`${cls(c)} owl:disjointUnionOf ( ${subs.join(' ')} ) .`)
    else if (com) disjoint.push(`${cls(c)} owl:equivalentClass [ a owl:Class ; owl:unionOf ( ${subs.join(' ')} ) ] .`)
    else if (dis && subs.length === 2) disjoint.push(`${subs[0]} owl:disjointWith ${subs[1]} .`)
    else if (dis && subs.length > 2) disjoint.push(`[] a owl:AllDisjointClasses ;\n    owl:members ( ${subs.join(' ')} ) .`)
  }
  for (const p of disjointPairs(nodes, edges)) {
    if (p.reason !== 'pairwise') continue
    const a = byId.get(p.a)
    const b = byId.get(p.b)
    if (a && b) disjoint.push(`${cls(a)} owl:disjointWith ${cls(b)} .`)
  }
  if (disjoint.length) body.push('# ---------- Disjoint and covering classes ----------', ...disjoint, '')

  const enums = nodes.filter(isEnum)
  if (enums.length > 0) {
    body.push('# ---------- Enumerations ----------')
    for (const en of enums) {
      const values = en.data.values.filter((v) => v.trim()).map(lit).join(' ')
      const lines = [
        `${termRef(meta, en.data.label, true)} a rdfs:Datatype`,
        `    rdfs:label ${lit(en.data.label)}`,
        `    owl:equivalentClass [ a rdfs:Datatype ; owl:oneOf ( ${values} ) ]`,
        ...annLines(en.data.annotations, en.data.description),
      ]
      body.push(lines.join(' ;\n') + ' .', '')
    }
  }

  body.push('# ---------- Object properties ----------')
  for (const [prop, o] of objProps) {
    if (outsideRefs.has(prop)) {
      // used, not defined: its domain, range and characteristics are the vocabulary's business
      body.push(`${prop} a owl:ObjectProperty .`, '')
      if (o.inverse && !outsideRefs.has(o.inverse) && !objProps.has(o.inverse)) body.push(`${o.inverse} a owl:ObjectProperty ;\n    owl:inverseOf ${prop} .`, '')
      continue
    }
    const types = ['owl:ObjectProperty', ...CHARACTERISTICS.filter((x) => o.chars.has(x)).map((x) => CHARACTERISTIC_INFO[x].owl)]
    const lines = [`${prop} a ${types.join(', ')}`, `    rdfs:domain ${o.domain ?? domainExpr(o.domains)}`, `    rdfs:range ${o.range ?? domainExpr(o.ranges)}`]
    if (o.inverse) lines.push(`    owl:inverseOf ${o.inverse}`)
    for (const sp of o.supers) lines.push(`    rdfs:subPropertyOf ${sp}`)
    for (const eq of o.equiv) lines.push(`    owl:equivalentProperty ${eq}`)
    for (const ch of o.chains) lines.push(`    owl:propertyChainAxiom ${ch}`)
    for (const d of o.disjoint) lines.push(`    owl:propertyDisjointWith ${d}`)
    lines.push(...o.ann)
    body.push(lines.join(' ;\n') + ' .', '')
    if (o.inverse && !objProps.has(o.inverse)) body.push(`${o.inverse} a owl:ObjectProperty .`, '')
  }

  body.push('# ---------- Data properties ----------')
  for (const [prop, d] of dataProps) {
    if (outsideRefs.has(prop)) {
      body.push(`${prop} a owl:DatatypeProperty .`, '')
      continue
    }
    const lines = [`${prop} a owl:DatatypeProperty`, `    rdfs:domain ${domainExpr(d.domains)}`, `    rdfs:range ${d.range}`]
    for (const sp of d.supers) lines.push(`    rdfs:subPropertyOf ${sp}`)
    for (const eq of d.equiv) lines.push(`    owl:equivalentProperty ${eq}`)
    for (const x of d.disjoint) lines.push(`    owl:propertyDisjointWith ${x}`)
    lines.push(...d.ann)
    body.push(lines.join(' ;\n') + ' .', '')
  }

  // Individuals: types, data values, facts about other individuals, sameness
  const individuals = nodes.filter((n) => n.type === 'individual')
  if (individuals.length) {
    body.push('# ---------- Individuals ----------')
    for (const n of individuals) {
      if (n.type !== 'individual') continue
      const types = edges
        .filter((e) => e.data?.kind === 'instanceOf' && e.source === n.id)
        .map((e) => byId.get(e.target))
        .filter((t): t is ClassNodeT => t?.type === 'class')
        .map(cls)
      const lines = [`${ind(n)} a ${['owl:NamedIndividual', ...types].join(', ')}`, `    rdfs:label ${lit(n.data.label)}`, ...annLines(n.data.annotations, n.data.description)]
      for (const v of n.data.values) {
        if (!v.property.trim() || !v.value.trim()) continue
        const prop = P(v.property)
        if (!restrictionProps.has(prop)) restrictionProps.set(prop, 'data')
        lines.push(`    ${prop} ${valueLiteral(v.value, dataRange.get(propKey(v.property)), v.lang)}`)
      }
      for (const e of edges) {
        if (e.data?.kind !== 'assertion' || e.source !== n.id || !e.data.label.trim()) continue
        const t = byId.get(e.target)
        if (t?.type !== 'individual') continue
        const prop = P(e.data.label)
        if (!restrictionProps.has(prop)) restrictionProps.set(prop, 'object')
        lines.push(`    ${prop} ${ind(t)}`)
      }
      // sameAs and differentFrom are symmetric: write them once, from the first of the pair
      for (const sid of n.data.sameAs ?? []) {
        const o = byId.get(sid)
        if (o?.type === 'individual' && n.id < o.id) lines.push(`    owl:sameAs ${ind(o)}`)
      }
      for (const did of n.data.differentFrom ?? []) {
        const o = byId.get(did)
        if (o?.type === 'individual' && n.id < o.id) lines.push(`    owl:differentFrom ${ind(o)}`)
      }
      // memberships given as class expressions
      for (const r of n.data.typeRestrictions ?? []) {
        const x = restrictionExpr(r)
        if (x) lines.push(`    rdf:type ${x}`)
      }
      body.push(lines.join(' ;\n') + ' .', '')
      // facts known to be false
      for (const f of n.data.negatives ?? []) {
        if (!f.property.trim()) continue
        const prop = P(f.property)
        let target: string | null = null
        if (f.kind === 'object') {
          const t = f.target ? byId.get(f.target) : undefined
          if (t?.type === 'individual') target = `owl:targetIndividual ${ind(t)}`
        } else if (f.value?.trim()) target = `owl:targetValue ${valueLiteral(f.value, dataRange.get(propKey(f.property)))}`
        if (!target) continue
        if (!restrictionProps.has(prop)) restrictionProps.set(prop, f.kind)
        body.push(`[] a owl:NegativePropertyAssertion ;\n    owl:sourceIndividual ${ind(n)} ;\n    owl:assertionProperty ${prop} ;\n    ${target} .`, '')
      }
    }
    if (meta.distinctIndividuals && individuals.length > 1) {
      body.push(`[] a owl:AllDifferent ;\n    owl:distinctMembers ( ${individuals.map(ind).join(' ')} ) .`, '')
    }
  }

  // properties named only in restrictions, individuals' facts or as a super-property still need declaring
  const declared = new Set([...objProps.keys(), ...[...objProps.values()].map((o) => o.inverse).filter(Boolean), ...dataProps.keys()])
  const supersOnly: [string, 'object' | 'data'][] = [
    ...[...objProps.values()].flatMap((o) => [...o.supers, ...o.equiv, ...o.disjoint].map((x) => [x, 'object'] as [string, 'object'])),
    ...[...objProps.values()].flatMap((o) => [...o.chains].flatMap((c) => c.replace(/[()]/g, '').trim().split(/\s+/)).map((x) => [x, 'object'] as [string, 'object'])),
    ...[...dataProps.values()].flatMap((d) => [...d.supers, ...d.equiv, ...d.disjoint].map((x) => [x, 'data'] as [string, 'data'])),
  ]
  const extra = new Map<string, 'object' | 'data'>()
  for (const [prop, kind] of [...restrictionProps, ...supersOnly]) if (!declared.has(prop)) extra.set(prop, kind)
  for (const [prop, kind] of extra) body.push(`${prop} a ${kind === 'object' ? 'owl:ObjectProperty' : 'owl:DatatypeProperty'} .`, '')

  if (axiomAnnotations.length > 0) {
    body.push('# ---------- Annotations on statements ----------', ...axiomAnnotations.flatMap((a) => [a, '']))
  }

  // Annotation properties: OWL 2 DL wants non-built-in annotation properties declared.
  const declarations: string[] = []
  for (const curie of [...usedAnnotationProps].sort()) {
    if (curie.startsWith('rdfs:') || curie.startsWith('owl:')) continue
    const info = annotationProperties(meta).find((x) => x.curie === curie)
    const lines = [`${curie} a owl:AnnotationProperty`]
    if (info?.custom) {
      lines.push(`    rdfs:label ${lit(info.label)}`)
      if (info.description) lines.push(`    rdfs:comment ${lit(info.description)}`)
    }
    declarations.push(lines.join(' ;\n') + ' .')
  }

  return [
    `@prefix ${p}: <${base}#> .`,
    '@prefix owl: <http://www.w3.org/2002/07/owl#> .',
    '@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
    '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
    '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
    '@prefix skos: <http://www.w3.org/2004/02/skos/core#> .',
    '@prefix dcterms: <http://purl.org/dc/terms/> .',
    ...vocabularyPrefixes(meta, [p, 'owl', 'rdf', 'rdfs', 'xsd', 'skos', 'dcterms']),
    '',
    header.join(' ;\n') + ' .',
    '',
    ...(declarations.length ? ['# ---------- Annotation properties ----------', ...declarations, ''] : []),
    ...body,
  ].join('\n')
}
