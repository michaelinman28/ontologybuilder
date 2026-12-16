import { describe, expect, it } from 'vitest'
import { Parser, Store, type Quad } from 'n3'
import { EXPRESSIVITY_MODEL } from './fixtures/expressivity'
import { checkClassExpr, ExprError, parseClassExpr, Resolver } from '../src/lib/classExpr'
import { toTurtle } from '../src/lib/turtle'
import { importOwl } from '../src/lib/importOwl'
import { validate } from '../src/lib/validate'
import { toShacl } from '../src/lib/shacl'
import { toManchester, writeManchester } from '../src/lib/manchester'
import { toHtmlDocs } from '../src/lib/htmlDocs'
import { checkDataLocally } from '../src/lib/shaclLocal'
import { facetProblems, facetViolation } from '../src/lib/facets'
import type { AppNode, ClassNodeT, SavedModel } from '../src/types'

const { meta, nodes, edges } = EXPRESSIVITY_MODEL
const resolver = new Resolver(meta, nodes, edges)
const EX = 'https://example.org/expressivity#'
const OWL = 'http://www.w3.org/2002/07/owl#'
const RDFS = 'http://www.w3.org/2000/01/rdf-schema#'
const XSD = 'http://www.w3.org/2001/XMLSchema#'

const clone = (m: SavedModel): SavedModel => JSON.parse(JSON.stringify(m))
const cls = (m: SavedModel, label: string) => m.nodes.find((n): n is ClassNodeT => n.type === 'class' && n.data.label === label)!

function namedTriples(ttl: string): { all: number; named: string[] } {
  const qs = new Parser().parse(ttl)
  const term = (t: { termType: string; value: string; language?: string; datatype?: { value: string } }) =>
    t.termType === 'Literal' ? `"${t.value}"@${t.language ?? ''}^^${t.datatype?.value ?? ''}` : t.value
  const named = qs
    .filter((q) => q.subject.termType !== 'BlankNode' && q.object.termType !== 'BlankNode')
    .map((q) => `${term(q.subject)} ${term(q.predicate)} ${term(q.object as never)}`)
    .sort()
  return { all: qs.length, named }
}

describe('class expression parser', () => {
  it('reads nested expressions with the model’s names', () => {
    const x = parseClassExpr('Patient and (hasCondition some (Condition and (severity value Severe)))', resolver)
    expect(x).toEqual({
      k: 'and',
      items: [
        { k: 'class', id: 'c-patient' },
        { k: 'objSome', prop: { name: 'hasCondition', inverse: false }, filler: { k: 'and', items: [{ k: 'class', id: 'c-condition' }, { k: 'dataValue', prop: 'severity', value: { value: 'Severe' } }] } },
      ],
    })
  })

  it('reads every kind of expression', () => {
    const ok = [
      'not Patient',
      'Patient or Practitioner',
      'Patient and not (treatedBy some Practitioner)',
      'treatedBy only (Practitioner or Patient)',
      'treatedBy min 2 Practitioner',
      'treatedBy exactly 1',
      'hasCondition max 3 (Condition and not (severity value "Mild"))',
      '{Ann, Bob}',
      'treatedBy value Bob',
      'inverse treatedBy some Patient',
      'inverse (treatedBy) some Patient',
      'age some xsd:integer[>= 18, < 65]',
      'name some xsd:string[minLength 2, maxLength 40]',
      'staffCode some xsd:string[pattern "[A-Z]+"]',
      'age value 42',
      'name value "Ann"@en',
      'age only xsd:integer',
      'severity some Severity',
      'severity some {"Mild", "Severe"}',
      'owl:Thing and not owl:Nothing',
      "'Critical patient' or Elder",
      'Person that age some xsd:integer[> 100]',
    ]
    for (const text of ok) expect(checkClassExpr(text, resolver).error?.message, text).toBeUndefined()
  })

  it('says what is wrong, and where', () => {
    const bad: [string, RegExp, number][] = [
      ['Pateint and Person', /no class called “Pateint”/, 0],
      ['Patient and', /stops too early/, 11],
      ['Patient and (Person', /Missing “\)”/, 19],
      ['hasCondition sum Condition', /Expected some, only, value/, 13],
      ['hasConditon some Condition', /no property called “hasConditon”/, 0],
      ['treatedBy value Zed', /“Zed” isn’t an individual/, 16],
      ['age some xsd:integer[>= ]', /Expected a number/, 24],
      ['severity value Extreme', /isn’t one of the values \(Mild, Severe\)/, 15],
      ['Patient Person', /Unexpected “Person”/, 8],
      ['Severity', /enumeration/, 0],
      ['Ann', /is an individual; write \{Ann\}/, 0],
      ['inverse age some xsd:integer', /data property: it has no inverse/, 8],
      ['name some xsd:string[pattern 3]', /written in quotes/, 29],
      ['Patient)', /no matching “\(”/, 7],
    ]
    for (const [text, msg, pos] of bad) {
      const { error } = checkClassExpr(text, resolver)
      expect(error, text).toBeInstanceOf(ExprError)
      expect(error!.message, text).toMatch(msg)
      expect(error!.pos, text).toBe(pos)
    }
  })

  it('accepts outside vocabulary terms when the vocabulary is declared', () => {
    const m = { ...meta, vocabularies: [{ prefix: 'foaf', namespace: 'http://xmlns.com/foaf/0.1/' }] }
    const r = new Resolver(m, nodes, edges)
    expect(checkClassExpr('foaf:Person and (foaf:knows some Patient) and (foaf:age some xsd:integer)', r).error).toBeUndefined()
    expect(checkClassExpr('dc:Agent', r).error?.message).toMatch(/no class called “dc:Agent”/)
  })
})

