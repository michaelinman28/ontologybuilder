import type { AppEdge, AppNode, Cardinality, ClassNodeT, DataProperty, FillerExpr, OntologyMeta, Range, Restriction } from '../types'
import { annotationProperties } from './annotations'
import { disjointPairs, selfAndAncestors } from './disjoint'
import { enumIdOf, individualLocalName, isEnumRange, membersOf } from './model'
import { toLocalName } from './names'
import { termIri, termRef } from './terms'
import { isCounted, objectProperties, propKey, restrictionText } from './properties'
import { lit, toTurtle, valueLiteral } from './turtle'
import { facetShacl, facetWords, hasFacets } from './facets'
import type { XsdType } from '../types'

/**
 * SHACL shapes generated from the model, for validating data (individuals, or instance data from elsewhere).
 *
 * OWL and SHACL read the same model differently. OWL is open-world: "every Patient has exactly one
 * medicalRecordNumber" lets a reasoner *infer* that an unknown number exists. SHACL is closed-world: it checks the data
 * as it is and reports the Patient whose number is missing. The shapes say:
 *  - per class (sh:targetClass, so members of its subclasses too when the data includes the ontology's subClassOf):
 *    each data property's type or enumeration and how many values it has; each object property's class and count;
 *    optionally each restriction (some / only / value / min / max / exactly, class expressions too);
 *  - disjoint classes (sh:not), closed classes (sh:in), keys (unique values; SHACL-SPARQL), and optionally closed shapes;
 *  - functional and inverse functional properties, declared domains and ranges;
 *  - limits on values (facets: sh:minInclusive, sh:maxLength, sh:pattern …) and disjoint properties (sh:disjoint).
 * Class axioms written as class expressions aren't turned into shapes: SHACL checks data, and those axioms are
 * for the reasoner (it applies them, and its inferences can feed the data check).
 */

export type ShaclOptions = {
  /** class restrictions (and definitions) become checks on each member's data */
  restrictions: boolean
  /** keys become uniqueness checks (these use SPARQL: SHACL-SPARQL, supported by most validators) */
  keys: boolean
  /** members may only use the properties their classes name (sh:closed) */
  closed: boolean
}

export const DEFAULT_SHACL_OPTIONS: ShaclOptions = { restrictions: true, keys: true, closed: false }

const SH = 'http://www.w3.org/ns/shacl#'
const RDFS_SUBCLASS = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type'

const counts = (c: Cardinality): [number | undefined, number | undefined] =>
  c === '1' ? [1, 1] : c === '0..1' ? [undefined, 1] : c === '1..*' ? [1, undefined] : [undefined, undefined]

const howMany = (min: number | undefined, max: number | undefined) =>
  min === 1 && max === 1 ? 'exactly one' : max === 1 ? 'at most one' : min === 1 ? 'at least one' : 'any number of'

/** "[ a ; b ]" laid out over several lines */
const block = (lines: string[], indent = '    ') => `[\n${indent}    ${lines.join(` ;\n${indent}    `)}\n${indent}]`

