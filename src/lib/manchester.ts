import { Store, type Quad, type Term } from 'n3'
import { parseTurtle } from './formats'
import { NS } from './rdf'

/**
 * OWL 2 Manchester syntax (https://www.w3.org/TR/owl2-manchester-syntax/), written from the Turtle export by reading
 * its OWL graph back into axioms: frames per entity (Class:, ObjectProperty:, Individual: …) in the order the Turtle
 * declares them, then the axioms about several entities (DisjointClasses:, DifferentIndividuals:).
 *
 * Every triple read is marked; anything left over can't be said in Manchester syntax and is listed in a comment at
 * the end (the tests check nothing is).
 */

const { rdf, rdfs, owl, xsd } = NS
const TYPE = `${rdf}type`

const CHARACTERISTICS: Record<string, string> = {
  FunctionalProperty: 'Functional',
  InverseFunctionalProperty: 'InverseFunctional',
  ReflexiveProperty: 'Reflexive',
  IrreflexiveProperty: 'Irreflexive',
  SymmetricProperty: 'Symmetric',
  AsymmetricProperty: 'Asymmetric',
  TransitiveProperty: 'Transitive',
}
const FACETS: Record<string, string> = {
  minInclusive: '>=',
  minExclusive: '>',
  maxInclusive: '<=',
  maxExclusive: '<',
  length: 'length',
  minLength: 'minLength',
  maxLength: 'maxLength',
  pattern: 'pattern',
  langRange: 'langRange',
}
/** annotation properties OWL knows without a declaration */
const BUILTIN_ANNOTATIONS = [
  `${rdfs}label`,
  `${rdfs}comment`,
  `${rdfs}seeAlso`,
  `${rdfs}isDefinedBy`,
  `${owl}versionInfo`,
  `${owl}deprecated`,
  `${owl}priorVersion`,
  `${owl}backwardCompatibleWith`,
  `${owl}incompatibleWith`,
]

type Rendered = { text: string; level: number } // 0 atomic, 1 restriction or not, 2 and, 3 or

export function toManchester(turtle: string): string {
  return writeManchester(turtle).text
}