describe('export', () => {
  const ttl = toTurtle(meta, nodes, edges)
  const store = new Store(new Parser().parse(ttl))
  const one = (s: Quad['subject'], p: string) => store.getObjects(s, p, null)[0]
  const list = (head: Quad['object'] | undefined) => {
    const out: Quad['object'][] = []
    while (head && head.value !== 'http://www.w3.org/1999/02/22-rdf-syntax-ns#nil') {
      out.push(one(head as Quad['subject'], 'http://www.w3.org/1999/02/22-rdf-syntax-ns#first'))
      head = one(head as Quad['subject'], 'http://www.w3.org/1999/02/22-rdf-syntax-ns#rest')
    }
    return out
  }

  it('writes facets as a datatype restriction on the class', () => {
    const restr = store.getObjects(`${EX}Person`, `${RDFS}subClassOf`, null).find((r) => one(r as never, `${OWL}onProperty`)?.value === `${EX}age` && one(r as never, `${OWL}allValuesFrom`))
    expect(restr).toBeTruthy()
    const dt = one(restr as never, `${OWL}allValuesFrom`)
    expect(one(dt as never, `${OWL}onDatatype`).value).toBe(`${XSD}integer`)
    const facets = list(one(dt as never, `${OWL}withRestrictions`)).map((f) => store.getQuads(f, null, null, null)[0]).map((q) => [q.predicate.value.replace(XSD, ''), q.object.value])
    expect(facets).toEqual([['minInclusive', '0'], ['maxInclusive', '150']])
    // the property's own range stays the plain type
    expect(store.getObjects(`${EX}age`, `${RDFS}range`, null).map((x) => x.value)).toEqual([`${XSD}integer`])
  })

  it('writes disjoint properties', () => {
    expect(store.has(new Parser().parse(`<${EX}treatedBy> <${OWL}propertyDisjointWith> <${EX}referredBy> .`)[0])).toBe(true)
    expect(store.has(new Parser().parse(`<${EX}nickname> <${OWL}propertyDisjointWith> <${EX}name> .`)[0])).toBe(true)
  })

  it('writes nested class expressions as OWL structures', () => {
    const eq = one(`${EX}CriticalPatient` as never, `${OWL}equivalentClass`)
    const parts = list(one(eq as never, `${OWL}intersectionOf`))
    expect(parts[0].value).toBe(`${EX}Patient`)
    expect(one(parts[1] as never, `${OWL}onProperty`).value).toBe(`${EX}hasCondition`)
    const inner = list(one(one(parts[1] as never, `${OWL}someValuesFrom`) as never, `${OWL}intersectionOf`))
    expect(inner[0].value).toBe(`${EX}Condition`)
    expect(one(inner[1] as never, `${OWL}hasValue`).value).toBe('Severe')
    // an inverse property
    const sup = store.getObjects(`${EX}Practitioner`, `${RDFS}subClassOf`, null).find((x) => x.termType === 'BlankNode')!
    expect(one(one(sup as never, `${OWL}onProperty`) as never, `${OWL}inverseOf`).value).toBe(`${EX}treatedBy`)
  })

  it('is valid, and Manchester syntax says all of it', () => {
    expect(validate(nodes, edges, meta)).toEqual([])
    const { text, leftover } = writeManchester(ttl)
    expect(leftover).toEqual([])
    expect(text).toContain('ex:age only xsd:integer[>= "0"^^xsd:integer , <= "150"^^xsd:integer]')
    expect(text).toContain('ex:staffCode only xsd:string[pattern "[A-Z]{3}[0-9]+"]')
    expect(text).toMatch(/ex:Patient\s+and \(ex:hasCondition some \(ex:Condition and \(ex:severity value "Severe"\)\)\)|ex:Patient and ex:hasCondition some \(ex:Condition and ex:severity value "Severe"\)/)
    expect(text).toContain('inverse ex:treatedBy some ex:Patient')
    expect(text).toMatch(/DisjointWith:\s*\n?\s*ex:referredBy/)
    expect(toManchester(ttl)).toBe(text)
  })

  it('round-trips through import: rows keep their limits, axioms come back as text, the same OWL', () => {
    const { model, report } = importOwl(ttl, 'turtle')
    expect(report.notes).toEqual([])
    expect(validate(model.nodes, model.edges, model.meta)).toEqual([])
    const again = toTurtle(model.meta, model.nodes, model.edges)
    const a = namedTriples(ttl)
    const b = namedTriples(again)
    expect(b.all).toBe(a.all)
    expect(b.named).toEqual(a.named)
    const person = cls(model, 'Person')
    expect(person.data.dataProperties.find((p) => p.name === 'age')!.facets).toEqual({ minInclusive: '0', maxInclusive: '150' })
    expect(person.data.dataProperties.find((p) => p.name === 'staffCode')!.facets).toEqual({ pattern: '[A-Z]{3}[0-9]+' })
    expect(person.data.dataProperties.find((p) => p.name === 'nickname')!.disjointWith).toEqual(['name'])
    expect(model.edges.find((e) => e.data?.label === 'treatedBy' && e.data.kind === 'objectProperty')!.data!.disjointWith).toEqual(['referredBy'])
    expect(cls(model, 'Critical patient').data.axioms!.map((a) => [a.kind, a.text])).toEqual([['equivalentTo', 'Patient and hasCondition some (Condition and severity value "Severe")']])
    expect(cls(model, 'Elder').data.axioms!.map((a) => a.text)).toEqual(['Person and age some xsd:integer[>= 65]'])
    expect(cls(model, 'Practitioner').data.axioms!.map((a) => a.text)).toEqual(['inverse treatedBy some Patient'])
  })

  it('shows them in the HTML documentation', () => {
    const html = toHtmlDocs(meta, nodes, edges)
    expect(html).toContain('[&gt;= 0, &lt;= 150]')
    expect(html).toContain('Patient and (hasCondition some (Condition and (severity value Severe)))')
    expect(html).toContain('Never links the same things as')
    expect(html).toContain('Never has the same value as')
  })
})

