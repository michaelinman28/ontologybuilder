import { describe, expect, it } from 'vitest'
import type { AppEdge, AppNode } from '../src/types'
import { SAMPLES } from '../src/lib/samples'
import { checkDataLocally } from '../src/lib/shaclLocal'
import { dataProblemTip, explanationTips, type Fix } from '../src/lib/fixTips'

const clinical = SAMPLES.find((s) => s.id === 'clinical')!.model
const classId = (label: string) => clinical.nodes.find((n) => n.type === 'class' && n.data.label === label)!.id

let n = 0
function individual(label: string, classes: string[], values: Record<string, string | string[]>, facts: [string, string][] = []) {
  const id = `t-${label}`
  const node = {
    id,
    type: 'individual',
    position: { x: 0, y: 0 },
    data: { label, description: '', values: Object.entries(values).flatMap(([property, v]) => [v].flat().map((value) => ({ id: `tv${++n}`, property, value }))) },
  } as AppNode
  const edge = (kind: 'instanceOf' | 'assertion', target: string, label = ''): AppEdge =>
    ({ id: `te${++n}`, source: id, target, type: 'labeled', data: { kind, label, cardinality: '0..*', inverse: '', description: '' } }) as AppEdge
  return { nodes: [node], edges: [...classes.map((c) => edge('instanceOf', classId(c))), ...facts.map(([p, t]) => edge('assertion', t, p))] }
}

function model(...extra: { nodes: AppNode[]; edges: AppEdge[] }[]) {
  return { nodes: [...clinical.nodes, ...extra.flatMap((x) => x.nodes)], edges: [...clinical.edges, ...extra.flatMap((x) => x.edges)] }
}

/** the problems of one test individual, each with its tip */
async function tipsFor(m: ReturnType<typeof model>, label: string) {
  const r = await checkDataLocally(clinical.meta, m.nodes, m.edges, 'k')
  return r.problems.filter((p) => p.node === `t-${label}`).map((p) => ({ p, tip: dataProblemTip(p, m) }))
}

/** apply a fix the way the panel does, to a copy of the model */
function apply(m: ReturnType<typeof model>, f: Fix, value = 'filled in') {
  const nodes = m.nodes.map((x) => {
    if (f.kind === 'addValue' && x.id === f.individual && x.type === 'individual')
      return { ...x, data: { ...x.data, values: [...x.data.values, { id: 'new', property: f.property, value }] } }
    if ((f.kind === 'makeOptional' || f.kind === 'allowMany') && x.id === f.cls && x.type === 'class')
      return {
        ...x,
        data: { ...x.data, dataProperties: x.data.dataProperties.map((dp) => (dp.id !== f.propId ? dp : f.kind === 'makeOptional' ? { ...dp, required: false } : { ...dp, multiple: true })) },
      }
    if (f.kind === 'addEnumValue' && x.id === f.enumId && x.type === 'enum') return { ...x, data: { ...x.data, values: [...x.data.values, f.value] } }
    return x
  }) as AppNode[]
  return { nodes, edges: m.edges }
}

