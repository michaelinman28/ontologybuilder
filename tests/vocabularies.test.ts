import { Parser } from 'n3'
import { describe, expect, it } from 'vitest'
import { importOwl } from '../src/lib/importOwl'
import { iriIndex } from '../src/lib/reasoner'
import { validateLocally } from '../src/lib/shaclLocal'
import { toShacl } from '../src/lib/shacl'
import { nameOfIri, termIri, termRef } from '../src/lib/terms'
import { toTurtle } from '../src/lib/turtle'
import { validate } from '../src/lib/validate'
import { CATALOG, fromCatalog } from '../src/lib/vocabularies'
import { vocabularyFromQuads } from '../src/lib/vocabularyFile'
import type { AppEdge, AppNode, EdgeData, OntologyMeta } from '../src/types'

const foaf = fromCatalog(CATALOG.find((c) => c.prefix === 'foaf')!)
const schema = fromCatalog(CATALOG.find((c) => c.prefix === 'schema')!)
const meta: OntologyMeta = { name: 'Care', baseIri: 'https://example.org/care', prefix: 'care', vocabularies: [foaf, schema] }

const cls = (id: string, label: string, dataProperties: AppNode['data'] extends infer _ ? unknown[] : never = []) =>
  ({ id, type: 'class', position: { x: 0, y: 0 }, data: { label, description: '', dataProperties } }) as unknown as AppNode
const edge = (id: string, source: string, target: string, data: Partial<EdgeData>): AppEdge =>
  ({ id, source, target, type: 'labeled', data: { kind: 'objectProperty', label: '', cardinality: '0..*', inverse: '', description: '', ...data } }) as AppEdge

const nodes: AppNode[] = [
  cls('person', 'foaf:Person'),
  cls('patient', 'Patient', [{ id: 'p1', name: 'schema:birthDate', range: 'date', required: true, multiple: false }]),
  { id: 'ana', type: 'individual', position: { x: 0, y: 0 }, data: { label: 'Ana', description: '', values: [] } } as unknown as AppNode,
]
const edges: AppEdge[] = [
  edge('e1', 'patient', 'person', { kind: 'subClassOf' }),
  edge('e2', 'patient', 'patient', { label: 'foaf:knows' }),
  edge('e3', 'patient', 'person', { label: 'hasFriend', superProperty: 'foaf:knows' }),
  edge('e4', 'ana', 'patient', { kind: 'instanceOf' }),
]

describe('names and IRIs', () => {
  it('reads prefix:local with a declared prefix as the vocabulary’s term', () => {
    expect(termIri(meta, 'foaf:Person', true)).toBe('http://xmlns.com/foaf/0.1/Person')
    expect(termRef(meta, 'schema:birthDate', false)).toBe('schema:birthDate')
    expect(termRef(meta, 'Blood type', true)).toBe('care:BloodType')
    // an undeclared prefix is part of an ordinary name
    expect(termIri(meta, 'dc:creator', false)).toBe('https://example.org/care#dcCreator')
    expect(nameOfIri(meta, 'http://xmlns.com/foaf/0.1/knows')).toBe('foaf:knows')
    expect(nameOfIri(meta, 'https://example.org/care#hasFriend')).toBe('hasFriend')
  })
})

