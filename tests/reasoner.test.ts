import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { explain, mapResult, ReasonerUnavailable, runReasoner, type ReasonerResult } from '../src/lib/reasoner'
import { inferredEdges } from '../src/components/InferredEdge'

// a real answer from the service for the Clinical sample (reasoner/src/test/resources/clinical.ttl)
const recorded = JSON.parse(readFileSync(new URL('./fixtures/clinical-inference.json', import.meta.url), 'utf8')) as ReasonerResult
const { meta, nodes, edges } = SAMPLES.find((s) => s.id === 'clinical')!.model
const label = (id: string) => nodes.find((n) => n.id === id)!.data.label

describe('mapping the reasoner answer onto the canvas', () => {
  const inf = mapResult(recorded, toTurtle(meta, nodes, edges), meta, nodes)

  it('finds the individuals classified into defined classes', () => {
    expect(inf.consistent).toBe(true)
    expect(inf.types.map((t) => `${label(t.individual)} : ${label(t.cls)}`).sort()).toEqual([
      'MariaOkafor : HighRiskPatient',
      'MariasHeartFailure : SevereCondition',
    ])
  })

  it('gives facts the model property names and keeps the question for Why?', () => {
    const chain = inf.facts.find((f) => f.property === 'receivedCareFrom')!
    expect([label(chain.subject), label(chain.object)]).toEqual(['MariaOkafor', 'StMarysHospital'])
    expect(chain.why).toEqual({
      kind: 'fact',
      subject: 'https://example.org/clinical#MariaOkafor',
      property: 'https://example.org/clinical#receivedCareFrom',
      object: 'https://example.org/clinical#StMarysHospital',
    })
    expect(inf.unknown).toBe(0)
  })

  it('draws one inferred link per type and fact, and none when hidden or inconsistent', () => {
    expect(inferredEdges(inf, nodes)).toHaveLength(inf.types.length + inf.facts.length + inf.subClassOf.length)
    expect(inferredEdges({ ...inf, consistent: false }, nodes)).toEqual([])
    expect(inferredEdges(null, nodes)).toEqual([])
  })

  it('counts IRIs that are not on the canvas', () => {
    const extra = { ...recorded, types: [...recorded.types, { individual: 'https://example.org/clinical#Nobody', cls: 'https://example.org/clinical#Patient' }] }
    expect(mapResult(extra, '', meta, nodes).unknown).toBe(1)
  })
})

describe('talking to the service', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answer = (status: number, body: string) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })))

  it('reports the service as not running when the proxy answers without JSON', async () => {
    answer(500, '')
    await expect(runReasoner('')).rejects.toBeInstanceOf(ReasonerUnavailable)
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('fetch failed'))))
    await expect(runReasoner('')).rejects.toBeInstanceOf(ReasonerUnavailable)
  })

  it("passes on the service's own error message", async () => {
    answer(400, JSON.stringify({ error: "The ontology couldn't be read: bad Turtle" }))
    await expect(runReasoner('x')).rejects.toThrow("The ontology couldn't be read: bad Turtle")
  })

  it('returns explanations', async () => {
    answer(200, JSON.stringify({ explanations: [[{ text: 'A SubClassOf B', iris: ['urn:A', 'urn:B'] }]] }))
    expect(await explain('', { kind: 'inconsistent' })).toEqual([[{ text: 'A SubClassOf B', iris: ['urn:A', 'urn:B'] }]])
  })
})