describe('fix tips for data problems', () => {
  const bob = individual('Bob', ['Patient'], { personId: 'P-3001', givenName: 'Bob', familyName: 'B', bloodType: 'Z+', birthDate: ['1990-01-01', '1991-01-01'] })

  it('explains each problem and offers fixes that resolve it', async () => {
    const m = model(bob)
    const tips = await tipsFor(m, 'Bob')
    const of = (prop: string) => tips.find((t) => t.p.property === prop)!

    const mrn = of('medicalRecordNumber')
    expect(mrn.tip.text).toMatch(/Bob has no medicalRecordNumber, which every Patient must have/)
    expect(mrn.tip.fixes.map((f) => f.label)).toEqual(['Add a medicalRecordNumber', 'Make it optional on Patient'])

    const blood = of('bloodType')
    expect(blood.tip.text).toMatch(/“Z\+” isn't one of BloodType's values \(A\+, A-/)
    expect(blood.tip.fixes[0]).toMatchObject({ kind: 'addEnumValue', value: 'Z+', label: 'Add “Z+” to BloodType' })

    const birth = of('birthDate')
    expect(birth.tip.fixes[0]).toMatchObject({ kind: 'allowMany', label: 'Allow many on Person' })

    // each fix makes its problem go away
    for (const [prop, fix] of [
      ['medicalRecordNumber', mrn.tip.fixes[0]],
      ['medicalRecordNumber', mrn.tip.fixes[1]],
      ['bloodType', blood.tip.fixes[0]],
      ['birthDate', birth.tip.fixes[0]],
    ] as const) {
      const after = await tipsFor(apply(m, fix), 'Bob')
      expect(after.some((t) => t.p.property === prop), `${fix.label}`).toBe(false)
    }
  })

  it('explains wrong links, restrictions, disjoint classes and duplicate keys', async () => {
    const m = model(
      individual('Adm2', ['InpatientEncounter'], { encounterId: 'E', start: '2024-01-01T00:00:00Z', status: 'finished' }, [
        ['encounterFor', 'ki-warfarin'],
        ['attendedBy', 'ki-okoye'],
        ['providedBy', 'ki-stmarys'],
      ]),
      individual('Confused', ['Building', 'Patient'], { locationCode: 'X', name: 'X', personId: 'P-9', medicalRecordNumber: 'M-9', givenName: 'C', familyName: 'C' }),
      individual('Copy', ['Hospital'], { organizationId: 'ORG-0001', name: 'Copy' }, [['hasDepartment', 'ki-cardio']]),
    )
    const adm = await tipsFor(m, 'Adm2')
    expect(adm.find((t) => t.p.constraint === 'Class')!.tip.text).toMatch(/Warfarin isn't a Patient, and Adm2's encounterFor must be one/)
    expect(adm.find((t) => t.p.constraint === 'Class')!.tip.fixes).toEqual([{ kind: 'select', id: 'ki-warfarin', label: 'Open Warfarin' }])
    const ward = adm.find((t) => t.p.property === 'takesPlaceAt')!
    expect(ward.tip.text).toMatch(/restriction on InpatientEncounter: takesPlaceAt some Ward/)
    expect(ward.tip.fixes[0]).toMatchObject({ kind: 'select', id: classId('InpatientEncounter') })

    const confused = await tipsFor(m, 'Confused')
    expect(confused.find((t) => t.p.constraint === 'Not')!.tip.text).toMatch(/but Confused is a Building and a Patient. Remove one of its classes/)

    const copy = await tipsFor(m, 'Copy')
    expect(copy.find((t) => t.p.constraint === 'Key')!.tip.fixes).toEqual([{ kind: 'select', id: 'ki-stmarys', label: 'Open StMarysHospital' }])
  })
})

describe('tips for reasoner explanations', () => {
  const st = (text: string) => ({ text, iris: [] })
  it('explains the statements in an inconsistency', () => {
    const tips = explanationTips(
      [st('MariaOkafor Type Hospital'), st('Hospital SubClassOf Organization'), st('Organization DisjointWith Person'), st('familyName Domain Person'), st('MariaOkafor familyName "Okafor"')],
      'inconsistent',
    )
    expect(tips[0]).toMatch(/contradict each other/)
    expect(tips.some((t) => t.startsWith('A “Type” statement'))).toBe(true)
    expect(tips.some((t) => t.startsWith('Disjoint classes'))).toBe(true)
    expect(tips.some((t) => t.startsWith('A domain means'))).toBe(true)
    expect(tips.some((t) => t.startsWith('Every member of a subclass'))).toBe(true)
    expect(tips.some((t) => t.startsWith('A restriction'))).toBe(false)
  })
  it('explains definitions behind an inference', () => {
    const tips = explanationTips([st('HighRiskPatient EquivalentTo Patient and (hasCondition some SevereCondition)'), st('conditionOf InverseOf hasCondition')], 'type')
    expect(tips[0]).toMatch(/If it shouldn’t, change one of them/)
    expect(tips.some((t) => t.startsWith('A definition'))).toBe(true)
    expect(tips.some((t) => t.startsWith('An inverse'))).toBe(true)
    // "some" inside a definition isn't a restriction on the class panel
    expect(tips.some((t) => t.startsWith('A restriction'))).toBe(false)
    expect(explanationTips([st('Ward SubClassOf partOf some Building')], 'subClassOf').some((t) => t.startsWith('A restriction'))).toBe(true)
  })
})