export function toShacl(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[], opts: ShaclOptions = DEFAULT_SHACL_OPTIONS): string {
  const base = meta.baseIri.replace(/[#/]+$/, '')
  const p = meta.prefix || 'ex'
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const classes = nodes.filter((n): n is ClassNodeT => n.type === 'class')
  const local = (n: AppNode) => toLocalName(n.data.label, true)
  const cls = (n: AppNode) => termRef(meta, n.data.label, true)
  const prop = (name: string) => termRef(meta, name, false)
  const ind = (n: AppNode) => `${p}:${individualLocalName(n.data.label)}`
  const isClassId = (id: string) => byId.get(id)?.type === 'class'

  // an inverse name is the forward property read backwards
  const objEntries = new Map(objectProperties(edges).map((e) => [propKey(e.name), e]))
  const pathOf = (name: string) => {
    const e = objEntries.get(propKey(name))
    return e?.inverseOf ? `[ sh:inversePath ${prop(e.inverseOf)} ]` : prop(name)
  }
  const dataRange = new Map<string, Range>()
  for (const c of classes) for (const dp of c.data.dataProperties) if (dp.name.trim() && !dataRange.has(propKey(dp.name))) dataRange.set(propKey(dp.name), dp.range)

  /** constraints on a value of the given type: a datatype, or one of an enumeration's values */
  const valueType = (range: Range): string[] | null => {
    if (isEnumRange(range)) {
      const en = byId.get(enumIdOf(range))
      return en?.type === 'enum' ? [`sh:in ( ${en.data.values.map(lit).join(' ')} )`] : null
    }
    // strings may carry a language tag
    if (range === 'string') return ['sh:or ( [ sh:datatype xsd:string ] [ sh:datatype rdf:langString ] )']
    return [`sh:datatype xsd:${range}`]
  }
  const rangeText = (range: Range) => {
    if (!isEnumRange(range)) return range
    return `one of ${byId.get(enumIdOf(range))?.data.label ?? 'its values'}`
  }

  /** constraints a value must meet to belong to a class expression, or null if part of it was deleted */
  const exprConstraints = (x: FillerExpr): string[] | null => {
    if (x.op === 'nested') {
      if (!x.property.trim()) return null
      const inner = [`sh:path ${pathOf(x.property)}`]
      const t = byId.get(x.target)
      if (x.quantifier === 'value') {
        if (t?.type !== 'individual') return null
        inner.push(`sh:hasValue ${ind(t)}`)
      } else if (x.target) {
        if (t?.type !== 'class') return null
        inner.push(...(x.quantifier === 'some' ? [`sh:qualifiedValueShape [ sh:class ${cls(t)} ]`, 'sh:qualifiedMinCount 1'] : [`sh:class ${cls(t)}`]))
      } else if (x.quantifier === 'some') inner.push('sh:minCount 1')
      else return []
      return [`sh:property [ ${inner.join(' ; ')} ]`]
    }
    if (!x.classes.length || !x.classes.every(isClassId)) return null
    const names = x.classes.map((id) => cls(byId.get(id)!))
    if (x.op === 'not') return [`sh:not [ sh:class ${names[0]} ]`]
    if (x.op === 'and') return names.map((n) => `sh:class ${n}`)
    return [`sh:or ( ${names.map((n) => `[ sh:class ${n} ]`).join(' ')} )`]
  }

  /** a restriction as a property shape (null when it says nothing checkable, or refers to something deleted) */
  const restrictionShape = (r: Restriction, owner: ClassNodeT): string[] | null => {
    if (!r.property.trim()) return null
    const obj = r.propertyKind === 'object'
    const path = obj ? pathOf(r.property) : prop(r.property)
    let vs: string[] | null = []
    if (obj && r.quantifier !== 'value') {
      if (r.fillerExpr) vs = exprConstraints(r.fillerExpr)
      else if (r.filler) vs = isClassId(r.filler) ? [`sh:class ${cls(byId.get(r.filler)!)}`] : null
    } else if (!obj && r.filler && r.quantifier !== 'value') vs = valueType(r.filler as Range)
    if (vs === null) return null
    const lines = [`sh:path ${path}`]
    const qualified = (key: 'Min' | 'Max', n: number) => [`sh:qualifiedValueShape [ ${vs!.join(' ; ')} ]`, `sh:qualified${key}Count ${n}`]
    switch (r.quantifier) {
      case 'some':
        lines.push(...(vs.length ? qualified('Min', 1) : ['sh:minCount 1']))
        break
      case 'only':
        if (!vs.length) return null // "only Thing" says nothing
        lines.push(...vs)
        break
      case 'value': {
        if (obj) {
          const t = byId.get(r.filler)
          if (t?.type !== 'individual') return null
          lines.push(`sh:hasValue ${ind(t)}`)
        } else {
          if (!r.value?.trim()) return null
          lines.push(`sh:hasValue ${valueLiteral(r.value, dataRange.get(propKey(r.property)))}`)
        }
        break
      }
      default: {
        if (!isCounted(r.quantifier) || r.count === undefined) return null
        const n = r.count
        const keys: ('Min' | 'Max')[] = r.quantifier === 'min' ? ['Min'] : r.quantifier === 'max' ? ['Max'] : ['Min', 'Max']
        if (vs.length) {
          // one qualified shape can carry both counts
          lines.push(`sh:qualifiedValueShape [ ${vs.join(' ; ')} ]`, ...keys.map((k) => `sh:qualified${k}Count ${n}`))
        } else lines.push(...keys.map((k) => `sh:${k.toLowerCase()}Count ${n}`))
      }
    }
    lines.push(`sh:message ${lit(`Every ${owner.data.label}${r.defining ? ' (by its definition)' : ''}: ${restrictionText(r, nodes)}`)}`)
    return lines
  }

  /** a data property row as a property shape */
  const dataShape = (dp: DataProperty, owner: ClassNodeT, order: number): string[] | null => {
    const vt = valueType(dp.range)
    if (!vt) return null
    const min = dp.required ? 1 : undefined
    const max = dp.multiple ? undefined : 1
    const limits = hasFacets(dp.facets) && !isEnumRange(dp.range) ? facetShacl(dp.facets, dp.range as XsdType) : []
    const limitWords = limits.length ? `, ${facetWords(dp.facets)}` : ''
    return [
      `sh:path ${prop(dp.name)}`,
      `sh:name ${lit(dp.name)}`,
      ...(dp.description?.trim() ? [`sh:description ${lit(dp.description.trim())}`] : []),
      ...vt,
      ...(min ? [`sh:minCount ${min}`] : []),
      ...(max ? [`sh:maxCount ${max}`] : []),
      ...limits,
      ...(dp.disjointWith ?? []).filter((x) => x.trim()).map((x) => `sh:disjoint ${prop(x)}`),
      `sh:order ${order}`,
      `sh:message ${lit(`Every ${owner.data.label} has ${howMany(min, max)} ${dp.name} (${rangeText(dp.range)}${limitWords})${dp.disjointWith?.length ? `, never the same as its ${dp.disjointWith.join(' or ')}` : ''}`)}`,
    ]
  }

  /** the paths (predicates only) a class's own shape names: used to close shapes */
  const ownPredicates = (c: ClassNodeT): Set<string> => {
    const out = new Set<string>()
    for (const dp of c.data.dataProperties) if (dp.name.trim()) out.add(prop(dp.name))
    for (const e of edges) if (e.source === c.id && e.data?.kind === 'objectProperty' && e.data.label.trim()) out.add(prop(e.data.label))
    for (const r of c.data.restrictions ?? []) {
      if (!r.property.trim()) continue
      if (r.propertyKind === 'data' || !objEntries.get(propKey(r.property))?.inverseOf) out.add(prop(r.property))
    }
    return out
  }

  const shapes: string[] = []
  for (const c of classes) {
    const props: string[][] = []
    let order = 0
    for (const dp of c.data.dataProperties) {
      if (!dp.name.trim()) continue
      const s = dataShape(dp, c, order++)
      if (s) props.push(s)
    }
    // links from this class, grouped by property
    const links = new Map<string, AppEdge[]>()
    for (const e of edges) {
      if (e.source !== c.id || e.data?.kind !== 'objectProperty' || !e.data.label.trim() || !isClassId(e.target)) continue
      links.set(propKey(e.data.label), [...(links.get(propKey(e.data.label)) ?? []), e])
    }
    for (const group of links.values()) {
      const name = group[0].data!.label
      const targets = group.map((e) => byId.get(e.target)!)
      const ofTargets = targets.map((t) => t.data.label).join(' or ')
      if (group.length === 1) {
        const [min, max] = counts(group[0].data!.cardinality)
        props.push([
          `sh:path ${prop(name)}`,
          `sh:name ${lit(name)}`,
          `sh:class ${cls(targets[0])}`,
          ...(min ? [`sh:minCount ${min}`] : []),
          ...(max ? [`sh:maxCount ${max}`] : []),
          ...[...new Set(group.flatMap((e) => e.data!.disjointWith ?? []))].filter((x) => x.trim()).map((x) => `sh:disjoint ${prop(x)}`),
          `sh:order ${order++}`,
          `sh:message ${lit(`Every ${c.data.label} has ${howMany(min, max)} ${name}, which must be a ${ofTargets}`)}`,
        ])
        continue
      }
      // several links with the same name: each value is one of their classes, and each link keeps its own count
      props.push([
        `sh:path ${prop(name)}`,
        `sh:name ${lit(name)}`,
        `sh:or ( ${targets.map((t) => `[ sh:class ${cls(t)} ]`).join(' ')} )`,
        `sh:order ${order++}`,
        `sh:message ${lit(`Every ${name} of a ${c.data.label} must be a ${ofTargets}`)}`,
      ])
      group.forEach((e, i) => {
        const [min, max] = counts(e.data!.cardinality)
        if (!min && !max) return
        props.push([
          `sh:path ${prop(name)}`,
          `sh:qualifiedValueShape [ sh:class ${cls(targets[i])} ]`,
          ...(min ? [`sh:qualifiedMinCount ${min}`] : []),
          ...(max ? [`sh:qualifiedMaxCount ${max}`] : []),
          `sh:message ${lit(`Every ${c.data.label} has ${howMany(min, max)} ${name} that is a ${targets[i].data.label}`)}`,
        ])
      })
    }
    if (opts.restrictions) {
      for (const r of c.data.restrictions ?? []) {
        const s = restrictionShape(r, c)
        if (s) props.push(s)
      }
    }

    const lines = [`${`shapes:${local(c)}`} a sh:NodeShape`, `    sh:targetClass ${cls(c)}`, `    rdfs:label ${lit(c.data.label)}`]
    if (c.data.description?.trim()) lines.push(`    rdfs:comment ${lit(c.data.description.trim())}`)
    if (props.length) lines.push(`    sh:property ${props.map((x) => block(x)).join(' ,\n        ')}`)
    if (opts.closed) {
      // own properties are on the shape; inherited ones, a subclass's own (a Patient is a Person, and Person's shape
      // applies to it), annotations and identity statements are allowed too
      const inherited = new Set<string>()
      const related = new Set(selfAndAncestors(c.id, edges))
      for (const n of nodes) if (n.type === 'class' && selfAndAncestors(n.id, edges).has(c.id)) related.add(n.id)
      for (const a of related) {
        const n = byId.get(a)
        if (a !== c.id && n?.type === 'class') for (const x of ownPredicates(n)) inherited.add(x)
      }
      for (const x of ownPredicates(c)) inherited.delete(x)
      const ignored = ['rdf:type', 'rdfs:label', 'rdfs:comment', 'owl:sameAs', 'owl:differentFrom', ...annotationProperties(meta).map((a) => a.curie), ...inherited]
      lines.push('    sh:closed true', `    sh:ignoredProperties ( ${[...new Set(ignored)].join(' ')} )`)
    }
    shapes.push(lines.join(' ;\n') + ' .', '')
  }

  // ---- shapes that apply across classes ----
  const extra: string[] = []
  const shapeName = (...parts: string[]) => `shapes:${parts.map((x) => toLocalName(x, true)).join('-')}`

  for (const pair of disjointPairs(nodes, edges)) {
    const a = byId.get(pair.a)
    const b = byId.get(pair.b)
    if (a?.type !== 'class' || b?.type !== 'class') continue
    extra.push(
      [
        `${shapeName(local(a), 'Not', local(b))} a sh:NodeShape`,
        `    sh:targetClass ${cls(a)}`,
        `    sh:not [ sh:class ${cls(b)} ]`,
        `    sh:message ${lit(`Nothing can be both a ${a.data.label} and a ${b.data.label}`)}`,
      ].join(' ;\n') + ' .',
      '',
    )
  }
  for (const c of classes) {
    if (!c.data.enumerated) continue
    const members = membersOf(c.id, nodes, edges)
    extra.push(
      [
        `${shapeName(local(c), 'Members')} a sh:NodeShape`,
        `    sh:targetClass ${cls(c)}`,
        `    sh:in ( ${members.map(ind).join(' ')} )`,
        `    sh:message ${lit(`The only members of ${c.data.label} are ${members.map((m) => m.data.label).join(', ') || '(none)'}`)}`,
      ].join(' ;\n') + ' .',
      '',
    )
  }
  if (opts.keys) {
    for (const c of classes) {
      const keyProps = c.data.dataProperties.filter((dp) => dp.key && dp.name.trim())
      if (!keyProps.length) continue
      const triples = keyProps.flatMap((dp, i) => [`$this <${termIri(meta, dp.name, false)}> ?v${i} .`, `?other <${termIri(meta, dp.name, false)}> ?v${i} .`])
      const names = keyProps.map((dp) => dp.name).join(' and ')
      extra.push(
        [
          `${shapeName(local(c), 'Key')} a sh:NodeShape`,
          `    sh:targetClass ${cls(c)}`,
          `    sh:sparql ${block(
            [
              'a sh:SPARQLConstraint',
              `sh:message ${lit(`Another ${c.data.label} has the same ${names} ({?other})`)}`,
              `sh:select """
            SELECT $this ?other WHERE {
              ${triples.join('\n              ')}
              ?other <${RDF_TYPE}>/<${RDFS_SUBCLASS}>* <${termIri(meta, c.data.label, true)}> .
              FILTER (?other != $this)
            }"""`,
            ],
            '    ',
          )}`,
        ].join(' ;\n') + ' .',
        '',
      )
    }
  }
  // property-wide rules: functional, inverse functional, declared domain and range
  const seen = new Set<string>()
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty' || !e.data.label.trim()) continue
    const k = propKey(e.data.label)
    if (seen.has(k)) continue
    seen.add(k)
    const name = e.data.label
    const chars = e.data.characteristics ?? []
    if (chars.includes('functional')) {
      extra.push(
        `${shapeName(k, 'Functional')} a sh:NodeShape ;\n    sh:targetSubjectsOf ${prop(name)} ;\n    sh:property [ sh:path ${prop(name)} ; sh:maxCount 1 ; sh:message ${lit(`${name} is functional: at most one value each`)} ] .`,
        '',
      )
    }
    if (chars.includes('inverseFunctional')) {
      extra.push(
        `${shapeName(k, 'InverseFunctional')} a sh:NodeShape ;\n    sh:targetObjectsOf ${prop(name)} ;\n    sh:property [ sh:path [ sh:inversePath ${prop(name)} ] ; sh:maxCount 1 ; sh:message ${lit(`${name} is inverse functional: each value belongs to only one subject`)} ] .`,
        '',
      )
    }
    const dom = e.data.declaredDomain ? byId.get(e.data.declaredDomain) : undefined
    const rng = e.data.declaredRange ? byId.get(e.data.declaredRange) : undefined
    if (dom?.type === 'class') {
      extra.push(
        `${shapeName(k, 'Domain')} a sh:NodeShape ;\n    sh:targetSubjectsOf ${prop(name)} ;\n    sh:class ${cls(dom)} ;\n    sh:message ${lit(`Anything with ${name} must be a ${dom.data.label}`)} .`,
        '',
      )
    }
    if (rng?.type === 'class') {
      extra.push(
        `${shapeName(k, 'Range')} a sh:NodeShape ;\n    sh:targetObjectsOf ${prop(name)} ;\n    sh:class ${cls(rng)} ;\n    sh:message ${lit(`Every value of ${name} must be a ${rng.data.label}`)} .`,
        '',
      )
    }
  }

  // reuse the ontology's prefixes (they include the annotation vocabularies)
  const prefixes = toTurtle(meta, nodes, edges)
    .split('\n')
    .filter((l) => l.startsWith('@prefix'))
  const head = [
    ...prefixes,
    `@prefix sh: <${SH}> .`,
    `@prefix shapes: <${base}/shapes#> .`,
    '',
    `<${base}/shapes> a owl:Ontology ;`,
    `    rdfs:label ${lit(`${meta.name} (SHACL shapes)`)} ;`,
    `    rdfs:comment ${lit(
      'Generated by Ontology Modeler. Validate data together with the ontology: its rdfs:subClassOf statements decide which shapes apply to members of subclasses. SHACL checks the data as stated (closed world); run a reasoner first to check inferred facts too.',
    )} ;`,
    `    owl:imports <${base}> .`,
    '',
    '# ---------- One shape per class ----------',
    '',
  ]
  return [...head, ...shapes, ...(extra.length ? ['# ---------- Across classes ----------', '', ...extra] : [])].join('\n')
}
