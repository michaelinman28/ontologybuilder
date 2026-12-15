import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { importOwl } from '../src/lib/importOwl'
import { validate } from '../src/lib/validate'
import type { AppEdge, AppNode, ClassNodeT, IndividualNodeT, SavedModel } from '../src/types'

const clinical = () => structuredClone(SAMPLES.find((s) => s.id === 'clinical')!.model) as SavedModel
const cls = (m: SavedModel, label: string) => m.nodes.find((n) => n.type === 'class' && n.data.label === label) as ClassNodeT
const ind = (m: SavedModel, label: string) => m.nodes.find((n) => n.type === 'individual' && n.data.label === label) as IndividualNodeT
const links = (m: { edges: AppEdge[] }, label: string) => m.edges.filter((e) => e.data?.kind === 'objectProperty' && e.data.label === label)
const ttl = (m: SavedModel) => toTurtle(m.meta, m.nodes, m.edges)
const roundTrip = (m: SavedModel) => importOwl(ttl(m), 'turtle')
const messages = (m: { nodes: AppNode[]; edges: AppEdge[]; meta: SavedModel['meta'] }) => validate(m.nodes, m.edges, m.meta).map((i) => `${i.level}: ${i.message}`)

describe('property chains', () => {
  it('export, import and make the property non-simple', () => {
    const m = clinical()
    expect(ttl(m)).toMatch(/owl:propertyChainAxiom \( \w+:hasEncounter \w+:providedBy \)/)
    const { model } = roundTrip(m)
    expect(links(model, 'receivedCareFrom')[0].data!.chains).toEqual([['hasEncounter', 'providedBy']])
    // a counted restriction on it is not allowed
    cls(m, 'Patient').data.restrictions = [{ id: 'x', property: 'receivedCareFrom', propertyKind: 'object', quantifier: 'max', count: 3, filler: '' }]
    expect(messages(m).join('\n')).toMatch(/counting the values of .*chain/)
  })
  it('catch unknown steps, too-short chains and the property in the middle of its own chain', () => {
    const m = clinical()
    for (const e of links(m, 'receivedCareFrom')) e.data!.chains = [['nope', 'receivedCareFrom', 'providedBy'], ['hasEncounter']]
    const all = messages(m).join('\n')
    expect(all).toMatch(/uses "nope"/)
    expect(all).toMatch(/at least two/)
    expect(all).toMatch(/first or last in its own chain/)
  })
})

describe('equivalent properties', () => {
  it('round-trip for object and data properties', () => {
    const m = clinical()
    for (const e of links(m, 'hasCareProvider')) e.data!.equivalentProperty = 'hasPrimaryPhysician'
    cls(m, 'Person').data.dataProperties.find((p) => p.name === 'familyName')!.equivalentProperty = 'givenName'
    const out = ttl(m)
    expect(out).toMatch(/owl:equivalentProperty \w+:hasPrimaryPhysician/)
    expect(out).toMatch(/owl:equivalentProperty \w+:givenName/)
    const { model, report } = roundTrip(m)
    expect(report.notes).toEqual([])
    expect(links(model, 'hasCareProvider')[0].data!.equivalentProperty).toBe('hasPrimaryPhysician')
    expect(cls(model as SavedModel, 'Person').data.dataProperties.find((p) => p.name === 'familyName')!.equivalentProperty).toBe('givenName')
  })
  it('flag a property equivalent to itself', () => {
    const m = clinical()
    for (const e of links(m, 'hasCareProvider')) e.data!.equivalentProperty = 'hasCareProvider'
    expect(messages(m).join('\n')).toMatch(/equivalent to itself/)
  })
})

