import { Parser, Writer, type Quad, type Term } from 'n3'
import { NS } from './rdf'

/**
 * The OWL export in other RDF syntaxes. Each is written from the Turtle export (the one source of truth), so every
 * format states exactly the same triples. Manchester syntax, which isn't RDF, is in manchester.ts.
 */

export type OwlFormat = 'turtle' | 'rdfxml' | 'jsonld' | 'ntriples' | 'manchester'

export type ParsedTurtle = { quads: Quad[]; prefixes: Record<string, string> }

export function parseTurtle(turtle: string): ParsedTurtle {
  const prefixes: Record<string, string> = {}
  const quads = new Parser().parse(turtle, null, (prefix, iri) => {
    prefixes[prefix] = typeof iri === 'string' ? iri : iri.value
  })
  return { quads, prefixes }
}

export function toNTriples(turtle: string): string {
  return new Writer({ format: 'N-Triples' }).quadsToString(parseTurtle(turtle).quads)
}

/** JSON-LD, compacted with the Turtle's prefixes (lists become @list). */
export async function toJsonLd(turtle: string): Promise<string> {
  const { prefixes } = parseTurtle(turtle)
  const { default: jsonld } = await import('jsonld')
  const nquads = new Writer({ format: 'N-Quads' }).quadsToString(parseTurtle(turtle).quads)
  const expanded = await jsonld.fromRDF(nquads, { format: 'application/n-quads' })
  const compacted = await jsonld.compact(expanded, { '@context': prefixes } as never)
  return JSON.stringify(compacted, null, 2) + '\n'
}

// ---------- RDF/XML ----------

const NCNAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/
const RDF_TYPE = `${NS.rdf}type`
const FIRST = `${NS.rdf}first`
const REST = `${NS.rdf}rest`
const NIL = `${NS.rdf}nil`

