import type { AppEdge, AppNode, EdgeData, SavedModel } from '../../src/types'

/**
 * A small model using the OWL 2 constructs of step 9: limits on values (facets), disjoint properties and class
 * axioms written as nested class expressions. `npm run fixtures` writes it into the reasoner's test resources.
 */

const e = (id: string, source: string, target: string, data: Partial<EdgeData>): AppEdge => ({
  id,
  source,
  target,
  type: 'labeled',
  data: { kind: 'objectProperty', label: '', cardinality: '0..*', inverse: '', description: '', ...data },
})
const at = (x: number, y: number) => ({ x, y })

const nodes: AppNode[] = [
  {
    id: 'c-person', type: 'class', position: at(0, 0),
    data: {
      label: 'Person', description: 'A human being.',
      dataProperties: [
        { id: 'dp-name', name: 'name', range: 'string', required: true, multiple: false, facets: { minLength: 1, maxLength: 100 } },
        { id: 'dp-nick', name: 'nickname', range: 'string', required: false, multiple: true, disjointWith: ['name'] },
        { id: 'dp-age', name: 'age', range: 'integer', required: false, multiple: false, facets: { minInclusive: '0', maxInclusive: '150' } },
        { id: 'dp-code', name: 'staffCode', range: 'string', required: false, multiple: false, facets: { pattern: '[A-Z]{3}[0-9]+' } },
      ],
    },
  },
  { id: 'c-patient', type: 'class', position: at(0, 200), data: { label: 'Patient', description: 'A person receiving care.', dataProperties: [] } },
  {
    id: 'c-practitioner', type: 'class', position: at(300, 200),
    data: {
      label: 'Practitioner', description: 'A person who gives care.', dataProperties: [],
      axioms: [{ id: 'ax-1', kind: 'subClassOf', text: 'inverse treatedBy some Patient' }],
    },
  },
  {
    id: 'c-condition', type: 'class', position: at(600, 0),
    data: {
      label: 'Condition', description: 'A health problem.',
      dataProperties: [{ id: 'dp-sev', name: 'severity', range: 'enum:en-sev', required: false, multiple: false }],
    },
  },
  {
    id: 'c-critical', type: 'class', position: at(0, 400),
    data: {
      label: 'Critical patient', description: 'A patient with a severe condition.', dataProperties: [],
      axioms: [{ id: 'ax-2', kind: 'equivalentTo', text: 'Patient and (hasCondition some (Condition and (severity value Severe)))' }],
    },
  },
  {
    id: 'c-elder', type: 'class', position: at(300, 400),
    data: {
      label: 'Elder', description: 'A person aged 65 or more.', dataProperties: [],
      axioms: [{ id: 'ax-3', kind: 'equivalentTo', text: 'Person and (age some xsd:integer[>= 65])' }],
    },
  },
  {
    id: 'c-safe', type: 'class', position: at(600, 400),
    data: {
      label: 'Safely treated patient', description: 'Treated only by practitioners who are not patients with a condition themselves.', dataProperties: [],
      axioms: [{ id: 'ax-4', kind: 'subClassOf', text: 'Patient and treatedBy only (Practitioner and not (hasCondition some Condition))' }],
    },
  },
  { id: 'en-sev', type: 'enum', position: at(900, 0), data: { label: 'Severity', description: '', values: ['Mild', 'Severe'] } },
  { id: 'in-ann', type: 'individual', position: at(0, 600), data: { label: 'Ann', description: '', values: [{ id: 'pv-1', property: 'name', value: 'Ann Smith' }, { id: 'pv-2', property: 'age', value: '70' }] } },
  { id: 'in-bob', type: 'individual', position: at(300, 600), data: { label: 'Bob', description: '', values: [{ id: 'pv-3', property: 'name', value: 'Bob Jones' }, { id: 'pv-4', property: 'staffCode', value: 'DOC42' }] } },
  { id: 'in-flu', type: 'individual', position: at(600, 600), data: { label: 'Flu', description: '', values: [{ id: 'pv-5', property: 'severity', value: 'Severe' }] } },
]

const edges: AppEdge[] = [
  e('s-1', 'c-patient', 'c-person', { kind: 'subClassOf' }),
  e('s-2', 'c-practitioner', 'c-person', { kind: 'subClassOf' }),
  e('o-1', 'c-patient', 'c-condition', { label: 'hasCondition' }),
  e('o-2', 'c-patient', 'c-practitioner', { label: 'treatedBy', disjointWith: ['referredBy'] }),
  e('o-3', 'c-patient', 'c-practitioner', { label: 'referredBy' }),
  e('i-1', 'in-ann', 'c-patient', { kind: 'instanceOf' }),
  e('i-2', 'in-bob', 'c-practitioner', { kind: 'instanceOf' }),
  e('i-3', 'in-flu', 'c-condition', { kind: 'instanceOf' }),
  e('a-1', 'in-ann', 'in-flu', { kind: 'assertion', label: 'hasCondition' }),
  e('a-2', 'in-ann', 'in-bob', { kind: 'assertion', label: 'treatedBy' }),
]

export const EXPRESSIVITY_MODEL: SavedModel = {
  version: 1,
  meta: { name: 'Expressivity', baseIri: 'https://example.org/expressivity', prefix: 'ex', version: '1.0' },
  nodes,
  edges,
}
