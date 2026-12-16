import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { acceptable, edgesFor, mapResult, withoutAccepted, type Inferences, type ReasonerResult } from '../src/lib/reasoner'
import { validateLocally } from '../src/lib/shaclLocal'
import type { AppNode } from '../src/types'

// a real answer from the service for the Clinical sample
const recorded = JSON.parse(readFileSync(new URL('./fixtures/clinical-inference.json', import.meta.url), 'utf8')) as ReasonerResult
const { meta, nodes, edges } = SAMPLES.find((s) => s.id === 'clinical')!.model
const inf = mapResult(recorded, toTurtle(meta, nodes, edges), meta, nodes)
let n = 0
const newId = () => `acc${++n}`

describe('accepting inferences', () => {
  it('states each inference as a link of the right kind, once', () => {
    const items = acceptable(inf)
    expect(items.map((i) => i.kind).sort()).toEqual(['fact', 'fact', 'type', 'type'])
    const added = edgesFor(items, nodes, edges, newId)
    expect(added.map((e) => `${e.data!.kind} ${e.source}→${e.target} ${e.data!.label}`).sort()).toEqual([
      'assertion ki-maria→ki-okoye hasCareProvider',
      'assertion ki-maria→ki-stmarys receivedCareFrom',
      'instanceOf ki-hf→k-severe ',
      'instanceOf ki-maria→k-highrisk ',
    ])
    // already stated: nothing more to add
    expect(edgesFor(items, nodes, [...edges, ...added], newId)).toEqual([])
    expect(edgesFor([{ kind: 'subClassOf', sub: 'k-surgeon', sup: 'k-person' }], nodes, edges, newId)[0].data).toMatchObject({ kind: 'subClassOf' })
  })

  it('exports the accepted statements, and drops them from the results', () => {
    const items = acceptable(inf)
    const ttl = toTurtle(meta, nodes, [...edges, ...edgesFor(items, nodes, edges, newId)])
    expect(ttl).toMatch(/care:MariaOkafor a owl:NamedIndividual[^.]*care:HighRiskPatient/)
    expect(ttl).toContain('care:hasCareProvider care:DrAmaraOkoye ;')
    const rest = withoutAccepted(inf, [items[0]])
    expect(rest.types).toHaveLength(inf.types.length - 1)
    expect(rest.facts).toEqual(inf.facts)
    expect(acceptable(withoutAccepted(inf, items))).toEqual([])
  })
})

describe('the data check with inferences', () => {
  const zed = { id: 't-zed', type: 'individual', position: { x: 0, y: 0 }, data: { label: 'Zed', description: '', values: [] } } as unknown as AppNode
  const none: Pick<Inferences, 'types' | 'facts'> = { types: [], facts: [] }
  const about = (r: Awaited<ReturnType<typeof validateLocally>>, iri: string) => r.problems.filter((p) => p.focusNode === `https://example.org/clinical#${iri}`)

  it('applies the rules of a class the reasoner puts an individual in', async () => {
    const stated = await validateLocally(meta, [...nodes, zed], edges, none)
    expect(about(stated, 'Zed')).toEqual([])
    const withInferred = await validateLocally(meta, [...nodes, zed], edges, { types: [{ individual: 't-zed', cls: 'k-patient', why: { kind: 'inconsistent' } }], facts: [] })
    expect(about(withInferred, 'Zed').map((p) => p.path?.replace(/^.*#/, ''))).toContain('medicalRecordNumber')
  })

  it('lets an inferred fact supply a required link', async () => {
    const withoutFact = edges.filter((e) => !(e.data?.kind === 'assertion' && e.source === 'ki-adm' && e.target === 'ki-maria'))
    expect(withoutFact).toHaveLength(edges.length - 1)
    const stated = await validateLocally(meta, nodes, withoutFact)
    expect(about(stated, 'Admission2024').map((p) => p.path?.replace(/^.*#/, ''))).toContain('encounterFor')
    const inferred = await validateLocally(meta, nodes, withoutFact, {
      types: [],
      facts: [{ subject: 'ki-adm', property: 'encounterFor', object: 'ki-maria', why: { kind: 'inconsistent' } }],
    })
    expect(about(inferred, 'Admission2024')).toEqual([])
  })

  it('finds the sample’s individuals meet the rules of the classes the reasoner adds', async () => {
    const r = await validateLocally(meta, nodes, edges, { types: inf.types, facts: inf.facts })
    expect(r.problems).toEqual([])
  })
})