describe('declared domain and range', () => {
  it('write the declared class and keep the links on re-import', () => {
    const m = clinical()
    expect(ttl(m)).toMatch(/:hasCareProvider a owl:ObjectProperty[^.]*rdfs:domain \w+:Person/)
    const { model } = roundTrip(m)
    const ls = links(model, 'hasCareProvider')
    expect(ls).toHaveLength(1)
    const label = (id: string) => model.nodes.find((n) => n.id === id)!.data.label
    expect([label(ls[0].source), label(ls[0].target), label(ls[0].data!.declaredDomain!)]).toEqual(['Patient', 'Practitioner', 'Person'])
  })
  it('warn when a link starts outside the declared domain', () => {
    const m = clinical()
    for (const e of links(m, 'hasCareProvider')) e.data!.declaredDomain = cls(m, 'Hospital').id
    expect(messages(m).join('\n')).toMatch(/Patient isn't a subclass of the declared domain Hospital/)
  })
})

describe('class expressions as restriction fillers', () => {
  it('export not / or / and / nested and read them back', () => {
    const m = clinical()
    const [ward, room, bld] = [cls(m, 'Ward').id, cls(m, 'Building').id, cls(m, 'Hospital').id]
    cls(m, 'Hospital').data.restrictions = [
      ...(cls(m, 'Hospital').data.restrictions ?? []),
      { id: 'e1', property: 'hasDepartment', propertyKind: 'object', quantifier: 'only', filler: '', fillerExpr: { op: 'or', classes: [ward, room] } },
      { id: 'e2', property: 'hasDepartment', propertyKind: 'object', quantifier: 'some', filler: '', fillerExpr: { op: 'and', classes: [ward, bld] } },
    ]
    const out = ttl(m)
    expect(out).toMatch(/owl:complementOf \w+:Ward/)
    expect(out).toMatch(/owl:unionOf \( \w+:Ward \w+:/)
    expect(out).toMatch(/owl:onProperty \w+:departmentOf ; owl:someValuesFrom \w+:Hospital/)
    const { model, report } = roundTrip(m)
    expect(report.notes).toEqual([])
    const exprs = (label: string) => (cls(model as SavedModel, label).data.restrictions ?? []).map((r) => r.fillerExpr?.op).filter(Boolean)
    expect(exprs('Clinic')).toEqual(['not'])
    expect(exprs('Surgeon')).toEqual(['nested'])
    expect(exprs('Hospital').sort()).toEqual(['and', 'or'])
  })
  it('flag a deleted class and a one-class "or"', () => {
    const m = clinical()
    cls(m, 'Hospital').data.restrictions = [
      { id: 'e1', property: 'hasDepartment', propertyKind: 'object', quantifier: 'only', filler: '', fillerExpr: { op: 'or', classes: ['gone'] } },
    ]
    const all = messages(m).join('\n')
    expect(all).toMatch(/a class in its expression was deleted/)
    expect(all).toMatch(/"or" needs at least two classes/)
  })
})

describe('individuals', () => {
  it('round-trip a membership given as a restriction and a negative fact', () => {
    const m = clinical()
    const out = ttl(m)
    expect(out).toMatch(/rdf:type \[ a owl:Restriction ; owl:onProperty \w+:hasAllergy ; owl:someValuesFrom \w+:AllergyIntolerance \]/)
    expect(out).toMatch(/owl:NegativePropertyAssertion ;\s+owl:sourceIndividual \w+:MariaOkafor ;\s+owl:assertionProperty \w+:familyName ;\s+owl:targetValue "Okafor-Smith"/)
    const { model } = roundTrip(m)
    const maria = ind(model as SavedModel, 'MariaOkafor')
    expect(maria.data.typeRestrictions?.map((r) => `${r.property} ${r.quantifier}`)).toEqual(['hasAllergy some'])
    expect(maria.data.negatives?.map((f) => `${f.kind} ${f.property} ${f.value}`)).toEqual(['data familyName Okafor-Smith'])
  })
  it('round-trip differentFrom (without AllDifferent) and an object negative fact', () => {
    const m = clinical()
    m.meta.distinctIndividuals = false
    const [w, a] = [ind(m, 'Warfarin'), ind(m, 'Aspirin')]
    w.data.differentFrom = [a.id]
    a.data.differentFrom = [w.id]
    ind(m, 'MariaOkafor').data.negatives = [{ id: 'n', property: 'hasPrimaryPhysician', kind: 'object', target: ind(m, 'StMarysHospital').id }]
    expect(ttl(m)).toMatch(/owl:differentFrom \w+:(Aspirin|Warfarin)/)
    const { model, report } = roundTrip(m)
    expect(report.notes).toEqual([])
    expect(ind(model as SavedModel, 'Warfarin').data.differentFrom).toHaveLength(1)
    expect(ind(model as SavedModel, 'Aspirin').data.differentFrom).toHaveLength(1)
    expect(ind(model as SavedModel, 'MariaOkafor').data.negatives?.[0].kind).toBe('object')
  })
  it('flag contradictions: same and different, a fact also stated as false', () => {
    const m = clinical()
    m.meta.distinctIndividuals = false
    const [w, a, maria, okoye] = [ind(m, 'Warfarin'), ind(m, 'Aspirin'), ind(m, 'MariaOkafor'), ind(m, 'DrAmaraOkoye')]
    w.data.sameAs = [a.id]
    a.data.sameAs = [w.id]
    w.data.differentFrom = [a.id]
    a.data.differentFrom = [w.id]
    maria.data.negatives = [
      { id: 'n1', property: 'hasPrimaryPhysician', kind: 'object', target: okoye.id },
      { id: 'n2', property: 'givenName', kind: 'data', value: 'Maria' },
    ]
    const all = messages(m).join('\n')
    expect(all).toMatch(/both the same as and different from/)
    expect(all).toMatch(/MariaOkafor hasPrimaryPhysician DrAmaraOkoye is stated both as a fact and as false/)
    expect(all).toMatch(/givenName = Maria is stated both as a value and as false/)
  })
  it('flag sameAs when every individual is declared different', () => {
    const m = clinical()
    const [w, a] = [ind(m, 'Warfarin'), ind(m, 'Aspirin')]
    w.data.sameAs = [a.id]
    a.data.sameAs = [w.id]
    expect(messages(m).join('\n')).toMatch(/every individual is declared different/)
  })
})

describe('import without notes for the earlier features', () => {
  it('keeps restrictions, sub-properties, closed classes and facts of the Clinical sample', () => {
    const m = clinical()
    const { model, report } = roundTrip(m)
    expect(report.notes).toEqual([])
    const count = (x: { nodes: AppNode[] }, f: (n: AppNode) => number) => x.nodes.reduce((s, n) => s + f(n), 0)
    const restrictions = (n: AppNode) => (n.type === 'class' ? (n.data.restrictions?.length ?? 0) : 0)
    expect(count(model, restrictions)).toBe(count(m, restrictions))
    expect(model.nodes.filter((n) => n.type === 'individual')).toHaveLength(m.nodes.filter((n) => n.type === 'individual').length)
    expect(model.edges.filter((e) => e.data?.kind === 'assertion')).toHaveLength(m.edges.filter((e) => e.data?.kind === 'assertion').length)
  })
})

describe('mistake checks for earlier features', () => {
  it('sub-property loop, bad enum value, an individual in two disjoint classes', () => {
    const m = clinical()
    for (const e of links(m, 'hasCareProvider')) e.data!.superProperty = 'hasPrimaryPhysician'
    const maria = ind(m, 'MariaOkafor')
    maria.data.values = maria.data.values.map((v) => (v.property === 'bloodType' ? { ...v, value: 'Z+' } : v))
    m.edges.push({ id: 'x-io', source: maria.id, target: cls(m, 'Hospital').id, type: 'labeled', data: { kind: 'instanceOf', label: '', cardinality: '0..*', inverse: '', description: '' } } as AppEdge)
    const all = messages(m).join('\n')
    expect(all).toMatch(/loop/i)
    expect(all).toMatch(/"Z\+" isn't one of/)
    expect(all).toMatch(/inconsistent/)
  })
})

describe('sub-property outside its parent domain', () => {
  it('warns, as the reasoner found in an earlier version of the Clinical sample', () => {
    const m = clinical()
    const person = cls(m, 'Person')
    person.data.dataProperties = person.data.dataProperties.filter((p) => p.name !== 'name')
    expect(messages(m).join('\n')).toMatch(/Person\.givenName is a sub-property of name, which only .* have/)
  })
})
