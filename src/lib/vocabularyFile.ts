import type { Quad } from 'n3'
import { XSD_TYPES, type Vocabulary, type VocabularyTerm, type XsdType } from '../types'
import { detectDataFormat, readRdf } from './dataFile'
import { NS } from './rdf'
import { catalogEntry, freePrefix } from './vocabularies'

const RDF_TYPE = `${NS.rdf}type`
const KIND: Record<string, VocabularyTerm['kind'] | 'property'> = {
  [`${NS.owl}Class`]: 'class',
  [`${NS.rdfs}Class`]: 'class',
  [`${NS.owl}ObjectProperty`]: 'objectProperty',
  [`${NS.owl}DatatypeProperty`]: 'dataProperty',
  [`${NS.rdf}Property`]: 'property',
}
const BUILTIN = [NS.rdf, NS.rdfs, NS.owl, NS.xsd]
const localOf = (iri: string) => iri.replace(/^.*[#/]/, '')
const nsOf = (iri: string) => iri.slice(0, iri.length - localOf(iri).length)
const MAX_TERMS = 5000

/**
 * Read a vocabulary from an RDF file (Turtle, N-Triples, RDF/XML or JSON-LD): its namespace (the one most of its
 * terms use), ontology IRI and title, and its classes and properties with their labels.
 */
export async function vocabularyFromFile(fileName: string, text: string, takenPrefixes: string[]): Promise<Vocabulary> {
  const format = detectDataFormat(fileName, text)
  if (format === 'csv') throw new Error('That looks like a CSV file; a vocabulary is RDF (Turtle, RDF/XML, JSON-LD or N-Triples).')
  return vocabularyFromQuads(await readRdf(text, format), takenPrefixes)
}

export function vocabularyFromQuads(quads: Quad[], takenPrefixes: string[]): Vocabulary {
  const about = new Map<string, Quad[]>()
  for (const q of quads) if (q.subject.termType === 'NamedNode') about.set(q.subject.value, [...(about.get(q.subject.value) ?? []), q])
  const literal = (s: string, p: string) => {
    const ls = (about.get(s) ?? []).filter((q) => q.predicate.value === p && q.object.termType === 'Literal')
    const pick = ls.find((q) => !('language' in q.object) || !q.object.language) ?? ls.find((q) => 'language' in q.object && q.object.language.startsWith('en')) ?? ls[0]
    return pick?.object.value.trim()
  }

  // what each subject is
  const kinds = new Map<string, VocabularyTerm['kind'] | 'property'>()
  let ontology: string | undefined
  for (const q of quads) {
    if (q.predicate.value !== RDF_TYPE || q.subject.termType !== 'NamedNode') continue
    const iri = q.subject.value
    if (q.object.value === `${NS.owl}Ontology`) ontology ??= iri
    const k = KIND[q.object.value]
    if (k && !BUILTIN.some((b) => iri.startsWith(b)) && (!kinds.has(iri) || kinds.get(iri) === 'property')) kinds.set(iri, k)
  }
  if (!kinds.size) throw new Error('No classes or properties found in it.')

  // the namespace most of the terms are in
  const count = new Map<string, number>()
  for (const iri of kinds.keys()) count.set(nsOf(iri), (count.get(nsOf(iri)) ?? 0) + 1)
  const namespace = [...count].sort((a, b) => b[1] - a[1])[0][0]

  const terms: VocabularyTerm[] = []
  for (const [iri, k] of kinds) {
    if (nsOf(iri) !== namespace || !localOf(iri)) continue
    // an rdf:Property is a data property when its values are literals
    const ranges = (about.get(iri) ?? []).filter((q) => q.predicate.value === `${NS.rdfs}range`).map((q) => q.object.value)
    const xsd = ranges.find((r) => r.startsWith(NS.xsd))
    const kind = k === 'property' ? (ranges.some((r) => r === `${NS.rdfs}Literal` || r.startsWith(NS.xsd)) ? 'dataProperty' : 'objectProperty') : k
    const label = literal(iri, `${NS.rdfs}label`)
    const comment = literal(iri, `${NS.rdfs}comment`) ?? literal(iri, `${NS.skos}definition`)
    const range = xsd && (XSD_TYPES as readonly string[]).includes(localOf(xsd)) ? (localOf(xsd) as XsdType) : undefined
    terms.push({
      local: localOf(iri),
      kind,
      ...(label && label !== localOf(iri) ? { label } : {}),
      ...(comment ? { comment: comment.length > 240 ? `${comment.slice(0, 237)}…` : comment } : {}),
      ...(kind === 'dataProperty' && range ? { range } : {}),
    })
  }
  terms.sort((a, b) => a.local.localeCompare(b.local))

  const known = catalogEntry(namespace)
  const title = (ontology && (literal(ontology, `${NS.dcterms}title`) ?? literal(ontology, `${NS.dc}title`) ?? literal(ontology, `${NS.rdfs}label`))) || known?.title
  const preferred = ontology && literal(ontology, 'http://purl.org/vocab/vann/preferredNamespacePrefix')
  const wanted = known?.prefix ?? preferred ?? (title ?? localOf(namespace.replace(/[#/]+$/, ''))).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8)
  return {
    prefix: freePrefix(wanted || 'ns', takenPrefixes),
    namespace,
    ...(title ? { title } : {}),
    ...(ontology ? { ontology, imported: true } : {}),
    terms: terms.slice(0, MAX_TERMS),
  }
}