describe('checks', () => {
  it('reports facets that don’t fit the type', () => {
    expect(facetProblems({ pattern: '[0-9]+' }, 'integer')[0]).toMatch(/doesn’t apply to integer/)
    expect(facetProblems({ minInclusive: 'ten' }, 'integer')[0]).toMatch(/isn’t a integer value/)
    expect(facetProblems({ minInclusive: '10', maxInclusive: '5' }, 'integer')[0]).toMatch(/lower limit is above/)
    expect(facetProblems({ minLength: 5, maxLength: 2 }, 'string')[0]).toMatch(/minimum length/)
    expect(facetProblems({ pattern: '[' }, 'string')[0]).toMatch(/isn’t a valid regular expression/)
    expect(facetProblems({ minInclusive: '2020-01-01' }, 'date')).toEqual([])
    expect(facetProblems({ minLength: 1 }, 'enum:x')[0]).toMatch(/enumeration/)
    expect(facetViolation('200', { maxInclusive: '150' }, 'integer')).toBe('at most 150')
    expect(facetViolation('AB1', { pattern: '[A-Z]{3}[0-9]+' }, 'string')).toBe('matching /[A-Z]{3}[0-9]+/')
    expect(facetViolation('ABC1', { pattern: '[A-Z]{3}[0-9]+' }, 'string')).toBeUndefined()
  })

  it('reports bad disjoint properties and axioms', () => {
    const m = clone(EXPRESSIVITY_MODEL)
    const person = cls(m, 'Person')
    person.data.dataProperties[0].facets = { pattern: '(' }
    person.data.dataProperties[1].disjointWith = ['nickname', 'treatedBy']
    m.edges.find((e) => e.id === 'o-2')!.data!.disjointWith = ['nothingHere']
    cls(m, 'Elder').data.axioms![0].text = 'Person and age some xsd:intger'
    const messages = validate(m.nodes, m.edges, m.meta).map((i) => i.message)
    expect(messages).toContain('Person.name: the pattern /(/ isn’t a valid regular expression')
    expect(messages).toContain("Person: nickname can't be disjoint with itself")
    expect(messages.some((x) => /nickname is a data property, so it can only be disjoint with another data property, not treatedBy/.test(x))).toBe(true)
    expect(messages.some((x) => /names nothingHere, which isn't a property/.test(x))).toBe(true)
    expect(messages.some((x) => /^Elder: definition 1: “xsd:intger” isn’t a value type.*at character 21/.test(x))).toBe(true)
    // a broken axiom is left out of the export, the rest still exports
    const ttl = toTurtle(m.meta, m.nodes, m.edges)
    expect(ttl).not.toContain('xsd:intger')
    expect(() => new Parser().parse(ttl)).not.toThrow()
  })

  it('reports disjoint and counted non-simple properties', () => {
    const m = clone(EXPRESSIVITY_MODEL)
    m.edges.find((e) => e.id === 'o-2')!.data!.characteristics = ['transitive']
    cls(m, 'Patient').data.axioms = [{ id: 'x', kind: 'subClassOf', text: 'treatedBy max 2 Practitioner' }]
    const messages = validate(m.nodes, m.edges, m.meta).map((i) => i.message)
    expect(messages.some((x) => /treatedBy is transitive.*disjoint/.test(x))).toBe(true)
    expect(messages.some((x) => /counts values of treatedBy, which is transitive/.test(x))).toBe(true)
    expect(toTurtle(m.meta, m.nodes, m.edges)).not.toContain('maxQualifiedCardinality "2"')
  })
})

describe('SHACL', () => {
  it('writes facets and disjoint properties as constraints', () => {
    const shapes = toShacl(meta, nodes, edges)
    expect(shapes).toContain('sh:minInclusive "0"^^xsd:integer')
    expect(shapes).toContain('sh:maxInclusive "150"^^xsd:integer')
    expect(shapes).toContain('sh:minLength 1')
    expect(shapes).toContain('sh:maxLength 100')
    expect(shapes).toContain('sh:pattern "^(?:[A-Z]{3}[0-9]+)$"')
    expect(shapes).toContain('sh:disjoint ex:name')
    expect(shapes).toContain('sh:disjoint ex:referredBy')
    expect(() => new Parser().parse(shapes)).not.toThrow()
  })

  it('the live check flags values outside the limits', async () => {
    const m = clone(EXPRESSIVITY_MODEL)
    const ann = m.nodes.find((n) => n.id === 'in-ann') as AppNode & { type: 'individual' }
    ann.data.values.find((v) => v.property === 'age')!.value = '200'
    const bob = m.nodes.find((n) => n.id === 'in-bob') as AppNode & { type: 'individual' }
    bob.data.values.find((v) => v.property === 'staffCode')!.value = 'doc'
    bob.data.values.push({ id: 'pv-x', property: 'nickname', value: 'Bob Jones' })
    const ok = await checkDataLocally(meta, nodes, edges, 'ok')
    expect(ok.problems).toEqual([])
    const check = await checkDataLocally(m.meta, m.nodes, m.edges, 'bad')
    const text = check.problems.map((p) => `${p.focus} ${p.node ?? ''}: ${p.path ?? ''} ${p.message}`).join('\n')
    expect(text).toMatch(/Ann.*age/)
    expect(text).toMatch(/Bob.*staffCode/)
    expect(text).toMatch(/Bob.*nickname/)
  })
})

describe('saving and opening', () => {
  it('keeps limits, disjoint properties and class expressions', async () => {
    const { ontologyOnly } = await import('../src/lib/model')
    const o = ontologyOnly(meta, nodes, edges)
    expect(o.nodes).toEqual(nodes)
    expect(o.edges).toEqual(edges)
  })
})
