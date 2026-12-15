import { describe, expect, it } from 'vitest'
import type { AppEdge, AppNode } from '../src/types'
import { SAMPLES } from '../src/lib/samples'
import { checkDataLocally, validateLocally } from '../src/lib/shaclLocal'

const clinical = SAMPLES.find((s) => s.id === 'clinical')!.model
const classId = (label: string) => clinical.nodes.find((n) => n.type === 'class' && n.data.label === label)!.id

let n = 0
/** an individual of the given classes with data values, plus facts to other individuals (by id) */
function person(label: string, classes: string[], values: Record<string, string | string[]>, facts: [string, string][] = []) {
  const id = `t-${label}`
  const node = {
    id,
    type: 'individual',
    position: { x: 0, y: 0 },
    data: {
      label,
      description: '',
      values: Object.entries(values).flatMap(([property, v]) => [v].flat().map((value) => ({ id: `tv${++n}`, property, value }))),
    },
  } as AppNode
  const edge = (kind: 'instanceOf' | 'assertion', target: string, label = ''): AppEdge =>
    ({ id: `te${++n}`, source: id, target, type: 'labeled', data: { kind, label, cardinality: '0..*', inverse: '', description: '' } }) as AppEdge
  return { nodes: [node], edges: [...classes.map((c) => edge('instanceOf', classId(c))), ...facts.map(([p, t]) => edge('assertion', t, p))] }
}

async function check(...extra: { nodes: AppNode[]; edges: AppEdge[] }[]) {
  const nodes = [...clinical.nodes, ...extra.flatMap((x) => x.nodes)]
  const edges = [...clinical.edges, ...extra.flatMap((x) => x.edges)]
  return checkDataLocally(clinical.meta, nodes, edges, 'k')
}
const about = (r: Awaited<ReturnType<typeof check>>, label: string) => r.problems.filter((p) => p.node === `t-${label}`)

describe('SHACL in the browser', () => {
  it.each(SAMPLES.map((s) => [s.label, s] as const))('%s: the sample conforms', async (_l, s) => {
    const r = await validateLocally(s.model.meta, s.model.nodes, s.model.edges)
    expect(r.problems).toEqual([])
    expect(r.conforms).toBe(true)
  })

  it('reports missing, wrong and too many values, including rules of superclasses', async () => {
    const r = await check(person('Bob', ['Patient'], { personId: 'P-3001', bloodType: 'Z+', birthDate: ['1990-01-01', '1991-01-01'] }))
    const bob = about(r, 'Bob')
    const has = (property: string, constraint: string) => bob.some((p) => p.property === property && p.constraint === constraint)
    expect(has('medicalRecordNumber', 'MinCount')).toBe(true)
    expect(has('bloodType', 'In')).toBe(true)
    expect(has('birthDate', 'MaxCount')).toBe(true) // a Person rule
    expect(has('familyName', 'MinCount')).toBe(true)
    expect(bob.find((p) => p.property === 'bloodType')).toMatchObject({ value: 'Z+', message: expect.stringMatching(/one of BloodType/) })
  })

  it('reports duplicate keys, disjoint classes and broken restrictions', async () => {
    const r = await check(
      person('OtherHospital', ['Hospital'], { organizationId: 'ORG-0001', name: 'Copy' }),
      person('Confused', ['Building', 'Patient'], { locationCode: 'X', name: 'X', personId: 'P-9', medicalRecordNumber: 'M-9', givenName: 'C', familyName: 'C' }),
      person('Stay', ['InpatientEncounter'], { encounterId: 'ENC-2', start: '2024-01-01T00:00:00Z', status: 'finished' }, [
        ['encounterFor', 'ki-maria'],
        ['attendedBy', 'ki-okoye'],
        ['providedBy', 'ki-stmarys'],
        ['takesPlaceAt', 'ki-mainbldg'],
      ]),
    )
    expect(about(r, 'OtherHospital')).toContainEqual(
      expect.objectContaining({ constraint: 'Key', property: 'organizationId', message: 'Another Organization has the same organizationId (StMarysHospital)' }),
    )
    // a hospital also needs a department: the restriction is on the inverse, shown by the model's name for it
    expect(about(r, 'OtherHospital')).toContainEqual(expect.objectContaining({ property: 'hasDepartment', inverse: false, constraint: 'QualifiedMinCount' }))
    expect(about(r, 'Confused').map((p) => p.constraint)).toContain('Not')
    expect(about(r, 'Stay')).toEqual([expect.objectContaining({ property: 'takesPlaceAt', constraint: 'QualifiedMinCount' })])
  })

  it('reports a link to the wrong kind of thing, naming the value', async () => {
    const r = await check(
      person('Adm2', ['Encounter'], { encounterId: 'E', start: '2024-01-01T00:00:00Z', status: 'finished' }, [
        ['encounterFor', 'ki-warfarin'],
        ['attendedBy', 'ki-okoye'],
        ['providedBy', 'ki-stmarys'],
      ]),
    )
    expect(about(r, 'Adm2')).toEqual([expect.objectContaining({ property: 'encounterFor', constraint: 'Class', valueNode: 'ki-warfarin' })])
  })
})