// a carriage return is escaped, or XML readers turn it into a plain line break
const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;')
const escAttr = (s: string) => escText(s).replace(/"/g, '&quot;')

/**
 * RDF/XML as OWL tools write it: one element per named thing, typed by its first rdf:type, with anonymous
 * restrictions and lists nested where they are used (lists of resources as rdf:parseType="Collection").
 */
export function toRdfXml(turtle: string): string {
  const { quads, prefixes } = parseTurtle(turtle)
  const ns: Record<string, string> = { rdf: NS.rdf, ...prefixes }
  const prefixOf = new Map(Object.entries(ns).map(([p, iri]) => [iri, p]))
  let generated = 0
  /** a prefixed XML name for an IRI, or undefined when it can't have one */
  const qname = (iri: string): string | undefined => {
    const cut = Math.max(iri.lastIndexOf('#'), iri.lastIndexOf('/')) + 1
    const base = iri.slice(0, cut)
    const local = iri.slice(cut)
    if (!cut || !NCNAME.test(local)) return undefined
    let p = prefixOf.get(base)
    if (p === undefined || p === '') {
      p = `ns${++generated}`
      prefixOf.set(base, p)
      ns[p] = base
    }
    return `${p}:${local}`
  }

  const bySubject = new Map<string, { term: Term; quads: Quad[] }>()
  const key = (t: Term) => `${t.termType}:${t.value}`
  const refs = new Map<string, number>()
  for (const q of quads) {
    const k = key(q.subject)
    if (!bySubject.has(k)) bySubject.set(k, { term: q.subject, quads: [] })
    bySubject.get(k)!.quads.push(q)
    if (q.object.termType === 'BlankNode') refs.set(key(q.object), (refs.get(key(q.object)) ?? 0) + 1)
  }
  const nested = (t: Term) => t.termType === 'BlankNode' && refs.get(key(t)) === 1 && bySubject.has(key(t))
  const nodeIds = new Map<string, string>()
  const nodeId = (t: Term) => {
    if (!nodeIds.has(t.value)) nodeIds.set(t.value, `b${nodeIds.size + 1}`)
    return nodeIds.get(t.value)!
  }

  /** the items of a list that can be written as a Collection: resources only, each list node used once */
  const collection = (head: Term): Term[] | undefined => {
    const items: Term[] = []
    let cur = head
    for (let guard = 0; guard < 10000; guard++) {
      if (cur.termType === 'NamedNode' && cur.value === NIL) return items
      if (cur.termType !== 'BlankNode' || !nested(cur)) return undefined
      const qs = bySubject.get(key(cur))!.quads
      const first = qs.find((q) => q.predicate.value === FIRST)
      const rest = qs.find((q) => q.predicate.value === REST)
      if (!first || !rest || qs.length !== 2 || first.object.termType === 'Literal') return undefined
      if (first.object.termType === 'BlankNode' && !nested(first.object)) return undefined
      items.push(first.object)
      cur = rest.object
    }
    return undefined
  }

  const out: string[] = []
  const writeNode = (term: Term, indent: string, inline: boolean) => {
    const entry = bySubject.get(key(term))
    const qs = entry?.quads ?? []
    const typeQuad = qs.find((q) => q.predicate.value === RDF_TYPE && q.object.termType === 'NamedNode' && qname(q.object.value))
    const tag = typeQuad ? qname(typeQuad.object.value)! : 'rdf:Description'
    // a blank node needs a label only when it is referred to from more than one place
    const attr = term.termType === 'NamedNode' ? ` rdf:about="${escAttr(term.value)}"` : inline || !refs.get(key(term)) ? '' : ` rdf:nodeID="${nodeId(term)}"`
    const props = qs.filter((q) => q !== typeQuad)
    if (!props.length) {
      out.push(`${indent}<${tag}${attr}/>`)
      return
    }
    out.push(`${indent}<${tag}${attr}>`)
    for (const q of props) writeProperty(q, `${indent}    `)
    out.push(`${indent}</${tag}>`)
  }
  const writeProperty = (q: Quad, indent: string) => {
    const p = qname(q.predicate.value)
    if (!p) throw new Error(`RDF/XML can't name the property ${q.predicate.value}`)
    const o = q.object
    if (o.termType === 'Literal') {
      const dt = o.datatype?.value
      const a = o.language ? ` xml:lang="${escAttr(o.language)}"` : dt && dt !== `${NS.xsd}string` ? ` rdf:datatype="${escAttr(dt)}"` : ''
      out.push(`${indent}<${p}${a}>${escText(o.value)}</${p}>`)
    } else if (o.termType === 'NamedNode') {
      out.push(`${indent}<${p} rdf:resource="${escAttr(o.value)}"/>`)
    } else if (nested(o)) {
      const items = collection(o)
      if (items) {
        out.push(`${indent}<${p} rdf:parseType="Collection">`)
        for (const item of items) {
          // a named item is described where it is defined; here it's only referred to
          if (item.termType === 'NamedNode') out.push(`${indent}    <rdf:Description rdf:about="${escAttr(item.value)}"/>`)
          else writeNode(item, `${indent}    `, true)
        }
        out.push(`${indent}</${p}>`)
      } else {
        out.push(`${indent}<${p}>`)
        writeNode(o, `${indent}    `, true)
        out.push(`${indent}</${p}>`)
      }
    } else {
      out.push(`${indent}<${p} rdf:nodeID="${nodeId(o)}"/>`)
    }
  }

  for (const { term } of bySubject.values()) {
    if (nested(term)) continue
    writeNode(term, '    ', false)
    out.push('')
  }
  const decls = Object.entries(ns)
    .filter(([p]) => p !== '')
    .map(([p, iri]) => `    xmlns:${p}="${escAttr(iri)}"`)
  return ['<?xml version="1.0" encoding="UTF-8"?>', `<rdf:RDF\n${decls.join('\n')}>`, '', ...out, '</rdf:RDF>', ''].join('\n')
}
