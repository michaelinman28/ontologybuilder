import { readFileSync } from 'node:fs'
import { Parser, Writer } from 'n3'
import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { lit } from '../src/lib/literals'
import { toJsonLd, toNTriples, toRdfXml } from '../src/lib/formats'
import { readRdf } from '../src/lib/dataFile'
import { writeManchester } from '../src/lib/manchester'

// The OWL API reads every format and compares it with the Turtle in the reasoner's tests (FormatsTest);
// here the RDF formats are compared as graphs, without Java.

const sources: [string, string][] = [
  ...SAMPLES.map((s): [string, string] => [s.id, toTurtle(s.model.meta, s.model.nodes, s.model.edges)]),
  ['features', readFileSync('tests/fixtures/features.ttl', 'utf8')],
]

/** a graph in canonical N-Quads (blank nodes relabelled), so two graphs compare as strings */
async function canonical(quads: ReturnType<Parser['parse']>): Promise<string> {
  const { default: jsonld } = await import('jsonld')
  const nquads = new Writer({ format: 'N-Quads' }).quadsToString(quads)
  return jsonld.canonize(nquads, { algorithm: 'URDNA2015', inputFormat: 'application/n-quads', format: 'application/n-quads' } as never) as unknown as string
}

describe('export formats', () => {
  it.each(sources)('%s: N-Triples and JSON-LD hold the same graph as the Turtle', async (_id, ttl) => {
    const expected = await canonical(new Parser().parse(ttl))
    expect(await canonical(new Parser({ format: 'N-Triples' }).parse(toNTriples(ttl)))).toBe(expected)
    expect(await canonical(await readRdf(await toJsonLd(ttl), 'jsonld'))).toBe(expected)
  })

  it.each(sources)('%s: Manchester syntax says everything', (_id, ttl) => {
    const { text, leftover } = writeManchester(ttl)
    expect(leftover).toEqual([])
    expect(text).not.toMatch(/unsupported|Not expressible/)
  })

  it('writes Manchester frames, expressions and annotated axioms', () => {
    const { text } = writeManchester(readFileSync('tests/fixtures/features.ttl', 'utf8'))
    for (const s of [
      'Ontology: <https://example.org/features> <https://example.org/features/1.0>',
      'Import: <https://example.org/other>',
      'Datatype: ex:Score',
      'xsd:integer[>= "0"^^xsd:integer , < "100"^^xsd:integer]',
      'ex:knows Self',
      'inverse ex:parentOf max 2 ex:Person',
      'ex:Person and ex:parentOf some (ex:Person or not ex:Robot)',
      'ex:likes only {ex:ann , ex:bob}',
      'ex:name value "R2"',
      'Annotations: rdfs:comment "Why fans are fans", skos:definition "an annotated axiom"\n            ex:likes some ex:Robot',
      'SubPropertyChain:\n        ex:parentOf o ex:ancestorOf',
      'not ex:likes ex:r2',
      'not ex:name "Robert"',
      'DifferentIndividuals: ex:ann, ex:bob, ex:r2',
      'DisjointProperties: ex:likes, ex:hates, ex:knows',
      'HasKey:\n        ex:code, ex:knows',
      'Range:\n        <http://www.w3.org/2001/XMLSchema#string>',
      'ex:name "Ann \\"the first\\""',
    ]) expect(text).toContain(s)
  })

  it('states a disjoint union in two parts, which the OWL API reads', () => {
    const clinical = sources.find(([id]) => id === 'clinical')![1]
    const { text } = writeManchester(clinical)
    expect(text).not.toContain('DisjointUnionOf')
    expect(text).toContain('care:Building or care:Ward or care:Room')
    expect(text).toContain('DisjointClasses: care:Building, care:Ward, care:Room')
  })

  it('writes RDF/XML with named elements, nested restrictions and collections', () => {
    const xml = toRdfXml(sources.find(([id]) => id === 'features')![1])
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<rdf:RDF\n/)
    expect(xml).toContain('<owl:Class rdf:about="https://example.org/features#Person">')
    expect(xml).toContain('<rdfs:subClassOf>\n            <owl:Restriction>')
    expect(xml).toContain('<owl:hasKey rdf:parseType="Collection">')
    expect(xml).toContain('<rdfs:label xml:lang="fr">Personne</rdfs:label>')
    expect(xml).toContain('<ex:score rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">42</ex:score>')
    // a list of literals can't be a Collection: it is spelled out
    expect(xml).toContain('<rdf:first rdf:datatype="http://www.w3.org/2001/XMLSchema#integer">1</rdf:first>')
    expect(xml).not.toContain('rdf:nodeID')
    expect(toRdfXml('<https://e.org/a> <https://e.org/v#b> "x\\r\\ny & <z>" .')).toContain('x&#13;\ny &amp; &lt;z&gt;')
  })

  it('writes text with line breaks long-quoted, which every Turtle reader keeps', () => {
    expect(lit('one line "q"')).toBe('"one line \\"q\\""')
    const t = lit('a "b"\nc \\ d')
    expect(t).toBe('"""a \\"b\\"\nc \\\\ d"""')
    const [q] = new Parser().parse(`<urn:a> <urn:b> ${t} .`)
    expect(q.object.value).toBe('a "b"\nc \\ d')
  })
})