/** The Manchester text, and the triples it couldn't express. */
export function writeManchester(turtle: string): { text: string; leftover: Quad[] } {
  const { quads, prefixes } = parseTurtle(turtle)
  const store = new Store(quads)
  // the store hands out new quad objects, so triples are compared by value
  const qk = (q: Quad) =>
    [q.subject.termType, q.subject.value, q.predicate.value, q.object.termType, q.object.value, q.object.termType === 'Literal' ? `${q.object.datatype?.value}@${q.object.language}` : ''].join('\u0000')
  const usedKeys = new Set<string>()
  const used = { add: (q: Quad) => usedKeys.add(qk(q)) }
  const take = (s: Term, p: string): Term[] =>
    store.getQuads(s, p, null, null).map((q) => {
      used.add(q)
      return q.object
    })
  const one = (s: Term, p: string): Term | undefined => take(s, p)[0]
  const isA = (s: Term, t: string) => store.getQuads(s, TYPE, t, null).length > 0
  const takeType = (s: Term, t: string) => store.getQuads(s, TYPE, t, null).forEach((q) => used.add(q))
  const list = (head: Term): Term[] => {
    const items: Term[] = []
    let cur: Term | undefined = head
    while (cur && cur.value !== `${rdf}nil`) {
      const first = one(cur, `${rdf}first`)
      if (first) items.push(first)
      cur = one(cur, `${rdf}rest`)
    }
    return items
  }

  // ---- names ----
  const byLength = Object.entries(prefixes).sort((a, b) => b[1].length - a[1].length)
  const name = (iri: string) => {
    for (const [p, base] of byLength) {
      const local = iri.slice(base.length)
      if (iri.startsWith(base) && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(local) && !local.endsWith('.')) return `${p}:${local}`
    }
    return `<${iri}>`
  }
  const literal = (t: Term) => {
    if (t.termType !== 'Literal') return name(t.value)
    const quoted = `"${t.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
    if (t.language) return `${quoted}@${t.language}`
    const dt = t.datatype?.value
    return !dt || dt === `${xsd}string` ? quoted : `${quoted}^^${name(dt)}`
  }
  const value = (t: Term) => (t.termType === 'Literal' ? literal(t) : name(t.value))

  // ---- what each entity is ----
  const declared = (type: string) => new Set(store.getQuads(null, TYPE, type, null).filter((q) => q.subject.termType === 'NamedNode').map((q) => q.subject.value))
  const objectProps = declared(`${owl}ObjectProperty`)
  const dataProps = declared(`${owl}DatatypeProperty`)
  const annotationProps = new Set([...declared(`${owl}AnnotationProperty`), ...BUILTIN_ANNOTATIONS])
  const isAnnotation = (p: string) => annotationProps.has(p)

  // ---- expressions ----
  const wrap = (r: Rendered, max: number) => (r.level > max ? `(${r.text})` : r.text)
  const propertyExpr = (t: Term): string => {
    if (t.termType === 'BlankNode') {
      const inv = one(t, `${owl}inverseOf`)
      if (inv) return `inverse ${name(inv.value)}`
    }
    return name(t.value)
  }
  const expr = (t: Term): Rendered => {
    if (t.termType === 'NamedNode') return { text: name(t.value), level: 0 }
    if (t.termType === 'Literal') return { text: literal(t), level: 0 }
    takeType(t, `${owl}Class`)
    takeType(t, `${rdfs}Datatype`)
    takeType(t, `${owl}Restriction`)
    const and = one(t, `${owl}intersectionOf`)
    if (and) return { text: list(and).map((x) => wrap(expr(x), 2)).join(' and '), level: 2 }
    const or = one(t, `${owl}unionOf`)
    if (or) return { text: list(or).map((x) => wrap(expr(x), 3)).join(' or '), level: 3 }
    const not = one(t, `${owl}complementOf`) ?? one(t, `${owl}datatypeComplementOf`)
    if (not) return { text: `not ${wrap(expr(not), 0)}`, level: 1 }
    const oneOf = one(t, `${owl}oneOf`)
    if (oneOf) return { text: `{${list(oneOf).map(value).join(' , ')}}`, level: 0 }
    const onDatatype = one(t, `${owl}onDatatype`)
    if (onDatatype) {
      const facets = list(one(t, `${owl}withRestrictions`)!).flatMap((f) =>
        Object.entries(FACETS).flatMap(([k, sym]) => take(f, xsd + k).map((v) => `${sym} ${literal(v)}`)),
      )
      return { text: `${name(onDatatype.value)}[${facets.join(' , ')}]`, level: 0 }
    }
    const onProperty = one(t, `${owl}onProperty`)
    if (onProperty) {
      const p = propertyExpr(onProperty)
      const filler = (f: Term | undefined) => (f ? ` ${wrap(expr(f), 0)}` : '')
      const some = one(t, `${owl}someValuesFrom`)
      if (some) return { text: `${p} some ${wrap(expr(some), 0)}`, level: 1 }
      const only = one(t, `${owl}allValuesFrom`)
      if (only) return { text: `${p} only ${wrap(expr(only), 0)}`, level: 1 }
      const v = one(t, `${owl}hasValue`)
      if (v) return { text: `${p} value ${value(v)}`, level: 1 }
      if (one(t, `${owl}hasSelf`)) return { text: `${p} Self`, level: 1 }
      const qualifier = one(t, `${owl}onClass`) ?? one(t, `${owl}onDataRange`)
      for (const [word, preds] of [
        ['exactly', ['cardinality', 'qualifiedCardinality']],
        ['min', ['minCardinality', 'minQualifiedCardinality']],
        ['max', ['maxCardinality', 'maxQualifiedCardinality']],
      ] as const) {
        for (const pred of preds) {
          const n = one(t, owl + pred)
          if (n) return { text: `${p} ${word} ${n.value}${filler(qualifier)}`, level: 1 }
        }
      }
    }
    return { text: `owl:Thing /* unsupported expression ${t.value} */`, level: 0 }
  }
  const exprText = (t: Term) => expr(t).text

  // ---- annotations on axioms (owl:Axiom), found by what they annotate ----
  const axiomKey = (s: string, p: string, o: string) => `${s}\u0000${p}\u0000${o}`
  const axiomAnnotations = new Map<string, string[]>()
  for (const q of store.getQuads(null, TYPE, `${owl}Axiom`, null)) {
    const ax = q.subject
    used.add(q)
    const s = one(ax, `${owl}annotatedSource`)
    const p = one(ax, `${owl}annotatedProperty`)
    const o = one(ax, `${owl}annotatedTarget`)
    if (!s || !p || !o) continue
    // the target is rendered (a restriction is a copy of the annotated one, not the same blank node)
    const k = axiomKey(s.value, p.value, o.termType === 'BlankNode' ? exprText(o) : value(o))
    const anns = store.getQuads(ax, null, null, null).filter((x) => isAnnotation(x.predicate.value))
    anns.forEach((x) => used.add(x))
    axiomAnnotations.set(k, [...(axiomAnnotations.get(k) ?? []), ...anns.map((x) => `${name(x.predicate.value)} ${value(x.object)}`)])
  }
  /** an item of a frame section, with the annotations of its axiom */
  const item = (s: Term, p: string, text: string) => {
    const anns = axiomAnnotations.get(axiomKey(s.value, p, text))
    return anns?.length ? `Annotations: ${anns.join(', ')}\n            ${text}` : text
  }

  // ---- output ----
  const out: string[] = ['# OWL 2 Manchester syntax, written by Ontology Modeler', '']
  for (const [p, iri] of Object.entries(prefixes)) out.push(`Prefix: ${p}: <${iri}>`)
  out.push('')
  const section = (keyword: string, items: string[]) => {
    if (items.length) out.push(`    ${keyword}:`, ...items.map((x, i) => `        ${x}${i < items.length - 1 ? ',' : ''}`), '')
  }
  const annotationsOf = (s: Term) =>
    store
      .getQuads(s, null, null, null)
      .filter((q) => isAnnotation(q.predicate.value))
      .map((q) => {
        used.add(q)
        return item(s, q.predicate.value, `${name(q.predicate.value)} ${value(q.object)}`)
      })
  const items = (s: Term, p: string, render: (t: Term) => string = exprText) => take(s, p).map((o) => item(s, p, render(o)))

  // the ontology
  const ont = store.getQuads(null, TYPE, `${owl}Ontology`, null)[0]
  if (ont) {
    used.add(ont)
    const version = one(ont.subject, `${owl}versionIRI`)
    out.push(`Ontology: <${ont.subject.value}>${version ? ` <${version.value}>` : ''}`, '')
    for (const imp of take(ont.subject, `${owl}imports`)) out.push(`Import: <${imp.value}>`)
    section('Annotations', annotationsOf(ont.subject))
  } else {
    out.push('Ontology:', '')
  }

  // entities, in the order the Turtle names them
  const subjects: Term[] = []
  const seen = new Set<string>()
  for (const q of quads) {
    if (q.subject.termType === 'NamedNode' && !seen.has(q.subject.value)) {
      seen.add(q.subject.value)
      subjects.push(q.subject)
    }
  }
  const frame = (kind: string, s: Term, body: () => void) => {
    out.push(`${kind}: ${name(s.value)}`, '')
    body()
  }
  const characteristics = (s: Term) =>
    Object.entries(CHARACTERISTICS)
      .filter(([t]) => isA(s, owl + t))
      .map(([t, word]) => {
        takeType(s, owl + t)
        return item(s, TYPE, name(owl + t)) === name(owl + t) ? word : item(s, TYPE, name(owl + t)).replace(name(owl + t), word)
      })

  const disjointUnions: string[] = []
  const kinds: [string, (s: Term) => void][] = [
    [
      `${owl}AnnotationProperty`,
      (s) =>
        frame('AnnotationProperty', s, () => {
          section('Annotations', annotationsOf(s))
          section('SubPropertyOf', items(s, `${rdfs}subPropertyOf`))
          // an annotation property's domain and range are plain IRIs, written in full
          section('Domain', items(s, `${rdfs}domain`, (t) => `<${t.value}>`))
          section('Range', items(s, `${rdfs}range`, (t) => `<${t.value}>`))
        }),
    ],
    [
      `${rdfs}Datatype`,
      (s) =>
        frame('Datatype', s, () => {
          section('Annotations', annotationsOf(s))
          section('EquivalentTo', items(s, `${owl}equivalentClass`))
        }),
    ],
    [
      `${owl}ObjectProperty`,
      (s) =>
        frame('ObjectProperty', s, () => {
          section('Annotations', annotationsOf(s))
          section('Domain', items(s, `${rdfs}domain`))
          section('Range', items(s, `${rdfs}range`))
          section('Characteristics', characteristics(s))
          section('SubPropertyOf', items(s, `${rdfs}subPropertyOf`, (t) => propertyExpr(t)))
          section('EquivalentTo', items(s, `${owl}equivalentProperty`, (t) => propertyExpr(t)))
          section('DisjointWith', items(s, `${owl}propertyDisjointWith`, (t) => propertyExpr(t)))
          section('InverseOf', items(s, `${owl}inverseOf`, (t) => propertyExpr(t)))
          section('SubPropertyChain', take(s, `${owl}propertyChainAxiom`).map((l) => list(l).map(propertyExpr).join(' o ')))
        }),
    ],
    [
      `${owl}DatatypeProperty`,
      (s) =>
        frame('DataProperty', s, () => {
          section('Annotations', annotationsOf(s))
          section('Domain', items(s, `${rdfs}domain`))
          section('Range', items(s, `${rdfs}range`))
          section('Characteristics', characteristics(s))
          section('SubPropertyOf', items(s, `${rdfs}subPropertyOf`, (t) => name(t.value)))
          section('EquivalentTo', items(s, `${owl}equivalentProperty`, (t) => name(t.value)))
          section('DisjointWith', items(s, `${owl}propertyDisjointWith`, (t) => name(t.value)))
        }),
    ],
    [
      `${owl}Class`,
      (s) =>
        frame('Class', s, () => {
          section('Annotations', annotationsOf(s))
          section('SubClassOf', items(s, `${rdfs}subClassOf`))
          const equivalents = items(s, `${owl}equivalentClass`)
          section('DisjointWith', items(s, `${owl}disjointWith`))
          // DisjointUnionOf: is in the specification, but the OWL API (and so Protégé) can't read it: the same thing
          // is said as "equivalent to the union" plus "the parts are disjoint"
          const unions = take(s, `${owl}disjointUnionOf`).map((l) => list(l).map((x) => wrap(expr(x), 3)))
          section('EquivalentTo', [...equivalents, ...unions.map((parts) => parts.join(' or '))])
          for (const parts of unions) disjointUnions.push(`DisjointClasses: ${parts.join(', ')}`)
          section('HasKey', take(s, `${owl}hasKey`).map((l) => list(l).map(propertyExpr).join(', ')))
        }),
    ],
    [
      `${owl}NamedIndividual`,
      (s) =>
        frame('Individual', s, () => {
          section('Annotations', annotationsOf(s))
          section(
            'Types',
            store
              .getQuads(s, TYPE, null, null)
              .filter((q) => q.object.value !== `${owl}NamedIndividual`)
              .map((q) => {
                used.add(q)
                return item(s, TYPE, exprText(q.object))
              }),
          )
          const facts = store
            .getQuads(s, null, null, null)
            .filter((q) => objectProps.has(q.predicate.value) || dataProps.has(q.predicate.value))
            .map((q) => {
              used.add(q)
              return item(s, q.predicate.value, `${name(q.predicate.value)} ${value(q.object)}`)
            })
          for (const n of store.getQuads(null, `${owl}sourceIndividual`, s, null)) {
            const neg = n.subject
            if (!isA(neg, `${owl}NegativePropertyAssertion`)) continue
            takeType(neg, `${owl}NegativePropertyAssertion`)
            used.add(n)
            const p = one(neg, `${owl}assertionProperty`)
            const v = one(neg, `${owl}targetIndividual`) ?? one(neg, `${owl}targetValue`)
            if (p && v) facts.push(`not ${propertyExpr(p)} ${value(v)}`)
          }
          section('Facts', facts)
          section('SameAs', items(s, `${owl}sameAs`, (t) => name(t.value)))
          section('DifferentFrom', items(s, `${owl}differentFrom`, (t) => name(t.value)))
        }),
    ],
  ]
  for (const [type, write] of kinds) {
    for (const s of subjects) {
      if (!isA(s, type)) continue
      takeType(s, type)
      write(s)
    }
  }

  // axioms about several things at once
  const general = (type: string, keyword: string, membersPred: string[], render: (t: Term) => string) => {
    for (const q of store.getQuads(null, TYPE, type, null)) {
      used.add(q)
      const members = membersPred.map((p) => one(q.subject, p)).find(Boolean)
      if (!members) continue
      const anns = store.getQuads(q.subject, null, null, null).filter((x) => isAnnotation(x.predicate.value))
      anns.forEach((x) => used.add(x))
      const prefix = anns.length ? `Annotations: ${anns.map((x) => `${name(x.predicate.value)} ${value(x.object)}`).join(', ')}\n    ` : ''
      out.push(`${keyword}: ${prefix}${list(members).map(render).join(', ')}`, '')
    }
  }
  for (const d of disjointUnions) out.push(d, '')
  general(`${owl}AllDisjointClasses`, 'DisjointClasses', [`${owl}members`], exprText)
  general(`${owl}AllDifferent`, 'DifferentIndividuals', [`${owl}distinctMembers`, `${owl}members`], (t) => name(t.value))
  general(`${owl}AllDisjointProperties`, 'DisjointProperties', [`${owl}members`], propertyExpr)

  // a typed thing with no frame of its own (e.g. a punned name) still has its types read; anything else is listed
  const leftover = quads.filter((q) => !usedKeys.has(qk(q)) && !(q.predicate.value === TYPE && q.object.value === `${owl}Ontology`))
  if (leftover.length) {
    out.push('# Not expressible in this file (kept in the Turtle export):')
    for (const q of leftover) out.push(`#   ${q.subject.value} ${q.predicate.value} ${q.object.value}`)
    out.push('')
  }
  return { text: out.join('\n'), leftover }
}
