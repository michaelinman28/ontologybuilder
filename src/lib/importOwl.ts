import {
  CHARACTERISTICS,
  type Annotation,
  type AppEdge,
  type AppNode,
  type Cardinality,
  type Characteristic,
  type ClassNodeT,
  type CustomAnnotationProperty,
  type DataProperty,
  type EdgeData,
  type FillerExpr,
  type ClassAxiom,
  type Facets,
  FACET_KEYS,
  XSD_TYPES,
  type NegativeFact,
  type OntologyMeta,
  type PropertyValue,
  type Range,
  type Restriction,
  type SavedModel,
  type XsdType,
  type Vocabulary,
} from '../types'
import { BUILTIN_ANNOTATION_PROPERTIES, DEFAULT_CUSTOM_PROPERTIES } from './annotations'
import { CHARACTERISTIC_INFO } from './characteristics'
import { toLocalName, uid } from './names'
import { NS, parseRdf, type RdfFormat, type Term, type Triple } from './rdf'
import { bestHandles } from './model'
import { CATALOG, catalogEntry, freePrefix } from './vocabularies'
import { exprName } from './classExpr'

export type ImportReport = {
  counts: { label: string; n: number }[]
  /** things that were simplified or left out */
  notes: string[]
}

const RDF_TYPE = `${NS.rdf}type`
const SUBCLASS = `${NS.rdfs}subClassOf`
const o = (local: string) => `${NS.owl}${local}`

