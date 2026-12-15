import { afterEach, describe, expect, it, vi } from 'vitest'
import { Parser } from 'n3'
import { SAMPLES } from '../src/lib/samples'
import { toShacl } from '../src/lib/shacl'
import { mapReport, validateData } from '../src/lib/reasoner'

const SH = 'http://www.w3.org/ns/shacl#'
const clinical = SAMPLES.find((s) => s.id === 'clinical')!.model

/** the property shapes of a class's node shape, as { path, predicate → objects } */
function propertyShapes(ttl: string, cls: string) {
  const quads = new Parser().parse(ttl)
  const shape = quads.find((q) => q.predicate.value === SH + 'targetClass' && q.object.value.endsWith('#' + cls) && q.subject.value.endsWith('#' + cls))!.subject
  return quads
    .filter((q) => q.subject.equals(shape) && q.predicate.value === SH + 'property')
    .map((q) => {
      const props = new Map<string, string[]>()
      for (const x of quads.filter((y) => y.subject.equals(q.object))) props.set(x.predicate.value.replace(SH, ''), [...(props.get(x.predicate.value.replace(SH, '')) ?? []), x.object.value])
      return { path: props.get('path')?.[0]?.replace(/^.*#/, ''), props }
    })
}

describe.each(SAMPLES.map((s) => [s.label, s] as const))('SHACL for %s', (_label, sample) => {
  it('is valid Turtle with a shape per class', () => {
    const { meta, nodes, edges } = sample.model
    for (const closed of [false, true]) {
      const quads = new Parser().parse(toShacl(meta, nodes, edges, { restrictions: true, keys: true, closed }))
      const targets = quads.filter((q) => q.predicate.value === SH + 'targetClass').map((q) => q.object.value)
      for (const c of nodes.filter((n) => n.type === 'class')) expect(targets.some((t) => t.endsWith('#' + c.data.label.replace(/\s/g, '')))).toBe(true)
    }
  })
})

describe('SHACL shapes', () => {
  const { meta, nodes, edges } = clinical
  const ttl = toShacl(meta, nodes, edges)

  it('turns data properties into types, lists and counts', () => {
    const shapes = propertyShapes(ttl, 'Patient')
    const mrn = shapes.find((s) => s.path === 'medicalRecordNumber')!
    expect(mrn.props.get('minCount')).toEqual(['1'])
    expect(mrn.props.get('maxCount')).toEqual(['1'])
    const blood = shapes.find((s) => s.path === 'bloodType')!
    expect(blood.props.has('in')).toBe(true)
    expect(blood.props.get('message')?.[0]).toMatch(/Every Patient has at most one bloodType \(one of BloodType\)/)
  })

  it('turns links into classes and counts', () => {
    const shapes = propertyShapes(ttl, 'Encounter')
    const forPatient = shapes.find((s) => s.path === 'encounterFor')!
    expect(forPatient.props.get('class')?.[0]).toMatch(/#Patient$/)
    expect(forPatient.props.get('minCount')).toEqual(['1'])
  })

  it('turns restrictions into checks, unless asked not to', () => {
    expect(propertyShapes(ttl, 'InpatientEncounter').find((s) => s.path === 'takesPlaceAt')?.props.get('qualifiedMinCount')).toEqual(['1'])
    const without = toShacl(meta, nodes, edges, { restrictions: false, keys: true, closed: false })
    expect(propertyShapes(without, 'InpatientEncounter').find((s) => s.path === 'takesPlaceAt')).toBeUndefined()
  })

  it('adds keys, disjointness and closed shapes', () => {
    expect(ttl).toMatch(/shapes:Hospital-Key|shapes:Organization-Key/)
    expect(ttl).toMatch(/sh:not \[ sh:class care:Person \]|sh:not \[ sh:class care:Organization \]/)
    expect(ttl).not.toContain('sh:closed')
    expect(toShacl(meta, nodes, edges, { restrictions: true, keys: false, closed: false })).not.toContain('sh:sparql')
    expect(toShacl(meta, nodes, edges, { restrictions: true, keys: true, closed: true })).toContain('sh:closed true')
  })
})

describe('data check client', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('maps a report onto individuals and properties', () => {
    const report = {
      conforms: false,
      elapsedMs: 12,
      problems: [
        {
          severity: 'Violation',
          focusNode: 'https://example.org/clinical#MariaOkafor',
          path: 'https://example.org/clinical#bloodType',
          value: 'Z+',
          message: 'Every Patient has at most one bloodType (one of BloodType)',
          shape: null,
          constraint: 'In',
        },
        {
          severity: 'Warning',
          focusNode: 'https://example.org/clinical#Admission2024',
          path: '^https://example.org/clinical#hasEncounter',
          value: 'https://example.org/clinical#MariaOkafor',
          message: null,
          shape: null,
          constraint: 'MaxCount',
        },
        { severity: 'Violation', focusNode: 'https://elsewhere.org/x#Stranger', path: null, value: null, message: 'x', shape: null, constraint: 'Not' },
      ],
    }
    const r = mapReport(report, 'k', clinical.meta, clinical.nodes)
    expect(r.problems[0]).toMatchObject({ node: 'ki-maria', property: 'bloodType', value: 'Z+', inverse: false, severity: 'Violation' })
    expect(r.problems[1]).toMatchObject({ node: 'ki-adm', property: 'hasEncounter', inverse: true, valueNode: 'ki-maria', severity: 'Warning' })
    expect(r.problems[1].message).toMatch(/MaxCount/)
    expect(r.problems[2]).toMatchObject({ node: undefined, focus: 'Stranger' })
  })

  it('sends data and shapes', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ conforms: true, elapsedMs: 1, problems: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)
    expect((await validateData('D', 'S')).conforms).toBe(true)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toMatch(/\/reasoner\/validate$/)
    expect(JSON.parse(init.body as string)).toEqual({ data: 'D', shapes: 'S' })
  })
})
