import { Parser } from 'n3'

/** Minimal RDF model shared by the Turtle and RDF/XML readers. */
export type Term =
  | { kind: 'iri'; value: string }
  | { kind: 'bnode'; value: string }
  | { kind: 'literal'; value: string; lang?: string; datatype?: string }
export type Triple = { s: Term; p: string; o: Term }
export type Graph = { triples: Triple[]; prefixes: Record<string, string> }

export const NS = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  skos: 'http://www.w3.org/2004/02/skos/core#',
  dcterms: 'http://purl.org/dc/terms/',
  dc: 'http://purl.org/dc/elements/1.1/',
}

export type RdfFormat = 'turtle' | 'rdfxml'

/** Guess the format from the text itself (RDF/XML starts with an XML declaration or element). */
export function detectFormat(text: string): RdfFormat {
  return /^\s*(<\?xml|<!DOCTYPE|<rdf:RDF|<RDF)/i.test(text) ? 'rdfxml' : 'turtle'
}

export function parseRdf(text: string, format: RdfFormat = detectFormat(text)): Graph {
  return format === 'rdfxml' ? parseRdfXml(text) : parseTurtle(text)
}

/** Turtle / N-Triples via n3 (throws with line information on syntax errors). */
function parseTurtle(text: string): Graph {
  const prefixes: Record<string, string> = {}
  const quads = new Parser().parse(text, null, (prefix, iri) => {
    prefixes[prefix] = typeof iri === 'string' ? iri : iri.value
  })
  const term = (t: { termType: string; value: string; language?: string; datatype?: { value: string } }): Term => {
    if (t.termType === 'BlankNode') return { kind: 'bnode', value: t.value }
    if (t.termType === 'Literal') {
      const dt = t.datatype?.value
      return {
        kind: 'literal',
        value: t.value,
        ...(t.language ? { lang: t.language } : {}),
        ...(dt && dt !== `${NS.xsd}string` && dt !== `${NS.rdf}langString` ? { datatype: dt } : {}),
      }
    }
    return { kind: 'iri', value: t.value }
  }
  return {
    prefixes,
    triples: quads.map((q) => ({ s: term(q.subject), p: q.predicate.value, o: term(q.object as Parameters<typeof term>[0]) })),
  }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace'

/**
 * RDF/XML as written by Protégé and most OWL tools: typed node elements, rdf:about/ID/nodeID,
 * rdf:resource, nested blank nodes, rdf:parseType="Resource" | "Collection" | "Literal",
 * xml:lang, rdf:datatype, xml:base and DTD entities (expanded by the XML parser).
 */
function parseRdfXml(text: string): Graph {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const err = doc.getElementsByTagName('parsererror')[0]
  if (err) throw new Error(`Not valid XML: ${err.textContent?.split('\n').find((l) => l.trim()) ?? 'parse error'}`)
  const root = doc.documentElement
  const triples: Triple[] = []
  const prefixes: Record<string, string> = {}
  for (const a of Array.from(root.attributes)) {
    if (a.name.startsWith('xmlns:')) prefixes[a.name.slice(6)] = a.value
    else if (a.name === 'xmlns') prefixes[''] = a.value
  }
  let bnodeCount = 0
  const bnode = (): Term => ({ kind: 'bnode', value: `x${++bnodeCount}` })

  const baseOf = (el: Element): string => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      const b = e.getAttributeNS(XML_NS, 'base')
      if (b) return b
    }
    return ''
  }
  const langOf = (el: Element): string | undefined => {
    for (let e: Element | null = el; e; e = e.parentElement) {
      if (e.hasAttributeNS(XML_NS, 'lang')) return e.getAttributeNS(XML_NS, 'lang') || undefined
    }
    return undefined
  }
  const resolve = (ref: string, el: Element): string => {
    const base = baseOf(el)
    if (!base || /^[a-z][a-z0-9+.-]*:/i.test(ref)) return ref
    if (ref === '') return base
    if (ref.startsWith('#')) return base.replace(/#.*$/, '') + ref
    try {
      return new URL(ref, base).href
    } catch {
      return ref
    }
  }
  const iriOf = (el: Element) => (el.namespaceURI ?? '') + el.localName
  const isRdf = (el: Element | Attr, local: string) => el.namespaceURI === NS.rdf && el.localName === local
  const rdfAttr = (el: Element, local: string) => (el.hasAttributeNS(NS.rdf, local) ? el.getAttributeNS(NS.rdf, local) : null)
  const childElements = (el: Element) => Array.from(el.children)

  /** property attributes on a node element: plain-literal statements */
  const propertyAttributes = (el: Element, s: Term) => {
    for (const a of Array.from(el.attributes)) {
      if (!a.namespaceURI || a.namespaceURI === NS.rdf || a.namespaceURI === XML_NS || a.name.startsWith('xmlns')) continue
      if (isRdf(a, 'type')) continue
      triples.push({ s, p: a.namespaceURI + a.localName, o: { kind: 'literal', value: a.value, ...(langOf(el) ? { lang: langOf(el) } : {}) } })
    }
    const type = rdfAttr(el, 'type')
    if (type) triples.push({ s, p: `${NS.rdf}type`, o: { kind: 'iri', value: resolve(type, el) } })
  }

  const nodeElement = (el: Element): Term => {
    const about = rdfAttr(el, 'about')
    const id = rdfAttr(el, 'ID')
    const nodeId = rdfAttr(el, 'nodeID')
    const s: Term =
      about !== null
        ? { kind: 'iri', value: resolve(about, el) }
        : id !== null
          ? { kind: 'iri', value: resolve(`#${id}`, el) }
          : nodeId !== null
            ? { kind: 'bnode', value: `n${nodeId}` }
            : bnode()
    if (!isRdf(el, 'Description')) triples.push({ s, p: `${NS.rdf}type`, o: { kind: 'iri', value: iriOf(el) } })
    propertyAttributes(el, s)
    for (const pe of childElements(el)) propertyElement(pe, s)
    return s
  }

  const list = (items: Term[]): Term => {
    if (items.length === 0) return { kind: 'iri', value: `${NS.rdf}nil` }
    const head = bnode()
    let cur = head
    items.forEach((item, i) => {
      triples.push({ s: cur, p: `${NS.rdf}first`, o: item })
      const next: Term = i === items.length - 1 ? { kind: 'iri', value: `${NS.rdf}nil` } : bnode()
      triples.push({ s: cur, p: `${NS.rdf}rest`, o: next })
      cur = next
    })
    return head
  }

  const propertyElement = (pe: Element, s: Term) => {
    const p = iriOf(pe)
    const parseType = rdfAttr(pe, 'parseType')
    const resource = rdfAttr(pe, 'resource')
    const nodeId = rdfAttr(pe, 'nodeID')
    let o: Term
    if (resource !== null) o = { kind: 'iri', value: resolve(resource, pe) }
    else if (nodeId !== null) o = { kind: 'bnode', value: `n${nodeId}` }
    else if (parseType === 'Collection') o = list(childElements(pe).map(nodeElement))
    else if (parseType === 'Resource') {
      o = bnode()
      for (const c of childElements(pe)) propertyElement(c, o)
    } else if (parseType === 'Literal') o = { kind: 'literal', value: pe.innerHTML, datatype: `${NS.rdf}XMLLiteral` }
    else if (childElements(pe).length > 0) o = nodeElement(childElements(pe)[0])
    else {
      const dt = rdfAttr(pe, 'datatype')
      const lang = langOf(pe)
      o = {
        kind: 'literal',
        value: pe.textContent ?? '',
        ...(dt ? { datatype: resolve(dt, pe) } : lang ? { lang } : {}),
      }
    }
    triples.push({ s, p, o })
    // property attributes on an empty property element describe the object
    if ((resource !== null || nodeId !== null) && o.kind !== 'literal') {
      for (const a of Array.from(pe.attributes)) {
        if (!a.namespaceURI || a.namespaceURI === NS.rdf || a.namespaceURI === XML_NS || a.name.startsWith('xmlns')) continue
        triples.push({ s: o, p: a.namespaceURI + a.localName, o: { kind: 'literal', value: a.value } })
      }
    }
  }

  const tops = isRdf(root, 'RDF') ? childElements(root) : [root]
  for (const el of tops) nodeElement(el)
  return { triples, prefixes }
}