/** Local part of an IRI: after the last # or /. */
const localOf = (iri: string) => iri.replace(/^.*[#/]/, '') || iri
const nsOf = (iri: string) => iri.slice(0, iri.length - localOf(iri).length)
const key = (t: Term) => (t.kind === 'bnode' ? `_:${t.value}` : t.value)

const FACET_SYMBOL: Record<(typeof FACET_KEYS)[number], string> = {
  minInclusive: '>=', maxInclusive: '<=', minExclusive: '>', maxExclusive: '<', minLength: 'minLength', maxLength: 'maxLength', length: 'length', pattern: 'pattern',
}

const XSD_MAP: Record<string, XsdType> = {
  string: 'string', normalizedString: 'string', token: 'string', language: 'string', Name: 'string', NCName: 'string',
  integer: 'integer', int: 'integer', long: 'integer', short: 'integer', byte: 'integer',
  nonNegativeInteger: 'integer', positiveInteger: 'integer', negativeInteger: 'integer', nonPositiveInteger: 'integer',
  unsignedInt: 'integer', unsignedLong: 'integer', unsignedShort: 'integer', unsignedByte: 'integer',
  decimal: 'decimal', float: 'decimal', double: 'decimal',
  boolean: 'boolean', date: 'date', dateTime: 'dateTime', dateTimeStamp: 'dateTime', anyURI: 'anyURI',
}

/** "realizedBy" → "realized by" */
const decamel = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

/**
 * Reads an OWL ontology (Turtle, N-Triples or RDF/XML) into a model.
 * Maps what the canvas can show — classes, hierarchy, data and object properties with cardinalities,
 * keys, enumerations, characteristics, disjointness and annotations —
 * and reports what it had to simplify or leave out.
 */
export function importOwl(text: string, format?: RdfFormat): { model: SavedModel; report: ImportReport } {
  const { triples, prefixes } = parseRdf(text, format)
  if (triples.length === 0) throw new Error('No RDF statements found in the file.')
  const notes: string[] = []

  // ---------- index ----------
  const bySubject = new Map<string, Triple[]>()
  for (const t of triples) {
    const k = key(t.s)
    const list = bySubject.get(k)
    if (list) list.push(t)
    else bySubject.set(k, [t])
  }
  const about = (s: Term | string) => bySubject.get(typeof s === 'string' ? s : key(s)) ?? []
  const objs = (s: Term | string, p: string) => about(s).filter((t) => t.p === p).map((t) => t.o)
  const obj = (s: Term | string, p: string) => objs(s, p)[0]
  const typesOf = (s: Term | string) => objs(s, RDF_TYPE).filter((t) => t.kind === 'iri').map((t) => t.value)
  const subjectsOfType = (type: string) =>
    triples.filter((t) => t.p === RDF_TYPE && t.o.kind === 'iri' && t.o.value === type).map((t) => t.s)
  const listItems = (head: Term | undefined): Term[] => {
    const out: Term[] = []
    const seen = new Set<string>()
    let cur = head
    while (cur && !(cur.kind === 'iri' && cur.value === `${NS.rdf}nil`) && !seen.has(key(cur))) {
      seen.add(key(cur))
      const first = obj(cur, `${NS.rdf}first`)
      if (first) out.push(first)
      cur = obj(cur, `${NS.rdf}rest`)
    }
    return out
  }
  const int = (t: Term | undefined) => (t?.kind === 'literal' && /^\d+$/.test(t.value.trim()) ? Number(t.value) : undefined)
  /** the facets of a datatype restriction (owl:withRestrictions), or undefined if it has others */
  const facetsOf = (t: Term): Facets | undefined => {
    const items = listItems(obj(t, o('withRestrictions')))
    if (!items.length) return undefined
    const f: Facets = {}
    for (const it of items) {
      const ts = about(it).filter((x) => x.p.startsWith(NS.xsd))
      if (ts.length !== 1 || ts[0].o.kind !== 'literal') return undefined
      const k = localOf(ts[0].p) as (typeof FACET_KEYS)[number]
      if (!(FACET_KEYS as readonly string[]).includes(k) || f[k] !== undefined) return undefined
      if (k === 'minLength' || k === 'maxLength' || k === 'length') {
        const n = int(ts[0].o)
        if (n === undefined) return undefined
        f[k] = n
      } else f[k] = ts[0].o.value
    }
    return f
  }

  const BUILTIN_NS = [NS.rdf, NS.rdfs, NS.owl, NS.xsd]
  const isBuiltinIri = (iri: string) => BUILTIN_NS.some((n) => iri.startsWith(n))
  // files exported by earlier versions of this app may carry a business-model layer in <base>/business#: skip it
  const isBusinessNs = (ns: string) => ns.endsWith('/business#')
  const isBusinessMeta = (iri: string) => isBusinessNs(nsOf(iri))

  // ---------- what is what ----------
  const classIris = new Set<string>()
  for (const s of [...subjectsOfType(o('Class')), ...subjectsOfType(`${NS.rdfs}Class`)]) {
    if (s.kind === 'iri' && !isBuiltinIri(s.value) && !isBusinessMeta(s.value)) classIris.add(s.value)
  }
  for (const t of triples) {
    if (t.p !== SUBCLASS) continue
    if (t.s.kind === 'iri' && !isBuiltinIri(t.s.value)) classIris.add(t.s.value)
    if (t.o.kind === 'iri' && !isBuiltinIri(t.o.value) && !isBusinessMeta(t.o.value)) classIris.add(t.o.value)
  }

  /** an enumeration's values, from owl:oneOf directly or inside an equivalent datatype */
  const enumValues = (s: Term): string[] | undefined => {
    const direct = obj(s, o('oneOf'))
    if (direct) return listItems(direct).filter((t) => t.kind === 'literal').map((t) => t.value)
    for (const eq of objs(s, o('equivalentClass'))) {
      if (eq.kind !== 'bnode') continue
      const inner = obj(eq, o('oneOf'))
      if (inner) return listItems(inner).filter((t) => t.kind === 'literal').map((t) => t.value)
    }
    return undefined
  }
  const enumIris = new Set<string>()
  for (const s of subjectsOfType(`${NS.rdfs}Datatype`)) {
    if (s.kind === 'iri' && !isBuiltinIri(s.value) && enumValues(s)) enumIris.add(s.value)
  }
  for (const e of enumIris) classIris.delete(e)

  const dataPropIris = subjectsOfType(o('DatatypeProperty')).filter((s) => s.kind === 'iri').map((s) => s.value)
  const objPropIris = subjectsOfType(o('ObjectProperty'))
    .filter((s) => s.kind === 'iri' && !isBusinessNs(nsOf(s.value)))
    .map((s) => s.value)
  const annotationPropIris = new Set(subjectsOfType(o('AnnotationProperty')).filter((s) => s.kind === 'iri').map((s) => s.value))
  const propertyIris = new Set([...dataPropIris, ...objPropIris])

  // ---------- ontology header, namespace, prefix ----------
  const ontology = subjectsOfType(o('Ontology')).find((s) => s.kind === 'iri')
  const nsCount = new Map<string, number>()
  for (const c of classIris) nsCount.set(nsOf(c), (nsCount.get(nsOf(c)) ?? 0) + 1)
  const mainNs = [...nsCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  const baseIri = (ontology?.value ?? mainNs ?? 'https://example.org/ontology').replace(/[#/]+$/, '')
  const prefix =
    Object.entries(prefixes).find(([p, ns]) => p && (ns === mainNs || ns === `${baseIri}#` || ns === `${baseIri}/`))?.[0] ??
    (toLocalName(localOf(baseIri), false).replace(/[^a-z]/gi, '').slice(0, 6).toLowerCase() || 'ex')
  // ---------- outside vocabularies ----------
  // the model's own terms are in its namespace (and the namespace most classes use, which the export rewrites);
  // classes and properties from any other namespace are outside terms, named prefix:local
  const ownNs = mainNs && !(ontology && catalogEntry(mainNs)) ? mainNs : undefined
  if (ownNs && ownNs !== `${baseIri}#` && ownNs !== `${baseIri}/`) {
    notes.push(`Classes use the namespace ${ownNs}; this app writes IRIs as ${baseIri}#Name, so exported IRIs will differ.`)
  }
  const isOwnNs = (ns: string) => ns === `${baseIri}#` || ns === `${baseIri}/` || ns === ownNs
  const vocabularies = new Map<string, Vocabulary>()
  const vocabularyFor = (ns: string): Vocabulary => {
    const known = vocabularies.get(ns)
    if (known) return known
    const cat = catalogEntry(ns)
    const declared = Object.entries(prefixes).find(([p, n]) => p && n === ns && p !== prefix)?.[0]
    const taken = [prefix, 'owl', 'rdf', 'rdfs', 'xsd', 'sh', 'shapes', ...[...vocabularies.values()].map((v) => v.prefix)]
    // skos and dcterms are declared by the export already: only with their usual namespaces
    if (!(cat?.prefix === 'skos' || ns === 'http://purl.org/dc/terms/')) taken.push('skos', 'dcterms')
    const v: Vocabulary = {
      prefix: freePrefix(declared ?? cat?.prefix ?? toLocalName(localOf(ns.replace(/[#/]+$/, '')), false).replace(/[^a-z]/gi, '').slice(0, 6).toLowerCase(), taken),
      namespace: ns,
      ...(cat ? { title: cat.title } : {}),
      ...(cat?.ontology ? { ontology: cat.ontology } : {}),
    }
    vocabularies.set(ns, v)
    return v
  }
  /** an outside term's name (prefix:local), or undefined for the model's own terms */
  const outsideName = (iri: string): string | undefined => {
    const ns = nsOf(iri)
    if (!ns || isOwnNs(ns) || isBuiltinIri(iri) || isBusinessNs(ns) || !localOf(iri)) return undefined
    return `${vocabularyFor(ns).prefix}:${localOf(iri)}`
  }
  /** the model's name for a class or property IRI */
  const termName = (iri: string) => outsideName(iri) ?? localOf(iri)
  let outsideDescriptions = 0

  // ---------- annotations ----------
  const builtinByIri = new Map<string, string>()
  const expand = (curie: string) => {
    const [p, l] = curie.split(':')
    return ((NS as Record<string, string>)[p] ?? '') + l
  }
  for (const b of BUILTIN_ANNOTATION_PROPERTIES) {
    builtinByIri.set(expand(b.curie), b.curie)
    if (b.curie.startsWith('dcterms:')) builtinByIri.set(NS.dc + b.curie.slice(8), b.curie) // DC elements → terms
  }
  const customs = new Map<string, CustomAnnotationProperty>()
  /** the annotation property key for a predicate, creating a custom property when needed */
  const annotationKey = (p: string, sample: Term): string | undefined => {
    const builtin = builtinByIri.get(p)
    if (builtin) return builtin
    if (p.startsWith(NS.rdf) || p.startsWith(NS.owl) || p.startsWith(NS.rdfs)) return undefined
    if (propertyIris.has(p) || isBusinessNs(nsOf(p))) return undefined
    if (!annotationPropIris.has(p) && sample.kind !== 'literal' && sample.kind !== 'iri') return undefined
    const existing = customs.get(p)
    if (existing) return existing.id
    const local = localOf(p)
    const known = DEFAULT_CUSTOM_PROPERTIES.find((d) => d.localName.toLowerCase() === toLocalName(local, false).toLowerCase())
    const label = obj(p, `${NS.rdfs}label`)
    const comment = obj(p, `${NS.rdfs}comment`)
    const c: CustomAnnotationProperty = known ?? {
      id: uid('ap'),
      localName: toLocalName(local, false),
      label: label?.kind === 'literal' ? label.value : decamel(local).replace(/^./, (x) => x.toUpperCase()),
      description: comment?.kind === 'literal' ? comment.value : '',
      kind: sample.kind === 'iri' ? 'iri' : 'text',
    }
    customs.set(p, c)
    return c.id
  }
  let annotationCount = 0
  /** annotations on a subject, skipping statements already used for something else */
  const annotationsOf = (s: Term | string, skip: Set<Triple> = new Set()): Annotation[] => {
    const out: Annotation[] = []
    for (const t of about(s)) {
      if (skip.has(t) || t.o.kind === 'bnode') continue
      const k = annotationKey(t.p, t.o)
      if (!k) continue
      out.push({
        id: uid('an'),
        property: k,
        value: t.o.value,
        ...(t.o.kind === 'literal' && t.o.lang ? { lang: t.o.lang } : {}),
      })
    }
    annotationCount += out.length
    return out.length ? out : (undefined as unknown as Annotation[])
  }
  const literalPref = (ts: Triple[]) =>
    ts.find((t) => t.o.kind === 'literal' && !t.o.lang) ?? ts.find((t) => t.o.kind === 'literal' && t.o.lang?.startsWith('en')) ?? ts[0]
  /** name, definition and remaining annotations of an element */
  const describe = (iri: string, upperFirst: boolean) => {
    const outside = outsideName(iri)
    if (outside) {
      // its definition belongs to its vocabulary
      if (about(iri).some((t) => t.o.kind === 'literal')) outsideDescriptions++
      return { label: outside, description: '', annotations: undefined as unknown as Annotation[] }
    }
    const local = localOf(iri)
    const skip = new Set<Triple>()
    const labels = about(iri).filter((t) => t.p === `${NS.rdfs}label` && t.o.kind === 'literal')
    // use the label as the name when it produces the same IRI, so names and IRIs round-trip
    const named = labels.find((t) => toLocalName(t.o.value, upperFirst) === local)
    if (named) skip.add(named)
    const defs = about(iri).filter((t) => t.p === `${NS.skos}definition` && t.o.kind === 'literal')
    const comments = about(iri).filter((t) => t.p === `${NS.rdfs}comment` && t.o.kind === 'literal')
    const def = literalPref(defs.length ? defs : comments)
    if (def) skip.add(def)
    return { label: named?.o.value ?? local, description: def?.o.value ?? '', annotations: annotationsOf(iri, skip) }
  }

  // ---------- restrictions ----------
  // card: min/max/exact counts; some: someValuesFrom; all: allValuesFrom; value: hasValue
  type Restr = { cls: string; prop: string; onClass?: string; filler?: Term; min: number; max?: number; kind: 'card' | 'some' | 'all' | 'value'; node: Term }
  const restrictions: Restr[] = []
  let complexExpressions = 0
  const complexSupers: [string, Term][] = []
  const complexEquivs: [string, Term][] = []
  const pendingDefinitions: [string, Term][] = []
  /** a restriction class expression, or undefined when it is something else */
  const parseRestriction = (cls: string, sup: Term): Restr | undefined => {
    const prop = obj(sup, o('onProperty'))
    if (prop?.kind !== 'iri') return undefined
    const exact = int(obj(sup, o('cardinality'))) ?? int(obj(sup, o('qualifiedCardinality')))
    const min = int(obj(sup, o('minCardinality'))) ?? int(obj(sup, o('minQualifiedCardinality')))
    const max = int(obj(sup, o('maxCardinality'))) ?? int(obj(sup, o('maxQualifiedCardinality')))
    const some = obj(sup, o('someValuesFrom'))
    const all = obj(sup, o('allValuesFrom'))
    const value = obj(sup, o('hasValue'))
    const qualifier = obj(sup, o('onClass')) ?? obj(sup, o('onDataRange'))
    const filler = some ?? all ?? value ?? qualifier
    const kind = some ? 'some' : all ? 'all' : value ? 'value' : 'card'
    if (kind === 'card' && exact === undefined && min === undefined && max === undefined) return undefined
    return {
      cls,
      prop: prop.value,
      onClass: (some ?? all ?? qualifier)?.kind === 'iri' ? (some ?? all ?? qualifier)!.value : undefined,
      filler,
      min: exact ?? min ?? 0,
      max: exact ?? max,
      kind,
      node: sup,
    }
  }
  for (const c of classIris) {
    for (const sup of objs(c, SUBCLASS)) {
      if (sup.kind !== 'bnode') continue
      const r = parseRestriction(c, sup)
      if (r) restrictions.push(r)
      else complexSupers.push([c, sup]) // a class expression: kept as a written axiom when it can be
    }
  }
  const declares = (p: string, what: 'domain' | 'range') => objs(p, `${NS.rdfs}${what}`).length > 0
  const restrictionFor = (cls: string, prop: string, target?: string) => {
    const rs = restrictions.filter((r) => r.kind === 'card' && r.cls === cls && r.prop === prop && (!target || !r.onClass || r.onClass === target))
    if (!rs.length) return undefined
    return { min: Math.max(...rs.map((r) => r.min)), max: rs.some((r) => r.max !== undefined) ? Math.min(...rs.filter((r) => r.max !== undefined).map((r) => r.max!)) : undefined }
  }
  const toCardinality = (r: { min: number; max?: number } | undefined, functional: boolean): Cardinality => {
    if (!r) return functional ? '0..1' : '0..*'
    const one = r.max === 1 || functional
    if (r.min >= 1) return one ? '1' : '1..*'
    return one ? '0..1' : '0..*'
  }
  /** class IRIs named by a domain/range: a class or a union of classes */
  const classMembers = (t: Term | undefined): string[] => {
    if (!t) return []
    if (t.kind === 'iri') return classIris.has(t.value) ? [t.value] : []
    if (t.kind === 'bnode') return listItems(obj(t, o('unionOf'))).flatMap(classMembers)
    return []
  }

  // ---------- nodes ----------
  const idOf = new Map<string, string>()
  const nodes: AppNode[] = []
  for (const c of classIris) {
    const d = describe(c, true)
    const id = uid('c')
    idOf.set(c, id)
    nodes.push({ id, type: 'class', position: { x: 0, y: 0 }, data: { ...d, dataProperties: [] } })
  }
  for (const e of enumIris) {
    const d = describe(e, true)
    const id = uid('en')
    idOf.set(e, id)
    nodes.push({ id, type: 'enum', position: { x: 0, y: 0 }, data: { ...d, values: enumValues({ kind: 'iri', value: e }) ?? [] } })
  }
  const classNode = (iri: string) => nodes.find((n): n is ClassNodeT => n.type === 'class' && n.id === idOf.get(iri))

  // the names properties got in the model, for sub-properties and class restrictions
  const dataNameOf = new Map<string, string>()
  const objNameOf = new Map<string, string>()
  const superIris = new Set(triples.filter((t) => t.p === `${NS.rdfs}subPropertyOf` && t.o.kind === 'iri').map((t) => t.o.value))

  // ---------- data properties ----------
  let unknownRanges = 0
  let noCardinality = 0
  const noDomain: string[] = []
  for (const p of dataPropIris) {
    const domains = new Set(objs(p, `${NS.rdfs}domain`).flatMap(classMembers))
    // a class restriction makes the class a domain when it counts values, or when nothing else says where the property is used
    for (const r of restrictions) if (r.prop === p && classIris.has(r.cls) && (r.kind === 'card' || !declares(p, 'domain'))) domains.add(r.cls)
    if (domains.size === 0) {
      noDomain.push(termName(p))
      continue
    }
    const rangeTerm = obj(p, `${NS.rdfs}range`)
    let range: Range = 'string'
    if (rangeTerm?.kind === 'iri') {
      if (enumIris.has(rangeTerm.value)) range = `enum:${idOf.get(rangeTerm.value)}`
      else if (rangeTerm.value.startsWith(NS.xsd) && XSD_MAP[localOf(rangeTerm.value)]) range = XSD_MAP[localOf(rangeTerm.value)]
      else if (rangeTerm.value !== `${NS.rdfs}Literal`) unknownRanges++
    } else if (rangeTerm?.kind === 'bnode') {
      const values = enumValues(rangeTerm)
      if (values) {
        // an inline list of values becomes its own enumeration
        const id = uid('en')
        nodes.push({ id, type: 'enum', position: { x: 0, y: 0 }, data: { label: toLocalName(`${localOf(p)} values`, true), description: '', values } })
        range = `enum:${id}`
      } else unknownRanges++
    }
    const d = describe(p, false)
    const functional = typesOf(p).includes(o('FunctionalProperty'))
    for (const c of domains) {
      const r = restrictionFor(c, p)
      // OWL's default is "any number". When a class states cardinalities for its other data properties, one
      // without one really is 0..*; when it states none at all, single-valued is the likelier intent.
      const classUsesRestrictions = restrictions.some((x) => x.kind === 'card' && x.cls === c && dataPropIris.includes(x.prop))
      if (!r && !functional && !classUsesRestrictions) noCardinality++
      const dp: DataProperty = {
        id: uid('dp'),
        name: d.label,
        range,
        required: (r?.min ?? 0) >= 1,
        multiple: r ? r.max === undefined || r.max > 1 : !functional && classUsesRestrictions,
        ...(d.description ? { description: d.description } : {}),
        ...(d.annotations ? { annotations: d.annotations } : {}),
      }
      classNode(c)?.data.dataProperties.push(dp)
    }
    dataNameOf.set(p, d.label)
  }
  const noDomainShown = noDomain.filter((l) => ![...superIris].some((i) => termName(i) === l))
  noDomain.length = 0
  noDomain.push(...noDomainShown)
  if (noDomain.length) notes.push(`Data properties without a domain class were skipped: ${noDomain.slice(0, 8).join(', ')}${noDomain.length > 8 ? '…' : ''}.`)
  if (unknownRanges) notes.push(`${unknownRanges} data property range(s) had no matching type here and became string.`)
  if (noCardinality) notes.push(`${noCardinality} data property use(s) had no cardinality in the ontology; they were set to optional, single value.`)

  // keys
  for (const c of classIris) {
    const keyProps = objs(c, o('hasKey')).flatMap((l) => listItems(l)).filter((t) => t.kind === 'iri').map((t) => termName(t.value))
    const n = classNode(c)
    if (!n) continue
    for (const dp of n.data.dataProperties) if (keyProps.includes(dp.name) || keyProps.includes(toLocalName(dp.name, false))) dp.key = true
  }

  // ---------- edges ----------
  const edges: AppEdge[] = []
  const addEdge = (source: string, target: string, data: EdgeData) => {
    edges.push({ id: uid('e'), source, target, type: 'labeled', data })
  }

  // subclass links
  const subPairs = new Set<string>()
  const addSubclass = (child: string, parent: string) => {
    const k = `${child}|${parent}`
    if (child === parent || subPairs.has(k) || !idOf.has(child) || !idOf.has(parent)) return
    subPairs.add(k)
    addEdge(idOf.get(child)!, idOf.get(parent)!, { kind: 'subClassOf', label: '', cardinality: '0..*', inverse: '', description: '' })
  }
  for (const c of classIris) for (const sup of objs(c, SUBCLASS)) if (sup.kind === 'iri') addSubclass(c, sup.value)

  // object properties
  const consumed = new Set<string>()
  const noEnds: string[] = []
  let guessedPairs = 0
  for (const p of objPropIris) {
    if (consumed.has(p)) continue
    const inverseTerm = obj(p, o('inverseOf'))
    const inverse =
      inverseTerm?.kind === 'iri'
        ? inverseTerm.value
        : triples.find((t) => t.p === o('inverseOf') && t.o.kind === 'iri' && t.o.value === p && t.s.kind === 'iri')?.s.value
    const ends = (prop: string) => {
      const doms = new Set(objs(prop, `${NS.rdfs}domain`).flatMap(classMembers))
      const rngs = new Set(objs(prop, `${NS.rdfs}range`).flatMap(classMembers))
      const cardDoms = new Set<string>()
      const cardRngs = new Set<string>()
      for (const r of restrictions) {
        if (r.prop !== prop || !classIris.has(r.cls)) continue
        // some/only restrictions only place a property that has no domain and range of its own
        if (r.kind !== 'card' && (declares(prop, 'domain') || declares(prop, 'range'))) continue
        doms.add(r.cls)
        if (r.onClass && classIris.has(r.onClass)) rngs.add(r.onClass)
        if (r.kind === 'card' && r.onClass && classIris.has(r.onClass)) {
          cardDoms.add(r.cls)
          cardRngs.add(r.onClass)
        }
      }
      // a single declared domain (range) that no qualified restriction uses is a broader class stated on purpose:
      // the links come from the restrictions, and the class is kept as the property's declared domain (range)
      const single = (what: 'domain' | 'range') => {
        const ts = objs(prop, `${NS.rdfs}${what}`)
        return ts.length === 1 && ts[0].kind === 'iri' && classIris.has(ts[0].value) ? ts[0].value : undefined
      }
      let declaredDomain: string | undefined
      let declaredRange: string | undefined
      if (cardDoms.size && cardRngs.size) {
        const dd = single('domain')
        const dr = single('range')
        if (dd && !cardDoms.has(dd)) {
          doms.delete(dd)
          declaredDomain = dd
        }
        if (dr && !cardRngs.has(dr)) {
          rngs.delete(dr)
          declaredRange = dr
        }
      }
      return { doms: [...doms], rngs: [...rngs], declaredDomain, declaredRange }
    }
    // use whichever direction is described; the other becomes the inverse name
    let prop = p
    let other = inverse
    let { doms, rngs, declaredDomain, declaredRange } = ends(p)
    if ((!doms.length || !rngs.length) && inverse) {
      const e = ends(inverse)
      if (e.doms.length && e.rngs.length) {
        prop = inverse
        other = p
        ;({ doms, rngs, declaredDomain, declaredRange } = e)
      }
    }
    if (inverse) consumed.add(inverse)
    if (!doms.length || !rngs.length) {
      if (!superIris.has(p)) noEnds.push(termName(p))
      continue
    }
    const d = describe(prop, false)
    objNameOf.set(prop, d.label)
    if (other) objNameOf.set(other, termName(other))
    const types = typesOf(prop)
    const characteristics = CHARACTERISTICS.filter((c: Characteristic) => types.includes(CHARACTERISTIC_INFO[c].owl.replace('owl:', NS.owl)))
    const functional = characteristics.includes('functional')
    // pair domains with ranges: qualified restrictions say exactly which; otherwise every combination
    const pairs: [string, string][] = []
    for (const dom of doms) {
      const exact = restrictions
        .filter((r) => r.cls === dom && r.prop === prop && r.onClass && rngs.includes(r.onClass) && (r.kind === 'card' || !(declares(prop, 'domain') || declares(prop, 'range'))))
        .map((r) => r.onClass!)
      const targets = exact.length ? [...new Set(exact)] : rngs
      if (!exact.length && rngs.length > 1 && doms.length > 1) guessedPairs++
      for (const t of targets) pairs.push([dom, t])
    }
    for (const [dom, rng] of pairs) {
      addEdge(idOf.get(dom)!, idOf.get(rng)!, {
        kind: 'objectProperty',
        label: d.label,
        cardinality: toCardinality(restrictionFor(dom, prop, rng), functional),
        inverse: other ? termName(other) : '',
        description: d.description,
        ...(d.annotations ? { annotations: d.annotations } : {}),
        ...(characteristics.length ? { characteristics } : {}),
        ...(declaredDomain ? { declaredDomain: idOf.get(declaredDomain) } : {}),
        ...(declaredRange ? { declaredRange: idOf.get(declaredRange) } : {}),
      })
    }
  }
  if (noEnds.length) notes.push(`Object properties without a domain and range class were skipped: ${noEnds.slice(0, 8).join(', ')}${noEnds.length > 8 ? '…' : ''}.`)
  // ---------- individuals ----------
  const individualIris = new Set<string>()
  const isNamed = (iri: string) => !isBuiltinIri(iri) && !isBusinessNs(nsOf(iri)) && !classIris.has(iri) && !enumIris.has(iri) && !propertyIris.has(iri) && !annotationPropIris.has(iri)
  for (const t of triples) {
    if (t.p !== RDF_TYPE || t.s.kind !== 'iri' || t.o.kind !== 'iri' || !isNamed(t.s.value)) continue
    if (t.o.value === o('NamedIndividual') || classIris.has(t.o.value)) individualIris.add(t.s.value)
  }
  // members of closed classes and of AllDifferent lists are individuals too
  for (const c of classIris) {
    for (const eq of objs(c, o('equivalentClass'))) {
      for (const m of listItems(obj(eq, o('oneOf')))) if (m.kind === 'iri' && isNamed(m.value)) individualIris.add(m.value)
    }
  }
  let classExpressionTypes = 0
  const pendingTypes: [string, Term][] = []
  for (const iri of individualIris) {
    const d = describe(iri, /^[A-Z]/.test(localOf(iri)))
    const id = uid('in')
    idOf.set(iri, id)
    const values: PropertyValue[] = []
    for (const t of about(iri)) {
      if (!dataPropIris.includes(t.p) || t.o.kind !== 'literal') continue
      values.push({ id: uid('pv'), property: dataNameOf.get(t.p) ?? termName(t.p), value: t.o.value, ...(t.o.lang ? { lang: t.o.lang } : {}) })
    }
    nodes.push({ id, type: 'individual', position: { x: 0, y: 0 }, data: { label: d.label, description: d.description, values, ...(d.annotations ? { annotations: d.annotations } : {}) } })
  }
  for (const iri of individualIris) {
    const id = idOf.get(iri)!
    for (const t of about(iri)) {
      if (t.p === RDF_TYPE) {
        if (t.o.kind === 'iri' && classIris.has(t.o.value)) {
          addEdge(id, idOf.get(t.o.value)!, { kind: 'instanceOf', label: '', cardinality: '0..*', inverse: '', description: '' })
        } else if (t.o.kind === 'bnode') pendingTypes.push([iri, t.o])
      } else if (objPropIris.includes(t.p) && t.o.kind === 'iri' && individualIris.has(t.o.value)) {
        addEdge(id, idOf.get(t.o.value)!, { kind: 'assertion', label: objNameOf.get(t.p) ?? termName(t.p), cardinality: '0..*', inverse: '', description: '' })
      } else if ((t.p === o('sameAs') || t.p === o('differentFrom')) && t.o.kind === 'iri' && individualIris.has(t.o.value) && t.o.value !== iri) {
        const field = t.p === o('sameAs') ? 'sameAs' : 'differentFrom'
        for (const [a, b] of [[iri, t.o.value], [t.o.value, iri]]) {
          const n = nodes.find((x) => x.id === idOf.get(a))
          const other = idOf.get(b)!
          if (n?.type === 'individual' && !n.data[field]?.includes(other)) n.data[field] = [...(n.data[field] ?? []), other]
        }
      }
    }
  }
  // owl:AllDifferent over every individual becomes the model's "every individual is different" setting
  let distinctIndividuals = false
  const differentLists = subjectsOfType(o('AllDifferent')).map((s) =>
    listItems(obj(s, o('distinctMembers')) ?? obj(s, o('members'))).filter((m) => m.kind === 'iri').map((m) => m.value),
  )
  if (differentLists.some((l) => individualIris.size > 1 && [...individualIris].every((i) => l.includes(i)))) distinctIndividuals = true
  else {
    // a partial AllDifferent list becomes pairwise "different from"
    for (const l of differentLists) {
      const ids = l.filter((i) => individualIris.has(i)).map((i) => idOf.get(i)!)
      for (const a of ids) {
        const n = nodes.find((x) => x.id === a)
        if (n?.type !== 'individual') continue
        const others = ids.filter((b) => b !== a && !n.data.differentFrom?.includes(b))
        if (others.length) n.data.differentFrom = [...(n.data.differentFrom ?? []), ...others]
      }
    }
  }
  // facts known to be false
  let negativesLeftOut = 0
  for (const s of subjectsOfType(o('NegativePropertyAssertion'))) {
    const src = obj(s, o('sourceIndividual'))
    const prop = obj(s, o('assertionProperty'))
    const ti = obj(s, o('targetIndividual'))
    const tv = obj(s, o('targetValue'))
    const n = src?.kind === 'iri' ? nodes.find((x) => x.id === idOf.get(src.value)) : undefined
    if (n?.type !== 'individual' || prop?.kind !== 'iri') {
      negativesLeftOut++
      continue
    }
    const fact: NegativeFact | undefined =
      ti?.kind === 'iri' && individualIris.has(ti.value)
        ? { id: uid('nf'), property: objNameOf.get(prop.value) ?? termName(prop.value), kind: 'object', target: idOf.get(ti.value) }
        : tv?.kind === 'literal'
          ? { id: uid('nf'), property: dataNameOf.get(prop.value) ?? termName(prop.value), kind: 'data', value: tv.value }
          : undefined
    if (!fact) {
      negativesLeftOut++
      continue
    }
    n.data.negatives = [...(n.data.negatives ?? []), fact]
  }
  if (negativesLeftOut) notes.push(`${negativesLeftOut} negative fact(s) were left out (their individual or value isn't on the canvas).`)

  if (guessedPairs) notes.push(`${guessedPairs} object property(ies) have several domains and ranges without qualified restrictions; every domain was linked to every range — check these links.`)

  // ---------- disjointness and covering (and definitions) ----------
  const definitions: Restr[] = []
  const disjoint = new Set<string>()
  const pairKey = (a: string, b: string) => [a, b].sort().join('|')
  const addDisjoint = (a: string, b: string) => {
    if (a !== b && classIris.has(a) && classIris.has(b)) disjoint.add(pairKey(a, b))
  }
  for (const t of triples) if (t.p === o('disjointWith') && t.s.kind === 'iri' && t.o.kind === 'iri') addDisjoint(t.s.value, t.o.value)
  for (const s of subjectsOfType(o('AllDisjointClasses'))) {
    const members = listItems(obj(s, o('members'))).filter((m) => m.kind === 'iri').map((m) => m.value)
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) addDisjoint(members[i], members[j])
  }
  for (const c of classIris) {
    const n = classNode(c)!
    const du = obj(c, o('disjointUnionOf'))
    if (du) {
      const members = listItems(du).filter((m) => m.kind === 'iri').map((m) => m.value)
      members.forEach((m) => addSubclass(m, c))
      n.data.disjointSubclasses = true
      n.data.completeSubclasses = true
    }
    for (const eq of objs(c, o('equivalentClass'))) {
      // a closed class: exactly these individuals
      if (eq.kind === 'bnode' && obj(eq, o('oneOf'))) {
        const members = listItems(obj(eq, o('oneOf'))).filter((m) => m.kind === 'iri' && individualIris.has(m.value))
        for (const m of members) {
          const mid = idOf.get(m.value)!
          if (!edges.some((e) => e.data?.kind === 'instanceOf' && e.source === mid && e.target === n.id)) {
            addEdge(mid, n.id, { kind: 'instanceOf', label: '', cardinality: '0..*', inverse: '', description: '' })
          }
        }
        n.data.enumerated = true
        continue
      }
      // a definition: a restriction, or an intersection of named classes and restrictions
      // (decided once restrictions can be read: rows when every part fits one, else a written axiom)
      if (eq.kind === 'bnode' && !obj(eq, o('unionOf')) && !obj(eq, o('oneOf'))) {
        pendingDefinitions.push([c, eq])
        continue
      }
      // a union of anything but named classes is a written axiom
      if (eq.kind === 'bnode' && !listItems(obj(eq, o('unionOf'))).every((m) => m.kind === 'iri' && classIris.has(m.value))) {
        complexEquivs.push([c, eq])
        continue
      }
      const members = eq.kind === 'bnode' ? listItems(obj(eq, o('unionOf'))).filter((m) => m.kind === 'iri').map((m) => m.value) : eq.kind === 'iri' && classIris.has(eq.value) ? [eq.value] : []
      if (!members.length) continue
      members.forEach((m) => addSubclass(m, c)) // A ≡ B ∪ C makes B and C subclasses of A
      n.data.completeSubclasses = true
    }
  }
  // siblings that are all pairwise disjoint → the parent's "disjoint subclasses" rule
  for (const c of classIris) {
    const subs = [...subPairs].filter((k) => k.endsWith(`|${c}`)).map((k) => k.split('|')[0])
    if (subs.length < 2) continue
    const pairs: string[] = []
    for (let i = 0; i < subs.length; i++) for (let j = i + 1; j < subs.length; j++) pairs.push(pairKey(subs[i], subs[j]))
    if (pairs.every((k) => disjoint.has(k))) {
      classNode(c)!.data.disjointSubclasses = true
      pairs.forEach((k) => disjoint.delete(k))
    }
  }
  for (const k of disjoint) {
    const [a, b] = k.split('|')
    const na = classNode(a)!
    const nb = classNode(b)!
    na.data.disjointWith = [...(na.data.disjointWith ?? []), nb.id]
    nb.data.disjointWith = [...(nb.data.disjointWith ?? []), na.id]
  }

  // ---------- annotations on statements (owl:Axiom) ----------
  for (const ax of subjectsOfType(o('Axiom'))) {
    const src = obj(ax, o('annotatedSource'))
    const prop = obj(ax, o('annotatedProperty'))
    const tgt = obj(ax, o('annotatedTarget'))
    if (src?.kind !== 'iri' || prop?.kind !== 'iri' || tgt?.kind !== 'iri') continue
    const s = idOf.get(src.value)
    const g = idOf.get(tgt.value)
    const edge = edges.find(
      (e) =>
        e.source === s &&
        e.target === g &&
        prop.value === SUBCLASS && e.data?.kind === 'subClassOf',
    )
    if (!edge?.data) continue
    const skip = new Set(about(ax).filter((t) => t.p.startsWith(NS.owl) || t.p === RDF_TYPE))
    const defs = about(ax).filter((t) => t.p === `${NS.skos}definition`)
    if (defs[0]) {
      edge.data.description = defs[0].o.value
      skip.add(defs[0])
    }
    const anns = annotationsOf(ax, skip)
    if (anns) edge.data.annotations = anns
  }

  // ---------- class restrictions not already shown as cardinalities ----------
  const propName = (iri: string) => dataNameOf.get(iri) ?? objNameOf.get(iri) ?? termName(iri)
  const toRestriction = (r: Restr, defining: boolean): Restriction | undefined => {
    const isData = dataPropIris.includes(r.prop) || (r.filler?.kind === 'literal') || (r.filler?.kind === 'iri' && (r.filler.value.startsWith(NS.xsd) || r.filler.value === `${NS.rdfs}Literal` || enumIris.has(r.filler.value)))
    const out: Restriction = {
      id: uid('rs'),
      property: propName(r.prop),
      propertyKind: isData ? 'data' : 'object',
      quantifier: 'some',
      filler: '',
      ...(defining ? { defining: true } : {}),
    }
    if (r.kind === 'value') {
      if (!isData && r.filler?.kind === 'iri' && individualIris.has(r.filler.value)) return { ...out, quantifier: 'value', filler: idOf.get(r.filler.value)! }
      if (!isData || r.filler?.kind !== 'literal') return undefined
      return { ...out, quantifier: 'value', value: r.filler.value }
    }
    const f = r.filler
    if (f && f.kind === 'bnode' && !isData) {
      const x = parseFillerExpr(f)
      if (!x) return undefined
      out.fillerExpr = x
    } else if (f) {
      if (f.kind !== 'iri') return undefined
      if (isData) {
        if (enumIris.has(f.value)) out.filler = `enum:${idOf.get(f.value)}`
        else if (f.value.startsWith(NS.xsd) && XSD_MAP[localOf(f.value)]) out.filler = XSD_MAP[localOf(f.value)]
        else if (f.value !== `${NS.rdfs}Literal`) return undefined
      } else if (classIris.has(f.value)) out.filler = idOf.get(f.value)!
      else if (f.value !== o('Thing')) return undefined
    }
    if (r.kind === 'some' || r.kind === 'all') return { ...out, quantifier: r.kind === 'some' ? 'some' : 'only' }
    if (r.max !== undefined && r.max === r.min) return { ...out, quantifier: 'exactly', count: r.min }
    if (r.max !== undefined) return { ...out, quantifier: 'max', count: r.max }
    return { ...out, quantifier: 'min', count: r.min }
  }
  /** a class expression as a filler: not C, C1 or C2, C1 and C2, or a nested restriction on named things */
  const parseFillerExpr = (t: Term): FillerExpr | undefined => {
    const named = (x: Term | undefined) => (x?.kind === 'iri' && classIris.has(x.value) ? idOf.get(x.value) : undefined)
    const comp = obj(t, o('complementOf'))
    if (comp) {
      const c = named(comp)
      return c ? { op: 'not', classes: [c] } : undefined
    }
    for (const [key, op] of [['unionOf', 'or'], ['intersectionOf', 'and']] as const) {
      const list = obj(t, o(key))
      if (!list) continue
      const ids = listItems(list).map(named)
      return ids.length > 1 && ids.every(Boolean) ? { op, classes: ids as string[] } : undefined
    }
    const prop = obj(t, o('onProperty'))
    if (prop?.kind !== 'iri') return undefined
    const name = objNameOf.get(prop.value) ?? termName(prop.value)
    const some = obj(t, o('someValuesFrom'))
    const all = obj(t, o('allValuesFrom'))
    const val = obj(t, o('hasValue'))
    const target = some ?? all
    if (target) {
      const id = target.kind === 'iri' && target.value === o('Thing') ? '' : named(target)
      return id === undefined ? undefined : { op: 'nested', property: name, quantifier: some ? 'some' : 'only', target: id }
    }
    if (val?.kind === 'iri' && individualIris.has(val.value)) return { op: 'nested', property: name, quantifier: 'value', target: idOf.get(val.value)! }
    return undefined
  }
  /** a count of 0 or 1 that a data property row or a link already shows as its cardinality */
  const shownAsCardinality = (r: Restr) => {
    if (r.kind !== 'card' || r.min > 1 || (r.max !== undefined && r.max > 1)) return false
    const n = classNode(r.cls)
    if (!n) return false
    if (dataPropIris.includes(r.prop)) {
      const declared = obj(r.prop, `${NS.rdfs}range`)
      const sameRange = !r.filler || (r.filler.kind === 'iri' && declared?.kind === 'iri' && r.filler.value === declared.value)
      return sameRange && n.data.dataProperties.some((p) => p.name === dataNameOf.get(r.prop))
    }
    const name = objNameOf.get(r.prop)
    return edges.some((e) => e.source === n.id && e.data?.kind === 'objectProperty' && e.data.label === name && (!r.onClass || e.target === idOf.get(r.onClass)))
  }
  // ---------- class expressions the rows can't show: written axioms in Manchester syntax ----------
  let axiomCount = 0
  const addAxiom = (c: string, kind: ClassAxiom['kind'], t: Term) => {
    const n = classNode(c)
    const text = n && exprText(t)
    if (!n || !text) {
      complexExpressions++
      return
    }
    n.data.axioms = [...(n.data.axioms ?? []), { id: uid('ax'), kind, text }]
    axiomCount++
  }
  /** the model's name for a class, or undefined when it has none */
  const className = (iri: string) => {
    if (iri === o('Thing')) return 'owl:Thing'
    if (iri === o('Nothing')) return 'owl:Nothing'
    const n = nodes.find((x) => x.id === idOf.get(iri))
    if (n?.type === 'class') return exprName(n.data.label)
    return outsideName(iri)
  }
  const propertyName = (iri: string) => {
    const name = dataNameOf.get(iri) ?? objNameOf.get(iri) ?? outsideName(iri)
    return name ? exprName(name) : undefined
  }
  const individualName = (t: Term) => {
    const n = t.kind === 'iri' ? nodes.find((x) => x.id === idOf.get(t.value)) : undefined
    return n?.type === 'individual' ? exprName(n.data.label) : undefined
  }
  const xsdLocal = (iri: string) => (iri.startsWith(NS.xsd) && (XSD_TYPES as readonly string[]).includes(localOf(iri)) ? localOf(iri) : undefined)
  const literalText = (t: Term): string | undefined => {
    if (t.kind !== 'literal') return undefined
    const q = JSON.stringify(t.value)
    if (t.lang) return `${q}@${t.lang}`
    if (!t.datatype || t.datatype === `${NS.xsd}string`) return q
    const dt = xsdLocal(t.datatype)
    return dt ? `${q}^^xsd:${dt}` : undefined
  }
  const dataRangeText = (t: Term): string | undefined => {
    if (t.kind === 'iri') {
      if (t.value === `${NS.rdfs}Literal`) return 'rdfs:Literal'
      if (enumIris.has(t.value)) {
        const n = nodes.find((x) => x.id === idOf.get(t.value))
        return n ? exprName(n.data.label) : undefined
      }
      const dt = xsdLocal(t.value)
      return dt ? `xsd:${dt}` : undefined
    }
    if (t.kind !== 'bnode') return undefined
    const oneOf = obj(t, o('oneOf'))
    if (oneOf) {
      const vals = listItems(oneOf).map(literalText)
      return vals.every(Boolean) ? `{${vals.join(', ')}}` : undefined
    }
    const base = obj(t, o('onDatatype'))
    const f = base?.kind === 'iri' ? facetsOf(t) : undefined
    const dt = base?.kind === 'iri' ? xsdLocal(base.value) : undefined
    if (!f || !dt) return undefined
    const parts = FACET_KEYS.flatMap((k) => (f[k] === undefined ? [] : [`${FACET_SYMBOL[k]} ${k === 'pattern' ? JSON.stringify(f[k]) : /^[+-]?[\d.]+$/.test(String(f[k])) ? f[k] : JSON.stringify(f[k])}`]))
    return `xsd:${dt}[${parts.join(', ')}]`
  }
  /** a class expression as Manchester text with the model's names: 0 atomic, 1 restriction or not, 2 and, 3 or */
  const exprLevel = (t: Term, depth = 0): { text: string; level: number } | undefined => {
    if (depth > 40) return undefined
    const wrap = (x: { text: string; level: number }, max: number) => (x.level > max ? `(${x.text})` : x.text)
    if (t.kind === 'iri') {
      const name = className(t.value)
      return name ? { text: name, level: 0 } : undefined
    }
    if (t.kind !== 'bnode') return undefined
    for (const [k, word, level] of [['intersectionOf', 'and', 2], ['unionOf', 'or', 3]] as const) {
      const l = obj(t, o(k))
      if (!l) continue
      const items = listItems(l).map((x) => exprLevel(x, depth + 1))
      if (!items.length || items.some((x) => !x)) return undefined
      return { text: items.map((x) => wrap(x!, level === 2 ? 1 : 2)).join(` ${word} `), level }
    }
    const comp = obj(t, o('complementOf'))
    if (comp) {
      const x = exprLevel(comp, depth + 1)
      return x && { text: `not ${wrap(x, 1)}`, level: 1 }
    }
    const one = obj(t, o('oneOf'))
    if (one) {
      const names = listItems(one).map(individualName)
      return names.length && names.every(Boolean) ? { text: `{${names.join(', ')}}`, level: 0 } : undefined
    }
    const onProp = obj(t, o('onProperty'))
    if (!onProp) return undefined
    let prop: string | undefined
    let isData = false
    if (onProp.kind === 'iri') {
      prop = propertyName(onProp.value)
      isData = dataPropIris.includes(onProp.value)
    } else {
      const inv = obj(onProp, o('inverseOf'))
      const name = inv?.kind === 'iri' ? propertyName(inv.value) : undefined
      prop = name && `inverse ${name}`
    }
    if (!prop) return undefined
    const filler = (x: Term) => {
      if (isData || x.kind === 'literal') return dataRangeText(x)
      const e = exprLevel(x, depth + 1)
      return e && wrap(e, 1)
    }
    const some = obj(t, o('someValuesFrom'))
    const all = obj(t, o('allValuesFrom'))
    const val = obj(t, o('hasValue'))
    if (some || all) {
      const f = filler((some ?? all)!)
      return f ? { text: `${prop} ${some ? 'some' : 'only'} ${f}`, level: 1 } : undefined
    }
    if (val) {
      const v = val.kind === 'literal' ? literalText(val) : individualName(val)
      return v ? { text: `${prop} value ${v}`, level: 1 } : undefined
    }
    for (const [ks, word] of [[['cardinality', 'qualifiedCardinality'], 'exactly'], [['minCardinality', 'minQualifiedCardinality'], 'min'], [['maxCardinality', 'maxQualifiedCardinality'], 'max']] as const) {
      const n = ks.map((k) => int(obj(t, o(k)))).find((x) => x !== undefined)
      if (n === undefined) continue
      const q = obj(t, o('onClass')) ?? obj(t, o('onDataRange'))
      if (!q) return { text: `${prop} ${word} ${n}`, level: 1 }
      const f = filler(q)
      return f ? { text: `${prop} ${word} ${n} ${f}`, level: 1 } : undefined
    }
    return undefined
  }
  const exprText = (t: Term) => exprLevel(t)?.text

  // definitions: rows when every part fits a row, else the whole definition becomes a written axiom
  for (const [c, eq] of pendingDefinitions) {
    const parts = obj(eq, o('intersectionOf')) ? listItems(obj(eq, o('intersectionOf'))) : [eq]
    const named: string[] = []
    const rs: Restr[] = []
    let fits = true
    for (const part of parts) {
      if (part.kind === 'iri' && classIris.has(part.value)) named.push(part.value)
      else if (part.kind === 'iri' && part.value === o('Thing')) continue
      else {
        const pr = part.kind === 'bnode' ? parseRestriction(c, part) : undefined
        if (pr && toRestriction(pr, true)) rs.push(pr)
        else fits = false
      }
    }
    if (fits && rs.length) {
      named.forEach((x) => addSubclass(c, x))
      definitions.push(...rs)
    } else addAxiom(c, 'equivalentTo', eq)
  }

  /** an allValuesFrom with a restricted datatype on a data property row: the row's limits (facets) */
  const placeFacets = (r: Restr): boolean => {
    if (r.kind !== 'all' || r.filler?.kind !== 'bnode' || !dataPropIris.includes(r.prop)) return false
    const base = obj(r.filler, o('onDatatype'))
    const row = classNode(r.cls)?.data.dataProperties.find((p) => p.name === dataNameOf.get(r.prop))
    const f = facetsOf(r.filler)
    if (!row || !f || row.facets || base?.kind !== 'iri' || base.value !== `${NS.xsd}${row.range}`) return false
    row.facets = f
    return true
  }

  let restrictionCount = 0
  for (const [list, defining] of [[restrictions, false], [definitions, true]] as const) {
    for (const r of list) {
      if (!defining && shownAsCardinality(r)) continue
      if (!defining && placeFacets(r)) continue
      const n = classNode(r.cls)
      const rs = n && toRestriction(r, defining)
      if (!n || !rs) {
        if (n && !defining) addAxiom(r.cls, 'subClassOf', r.node)
        else complexExpressions++
        continue
      }
      n.data.restrictions = [...(n.data.restrictions ?? []), rs]
      restrictionCount++
    }
  }
  for (const [c, t] of complexSupers) addAxiom(c, 'subClassOf', t)
  for (const [c, t] of complexEquivs) addAxiom(c, 'equivalentTo', t)
  for (const [iri, t] of pendingTypes) {
    const r = parseRestriction(iri, t)
    const rs = r && toRestriction(r, false)
    const n = nodes.find((x) => x.id === idOf.get(iri))
    if (!rs || n?.type !== 'individual') {
      classExpressionTypes++
      continue
    }
    n.data.typeRestrictions = [...(n.data.typeRestrictions ?? []), rs]
  }
  if (classExpressionTypes) notes.push(`${classExpressionTypes} individual type(s) given as class expressions other than a restriction were left out.`)
  if (complexExpressions) notes.push(`${complexExpressions} class expression(s) use names that aren't on the canvas and were left out.`)

  // ---------- sub-properties ----------
  let subPropsLeftOut = 0
  for (const t of triples) {
    if (t.p !== `${NS.rdfs}subPropertyOf` || t.s.kind !== 'iri' || t.o.kind !== 'iri') continue
    const parent = propName(t.o.value)
    let placed = false
    if (dataPropIris.includes(t.s.value)) {
      for (const n of nodes) {
        if (n.type !== 'class') continue
        for (const p of n.data.dataProperties) {
          if (p.name !== dataNameOf.get(t.s.value) || (p.superProperty && p.superProperty !== parent)) continue
          p.superProperty = parent
          placed = true
        }
      }
    } else {
      for (const e of edges) {
        if (e.data?.kind !== 'objectProperty' || e.data.label !== objNameOf.get(t.s.value)) continue
        if (e.data.superProperty && e.data.superProperty !== parent) continue
        e.data.superProperty = parent
        placed = true
      }
    }
    if (!placed) subPropsLeftOut++
  }
  // equivalent properties: stored on whichever side is on the canvas
  let equivLeftOut = 0
  for (const t of triples) {
    if (t.p !== o('equivalentProperty') || t.s.kind !== 'iri' || t.o.kind !== 'iri') continue
    const place = (a: string, b: string) => {
      let ok = false
      if (dataPropIris.includes(a)) {
        for (const n of nodes) if (n.type === 'class') for (const p of n.data.dataProperties) if (p.name === dataNameOf.get(a) && !p.equivalentProperty) ((p.equivalentProperty = propName(b)), (ok = true))
      } else {
        for (const e of edges) if (e.data?.kind === 'objectProperty' && e.data.label === objNameOf.get(a) && !e.data.equivalentProperty) ((e.data.equivalentProperty = propName(b)), (ok = true))
      }
      return ok
    }
    if (!place(t.s.value, t.o.value) && !place(t.o.value, t.s.value)) equivLeftOut++
  }
  // disjoint properties: stored on whichever side is on the canvas
  let disjointPropsLeftOut = 0
  const placeDisjoint = (a: string, b: string) => {
    let ok = false
    const other = propName(b)
    if (dataPropIris.includes(a)) {
      for (const n of nodes) {
        if (n.type !== 'class') continue
        for (const p of n.data.dataProperties) {
          if (p.name !== dataNameOf.get(a)) continue
          if (!p.disjointWith?.includes(other)) p.disjointWith = [...(p.disjointWith ?? []), other]
          ok = true
        }
      }
    } else {
      for (const e of edges) {
        if (e.data?.kind !== 'objectProperty' || e.data.label !== objNameOf.get(a)) continue
        if (!e.data.disjointWith?.includes(other)) e.data.disjointWith = [...(e.data.disjointWith ?? []), other]
        ok = true
      }
    }
    return ok
  }
  const disjointPairsOfProps: [string, string][] = []
  for (const t of triples) if (t.p === o('propertyDisjointWith') && t.s.kind === 'iri' && t.o.kind === 'iri') disjointPairsOfProps.push([t.s.value, t.o.value])
  for (const s of subjectsOfType(o('AllDisjointProperties'))) {
    const members = listItems(obj(s, o('members'))).filter((m) => m.kind === 'iri').map((m) => m.value)
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) disjointPairsOfProps.push([members[i], members[j]])
  }
  for (const [a, b] of disjointPairsOfProps) if (!placeDisjoint(a, b) && !placeDisjoint(b, a)) disjointPropsLeftOut++
  if (disjointPropsLeftOut) notes.push(`${disjointPropsLeftOut} disjoint-property statement(s) were left out (neither property is on the canvas).`)
  if (equivLeftOut) notes.push(`${equivLeftOut} equivalent-property statement(s) were left out (neither property is on the canvas).`)
  // property chains
  let chainsLeftOut = 0
  for (const t of triples) {
    if (t.p !== o('propertyChainAxiom') || t.s.kind !== 'iri') continue
    const names = listItems(t.o).map((x) => (x.kind === 'iri' ? propName(x.value) : ''))
    const targets = edges.filter((e) => e.data?.kind === 'objectProperty' && e.data.label === objNameOf.get(t.s.value))
    if (names.length < 2 || names.some((x) => !x) || !targets.length) {
      chainsLeftOut++
      continue
    }
    for (const e of targets) e.data!.chains = [...(e.data!.chains ?? []), names]
  }
  if (chainsLeftOut) notes.push(`${chainsLeftOut} property chain(s) were left out (on a property not on the canvas, or using an inverse expression).`)
  if (subPropsLeftOut) notes.push(`${subPropsLeftOut} sub-property statement(s) were left out (on an inverse name, a property not on the canvas, or a second parent).`)

  // ---------- model settings ----------
  const ontSkip = new Set<Triple>()
  let name = localOf(baseIri)
  let version: string | undefined
  if (ontology) {
    const title = literalPref(about(ontology).filter((t) => (t.p === `${NS.rdfs}label` || t.p === `${NS.dcterms}title` || t.p === `${NS.dc}title`) && t.o.kind === 'literal'))
    if (title) {
      name = title.o.value
      ontSkip.add(title)
    }
    const v = about(ontology).find((t) => t.p === o('versionInfo') && t.o.kind === 'literal')
    if (v) {
      version = v.o.value
      ontSkip.add(v)
    }
  }
  // owl:imports: the vocabularies they bring in (an import whose terms the model doesn't use is listed too)
  for (const imp of ontology ? objs(ontology, o('imports')) : []) {
    if (imp.kind !== 'iri') continue
    const iri = imp.value
    const used = [...vocabularies.values()].find((v) => v.ontology === iri || v.namespace.replace(/[#/]+$/, '') === iri.replace(/[#/]+$/, ''))
    if (used) Object.assign(used, { ontology: iri, imported: true })
    else {
      const cat = CATALOG.find((c) => c.ontology === iri)
      const v = vocabularyFor(cat?.namespace ?? (/[#/]$/.test(iri) ? iri : `${iri}#`))
      Object.assign(v, { ontology: iri, imported: true })
    }
  }
  if (vocabularies.size) {
    const named = [...vocabularies.values()].map((v) => `${v.prefix}:`).join(', ')
    notes.push(`Terms from other vocabularies (${named}) stay theirs: they're shown greyed, and the export uses them without restating their definitions.`)
  }
  if (outsideDescriptions) notes.push(`Labels and comments on ${outsideDescriptions} outside term(s) were left out: they belong to their vocabularies.`)
  const meta: OntologyMeta = {
    name,
    baseIri,
    prefix,
    ...(version ? { version } : {}),
    ...(ontology ? { annotations: annotationsOf(ontology, ontSkip) } : {}),
    customAnnotationProperties: [...customs.values()],
    ...(distinctIndividuals ? { distinctIndividuals } : {}),
    ...(vocabularies.size ? { vocabularies: [...vocabularies.values()] } : {}),
  }

  const foreignCustoms = [...customs.entries()].filter(([iri, c]) => nsOf(iri) !== `${baseIri}#` && !DEFAULT_CUSTOM_PROPERTIES.includes(c))
  if (foreignCustoms.length) {
    notes.push(`${foreignCustoms.length} annotation property(ies) from other vocabularies (e.g. ${localOf(foreignCustoms[0][0])}) became custom properties in this model's namespace.`)
  }

  const oldBusiness = triples.filter((t) => t.s.kind === 'iri' && isBusinessNs(nsOf(t.s.value))).length
  if (oldBusiness) notes.push(`${oldBusiness} statement(s) from an old business-model layer were left out.`)

  layout(nodes, edges)

  const classes = nodes.filter((n) => n.type === 'class')
  const report: ImportReport = {
    counts: [
      { label: 'Classes', n: classes.length },
      { label: 'Data properties', n: classes.reduce((a, n) => a + (n.type === 'class' ? n.data.dataProperties.length : 0), 0) },
      { label: 'Object property links', n: edges.filter((e) => e.data?.kind === 'objectProperty').length },
      { label: 'Subclass links', n: edges.filter((e) => e.data?.kind === 'subClassOf').length },
      { label: 'Enumerations', n: nodes.filter((n) => n.type === 'enum').length },
      { label: 'Class restrictions', n: restrictionCount },
      ...(axiomCount ? [{ label: 'Class expressions (written axioms)', n: axiomCount }] : []),
      { label: 'Sub-properties', n: triples.filter((t) => t.p === `${NS.rdfs}subPropertyOf`).length - subPropsLeftOut },
      { label: 'Individuals', n: individualIris.size },
      { label: 'Facts about individuals', n: edges.filter((e) => e.data?.kind === 'assertion').length + nodes.reduce((a, n) => a + (n.type === 'individual' ? n.data.values.length : 0), 0) },
      { label: 'Annotations', n: annotationCount },
    ],
    notes,
  }
  if (classes.length === 0) notes.unshift('No classes were found. Is this an OWL ontology?')
  return { model: { version: 1, meta, nodes, edges }, report }
}

/**
 * Places imported nodes: classes in layers by hierarchy depth (parents above children, children near
 * their parents), enumerations in a column to the right.
 */
function layout(nodes: AppNode[], edges: AppEdge[]) {
  const COL = 250
  const PER_ROW = 6
  const parents = new Map<string, string[]>()
  for (const e of edges) if (e.data?.kind === 'subClassOf') parents.set(e.source, [...(parents.get(e.source) ?? []), e.target])
  const depth = new Map<string, number>()
  const depthOf = (id: string, seen = new Set<string>()): number => {
    if (depth.has(id)) return depth.get(id)!
    if (seen.has(id)) return 0
    seen.add(id)
    const d = Math.max(-1, ...(parents.get(id) ?? []).map((p) => depthOf(p, seen))) + 1
    depth.set(id, d)
    return d
  }
  const classes = nodes.filter((n) => n.type === 'class')
  classes.forEach((n) => depthOf(n.id))
  const height = (n: AppNode) => 70 + 21 * (n.type === 'class' ? Math.max(1, n.data.dataProperties.length) : n.type === 'enum' ? n.data.values.length : 1)

  const xIndex = new Map<string, number>()
  let y = 0
  let maxX = 0
  const maxDepth = Math.max(0, ...depth.values())
  for (let d = 0; d <= maxDepth; d++) {
    const layer = classes.filter((n) => depth.get(n.id) === d)
    // children ordered under their parents
    const score = (n: AppNode) => {
      const ps = (parents.get(n.id) ?? []).map((p) => xIndex.get(p)).filter((x): x is number => x !== undefined)
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 0
    }
    layer.sort((a, b) => score(a) - score(b))
    for (let i = 0; i < layer.length; i += PER_ROW) {
      const row = layer.slice(i, i + PER_ROW)
      row.forEach((n, j) => {
        n.position = { x: j * COL, y }
        xIndex.set(n.id, j + (i / PER_ROW) * 0.01)
        maxX = Math.max(maxX, j * COL)
      })
      y += Math.max(...row.map(height)) + 70
    }
  }
  let ey = 0
  for (const n of nodes.filter((n) => n.type === 'enum')) {
    n.position = { x: maxX + COL + 60, y: ey }
    ey += height(n) + 30
  }
  // individuals in rows under the classes
  y += 40
  nodes
    .filter((n) => n.type === 'individual')
    .forEach((n, i) => {
      n.position = { x: (i % PER_ROW) * COL, y: y + Math.floor(i / PER_ROW) * 150 }
    })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const e of edges) {
    const s = byId.get(e.source)
    const t = byId.get(e.target)
    if (!s || !t) continue
    const h = e.source === e.target ? { sourceHandle: 'r', targetHandle: 't' } : bestHandles(s, t)
    e.sourceHandle = h.sourceHandle
    e.targetHandle = h.targetHandle
  }
}