describe('exporting outside terms', () => {
  const ttl = toTurtle(meta, nodes, edges)

  it('declares the prefixes and imports, and parses', () => {
    expect(ttl).toContain('@prefix foaf: <http://xmlns.com/foaf/0.1/> .')
    expect(ttl).toContain('@prefix schema: <https://schema.org/> .')
    expect(ttl).toContain('owl:imports <http://xmlns.com/foaf/0.1/>')
    expect(ttl).not.toContain('owl:imports <https://schema.org')
    expect(() => new Parser().parse(ttl)).not.toThrow()
  })

  it('uses outside terms without restating their definitions', () => {
    expect(ttl).toMatch(/^foaf:Person a owl:Class \.$/m)
    expect(ttl).toMatch(/^foaf:knows a owl:ObjectProperty \.$/m)
    expect(ttl).toMatch(/^schema:birthDate a owl:DatatypeProperty \.$/m)
    expect(ttl).not.toMatch(/foaf:knows[^.]*rdfs:domain/)
    // what the model says about them stays: the subclass, the restriction, the sub-property, the link
    expect(ttl).toMatch(/care:Patient a owl:Class[^.]*rdfs:subClassOf foaf:Person/)
    expect(ttl).toContain('owl:onProperty schema:birthDate ; owl:cardinality "1"^^xsd:nonNegativeInteger')
    expect(ttl).toContain('owl:onProperty foaf:knows ; owl:minQualifiedCardinality "0"^^xsd:nonNegativeInteger ; owl:onClass care:Patient')
    expect(ttl).toMatch(/care:hasFriend a owl:ObjectProperty[^.]*rdfs:subPropertyOf foaf:knows/)
  })

  it('uses them in SHACL shapes and the data check', async () => {
    const shapes = toShacl(meta, nodes, edges)
    expect(shapes).toContain('sh:path schema:birthDate')
    const report = await validateLocally(meta, nodes, edges)
    expect(report.problems.map((p) => p.path)).toContain('https://schema.org/birthDate')
  })

  it('maps the reasoner’s IRIs back onto the canvas', () => {
    const idx = iriIndex(meta, nodes)
    expect(idx.node('http://xmlns.com/foaf/0.1/Person')).toBe('person')
    expect(idx.property('http://xmlns.com/foaf/0.1/knows')).toBe('foaf:knows')
    expect(idx.propertyIri('foaf:knows')).toBe('http://xmlns.com/foaf/0.1/knows')
  })

  it('comes back the same when imported', () => {
    const { model, report } = importOwl(ttl)
    expect(model.meta.vocabularies?.map((v) => [v.prefix, v.namespace, !!v.imported])).toEqual([
      ['foaf', 'http://xmlns.com/foaf/0.1/', true],
      ['schema', 'https://schema.org/', false],
    ])
    expect(model.nodes.map((n) => n.data.label).sort()).toEqual(['Ana', 'Patient', 'foaf:Person'])
    expect(report.notes.join(' ')).toContain('foaf:, schema:')
    expect(toTurtle(model.meta, model.nodes, model.edges)).toBe(ttl)
  })
})

describe('checks', () => {
  it('warns about an undeclared prefix and about describing an outside property', () => {
    const issues = validate(
      [cls('a', 'dc:Agent'), cls('b', 'B')],
      [edge('x', 'a', 'b', { label: 'foaf:knows', characteristics: ['symmetric'] })],
      meta,
    ).map((i) => i.message)
    expect(issues.some((m) => m.includes('“dc:” isn\'t a declared vocabulary'))).toBe(true)
    expect(issues.some((m) => m.includes('foaf:knows belongs to an outside vocabulary'))).toBe(true)
  })
})

describe('importing a file with other vocabularies', () => {
  it('keeps their terms and names their vocabularies', () => {
    const { model } = importOwl(`
      @prefix ex: <https://example.org/shop#> .
      @prefix gr: <http://purl.org/goodrelations/v1#> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
      <https://example.org/shop> a owl:Ontology ; owl:imports <http://www.w3.org/ns/prov-o> .
      ex:Shop a owl:Class ; rdfs:subClassOf gr:BusinessEntity .
      ex:Order a owl:Class .
      ex:sells a owl:ObjectProperty ; rdfs:domain ex:Shop ; rdfs:range ex:Order .
      gr:BusinessEntity rdfs:label "Business entity" .`)
    expect(model.meta.vocabularies).toEqual([
      { prefix: 'gr', namespace: 'http://purl.org/goodrelations/v1#' },
      { prefix: 'prov', namespace: 'http://www.w3.org/ns/prov#', title: 'PROV-O', ontology: 'http://www.w3.org/ns/prov-o', imported: true },
    ])
    const labels = model.nodes.map((n) => n.data.label).sort()
    expect(labels).toEqual(['Order', 'Shop', 'gr:BusinessEntity'])
  })
})

describe('reading a vocabulary file', () => {
  it('finds its namespace, title, preferred prefix and terms', () => {
    const quads = new Parser().parse(`
      @prefix v: <https://example.org/vocab#> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
      @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
      <https://example.org/vocab> a owl:Ontology ; rdfs:label "Example vocabulary" ;
        <http://purl.org/vocab/vann/preferredNamespacePrefix> "exv" .
      v:Animal a rdfs:Class ; rdfs:label "Animal"@en ; rdfs:comment "A living thing that moves." .
      v:eats a rdf:Property ; rdfs:range v:Animal .
      v:weight a rdf:Property ; rdfs:range xsd:decimal .
      v:legs a owl:DatatypeProperty ; rdfs:range xsd:integer .`)
    const v = vocabularyFromQuads(quads, ['exv'])
    expect(v).toMatchObject({ prefix: 'exv2', namespace: 'https://example.org/vocab#', title: 'Example vocabulary', ontology: 'https://example.org/vocab', imported: true })
    expect(v.terms).toEqual([
      { local: 'Animal', kind: 'class', comment: 'A living thing that moves.' },
      { local: 'eats', kind: 'objectProperty' },
      { local: 'legs', kind: 'dataProperty', range: 'integer' },
      { local: 'weight', kind: 'dataProperty', range: 'decimal' },
    ])
  })
})
