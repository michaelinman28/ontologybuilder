import type { Annotation, AppEdge, AppNode, Cardinality, Characteristic, ClassData, DataProperty, EdgeData, IndividualData, Range, Restriction, SavedModel } from '../types'
import { DEFAULT_CUSTOM_PROPERTIES } from './annotations'

/**
 * A larger sample: a clinical-care ontology (patients, practitioners, organizations, locations, encounters,
 * conditions, observations, medications), loosely shaped like common healthcare record models.
 * It exercises every feature of the modeler: deep and wide hierarchies, disjoint and complete subclasses,
 * disjoint classes, keys, enumerations, every property characteristic, links from a class to itself,
 * inverses, cardinalities, multilingual labels, custom annotation properties, a deprecated property and
 * annotations on subclass links, class restrictions (some, only, value, min), defined classes and
 * sub-properties, and individuals with data values and facts about each other.
 */

let annId = 0
const an = (property: string, value: string, lang?: string): Annotation => ({
  id: `ca${++annId}`,
  property,
  value,
  ...(lang ? { lang } : {}),
})
/** preferred labels in several languages: labels({ en: 'Patient', fr: 'Patient' }) */
const labels = (byLang: Record<string, string>) => Object.entries(byLang).map(([lang, v]) => an('skos:prefLabel', v, lang))

let dpId = 0
const dp = (name: string, range: Range, opts: Partial<DataProperty> = {}): DataProperty => ({
  id: `cdp${++dpId}`,
  name,
  range,
  required: false,
  multiple: false,
  ...opts,
})

const cls = (id: string, label: string, description: string, dataProperties: DataProperty[], extra: Partial<ClassData> = {}): AppNode => ({
  id,
  type: 'class',
  // rough grid; the sample is auto-organized when it loads
  position: { x: 0, y: 0 },
  data: { label, description, dataProperties, ...extra },
})

let valueId = 0
const individual = (id: string, label: string, description: string, values: Record<string, string>, extra: Partial<IndividualData> = {}): AppNode => ({
  id,
  type: 'individual',
  position: { x: 0, y: 0 },
  data: { label, description, values: Object.entries(values).map(([property, value]) => ({ id: `cv${++valueId}`, property, value })), ...extra },
})
const enumeration = (id: string, label: string, description: string, values: string[], annotations?: Annotation[]): AppNode => ({
  id,
  type: 'enum',
  position: { x: 0, y: 0 },
  data: { label, description, values, ...(annotations ? { annotations } : {}) },
})

const CODE_SYSTEM = 'ap-code-system'

let restrictionId = 0
/** a class restriction: "partOf some k-building", "severity value severe", "hasPrescription min 5 k-medrequest" */
const rx = (property: string, quantifier: Restriction['quantifier'], filler: string, opts: Partial<Restriction> = {}): Restriction => ({
  id: `crs${++restrictionId}`,
  property,
  propertyKind: 'object',
  quantifier,
  filler,
  ...opts,
})

const nodes: AppNode[] = [
  // ---------- people ----------
  cls('k-person', 'Person', 'A human being, whatever role they play in care.', [
    dp('personId', 'string', { required: true, key: true, description: 'Identifies the person across all roles.' }),
    // the given and family names are kinds of name, so a person has names too: optional and many, unlike an organization's one name
    dp('name', 'string', { multiple: true, description: 'Any name the person is known by; givenName and familyName are kinds of name.' }),
    dp('givenName', 'string', { required: true, multiple: true, superProperty: 'name', annotations: [an(`ap-pii`, 'personal'), an('skos:example', 'Maria')] }),
    dp('familyName', 'string', { required: true, superProperty: 'name', annotations: [an('ap-pii', 'personal'), an('skos:example', 'Okafor')] }),
    dp('birthDate', 'date', { annotations: [an('ap-pii', 'personal')] }),
    dp('gender', 'enum:ke-gender'),
  ], {
    disjointWith: ['k-org', 'k-location'],
    annotations: [...labels({ en: 'Person', fr: 'Personne', de: 'Person', es: 'Persona' }), an('ap-steward', 'Master Data team')],
  }),
  cls('k-patient', 'Patient', 'A person who receives, or is registered to receive, care.', [
    dp('medicalRecordNumber', 'string', { required: true, key: true, annotations: [an('ap-abbreviation', 'MRN'), an('ap-pii', 'sensitive')] }),
    dp('bloodType', 'enum:ke-blood'),
    dp('deceased', 'boolean'),
    dp('socialSecurityNumber', 'string', {
      annotations: [
        an('owl:deprecated', 'true'),
        an('skos:changeNote', 'Retired in 1.0: national identifiers are no longer stored on the patient.', 'en'),
        an('ap-pii', 'sensitive'),
      ],
    }),
  ], {
    annotations: [
      ...labels({ en: 'Patient', fr: 'Patient', de: 'Patient', es: 'Paciente' }),
      an('skos:scopeNote', 'A practitioner who is treated is also a patient; the two roles are not disjoint.', 'en'),
      an('ap-steward', 'Patient Administration'),
    ],
  }),
  cls('k-practitioner', 'Practitioner', 'A person who is qualified to provide care.', [
    dp('licenseNumber', 'string', { required: true, key: true, annotations: [an('skos:example', 'GMC-7034512')] }),
    dp('qualifiedOn', 'date'),
  ], {
    disjointSubclasses: true,
    annotations: [...labels({ en: 'Practitioner', fr: 'Praticien', de: 'Behandler', es: 'Profesional sanitario' }), an('skos:altLabel', 'Clinician', 'en')],
  }),
  cls('k-physician', 'Physician', 'A practitioner licensed to practise medicine.', [dp('specialty', 'enum:ke-specialty', { required: true, multiple: true })], {
    annotations: [...labels({ en: 'Physician', fr: 'Médecin', de: 'Arzt', es: 'Médico' }), an('skos:altLabel', 'Doctor', 'en')],
  }),
  cls('k-surgeon', 'Surgeon', 'A physician who performs operations.', [dp('operatingPrivileges', 'boolean', { required: true })], {
    // a nested restriction: surgeons work in a department of some hospital
    restrictions: [rx('worksIn', 'some', '', { fillerExpr: { op: 'nested', property: 'departmentOf', quantifier: 'some', target: 'k-hospital' } })],
    annotations: labels({ en: 'Surgeon', fr: 'Chirurgien', de: 'Chirurg', es: 'Cirujano' }),
  }),
  cls('k-nurse', 'Nurse', 'A practitioner who provides nursing care.', [dp('nursingGrade', 'string')], {
    annotations: labels({ en: 'Nurse', fr: 'Infirmier', de: 'Pflegekraft', es: 'Enfermero' }),
  }),
  cls('k-pharmacist', 'Pharmacist', 'A practitioner who prepares and dispenses medication.', [], {
    annotations: labels({ en: 'Pharmacist', fr: 'Pharmacien', de: 'Apotheker', es: 'Farmacéutico' }),
  }),

  // ---------- organizations ----------
  cls('k-org', 'Organization', 'A formally recognised group that provides or pays for care.', [
    dp('organizationId', 'string', { required: true, key: true }),
    dp('name', 'string', { required: true }),
    dp('website', 'anyURI'),
  ], {
    disjointSubclasses: true,
    disjointWith: ['k-person', 'k-location'],
    annotations: labels({ en: 'Organization', fr: 'Organisation', de: 'Organisation', es: 'Organización' }),
  }),
  cls('k-hospital', 'Hospital', 'An organization that provides inpatient and emergency care.', [dp('bedCount', 'integer')], {
    restrictions: [rx('hasDepartment', 'some', 'k-department')],
    annotations: labels({ en: 'Hospital', fr: 'Hôpital', de: 'Krankenhaus', es: 'Hospital' }),
  }),
  cls('k-clinic', 'Clinic', 'An organization that provides outpatient care only.', [], {
    // a class expression as the filler: clinics have no wards
    restrictions: [rx('operates', 'only', '', { fillerExpr: { op: 'not', classes: ['k-ward'] } })],
    annotations: labels({ en: 'Clinic', fr: 'Clinique', de: 'Praxis', es: 'Clínica' }),
  }),
  cls('k-insurer', 'InsuranceProvider', 'An organization that pays for care under a coverage agreement.', [dp('payerId', 'string', { required: true })], {
    annotations: [...labels({ en: 'Insurance provider', fr: 'Assureur', de: 'Versicherer', es: 'Aseguradora' }), an('skos:altLabel', 'Payer', 'en')],
  }),
  cls('k-department', 'Department', 'A unit of a hospital responsible for one area of care.', [dp('name', 'string', { required: true })], {
    annotations: [...labels({ en: 'Department', fr: 'Service', de: 'Abteilung', es: 'Servicio' }), an('skos:example', 'Cardiology', 'en')],
  }),

  // ---------- locations ----------
  cls('k-location', 'Location', 'A physical place where care is provided.', [
    dp('locationCode', 'string', { required: true, key: true }),
    dp('name', 'string', { required: true }),
  ], {
    disjointSubclasses: true,
    completeSubclasses: true,
    disjointWith: ['k-person', 'k-org'],
    annotations: labels({ en: 'Location', fr: 'Lieu', de: 'Standort', es: 'Ubicación' }),
  }),
  cls('k-building', 'Building', 'A building on a site.', [dp('address', 'string')]),
  cls('k-ward', 'Ward', 'An area of a building with beds for inpatients.', [dp('bedCount', 'integer')], {
    restrictions: [rx('partOf', 'some', 'k-building')],
    annotations: [an('skos:altLabel', 'Unit', 'en')],
  }),
  cls('k-room', 'Room', 'A single room within a ward or building.', [dp('isolation', 'boolean')]),

  // ---------- encounters ----------
  cls('k-encounter', 'Encounter', 'An interaction between a patient and one or more practitioners to provide care.', [
    dp('encounterId', 'string', { required: true, key: true }),
    dp('start', 'dateTime', { required: true }),
    dp('end', 'dateTime'),
    dp('status', 'enum:ke-encstatus', { required: true }),
  ], {
    disjointSubclasses: true,
    completeSubclasses: true,
    annotations: [...labels({ en: 'Encounter', fr: 'Rencontre', de: 'Behandlungsfall', es: 'Encuentro' }), an('skos:altLabel', 'Visit', 'en')],
  }),
  cls('k-inpatient', 'InpatientEncounter', 'An encounter in which the patient is admitted to a bed.', [dp('admissionReason', 'string'), dp('dischargedOn', 'dateTime')], {
    restrictions: [rx('takesPlaceAt', 'some', 'k-ward')],
    annotations: [an('skos:altLabel', 'Admission', 'en')],
  }),
  cls('k-outpatient', 'OutpatientEncounter', 'An encounter without admission, such as a clinic appointment.', [dp('appointmentType', 'string')]),
  cls('k-emergency', 'EmergencyEncounter', 'An unplanned encounter in an emergency department.', [dp('triageLevel', 'integer', { required: true, annotations: [an('skos:scopeNote', '1 (immediate) to 5 (non-urgent).', 'en')] })], {
    restrictions: [rx('providedBy', 'only', 'k-hospital')],
  }),

  // ---------- clinical facts ----------
  cls('k-condition', 'Condition', 'A clinical condition, problem or diagnosis.', [
    dp('code', 'string', { required: true, annotations: [an(CODE_SYSTEM, 'http://snomed.info/sct')] }),
    dp('onsetDate', 'date'),
    dp('severity', 'enum:ke-severity'),
    dp('clinicalStatus', 'enum:ke-clinical', { required: true }),
  ], {
    annotations: [...labels({ en: 'Condition', fr: 'Affection', de: 'Erkrankung', es: 'Afección' }), an('skos:altLabel', 'Diagnosis', 'en'), an('skos:altLabel', 'Problem', 'en')],
  }),
  // defined classes: a reasoner classifies conditions and patients into these from their definitions
  cls('k-severe', 'SevereCondition', 'A condition recorded as severe.', [], {
    restrictions: [rx('severity', 'value', '', { propertyKind: 'data', value: 'severe', defining: true })],
  }),
  cls('k-highrisk', 'HighRiskPatient', 'A patient with at least one severe condition.', [], {
    restrictions: [rx('hasCondition', 'some', 'k-severe', { defining: true })],
  }),
  cls('k-polypharm', 'PolypharmacyPatient', 'A patient with five or more prescriptions, whose medication should be reviewed.', [], {
    restrictions: [rx('hasPrescription', 'min', 'k-medrequest', { count: 5, defining: true })],
  }),
  cls('k-observation', 'Observation', 'A measurement or assertion made about a patient.', [
    dp('code', 'string', { required: true, annotations: [an(CODE_SYSTEM, 'http://loinc.org')] }),
    dp('value', 'decimal'),
    dp('unit', 'string', { annotations: [an('skos:example', 'mmol/L')] }),
    dp('effective', 'dateTime', { required: true }),
  ], {
    disjointSubclasses: true,
    annotations: labels({ en: 'Observation', fr: 'Observation', de: 'Beobachtung', es: 'Observación' }),
  }),
  cls('k-vital', 'VitalSign', 'A routine measurement of a basic body function.', [dp('bodySite', 'string')], {
    annotations: [an('skos:example', 'Heart rate, blood pressure, temperature', 'en')],
  }),
  cls('k-lab', 'LabResult', 'The result of a laboratory test on a specimen.', [dp('specimen', 'string'), dp('referenceRange', 'string')]),
  cls('k-procedure', 'Procedure', 'An action performed on or for a patient.', [
    dp('code', 'string', { required: true, annotations: [an(CODE_SYSTEM, 'http://snomed.info/sct')] }),
    dp('performedAt', 'dateTime', { required: true }),
  ], {
    annotations: labels({ en: 'Procedure', fr: 'Acte', de: 'Prozedur', es: 'Procedimiento' }),
  }),
  cls('k-allergy', 'AllergyIntolerance', 'A risk of a harmful reaction to a substance.', [
    dp('substance', 'string', { required: true }),
    dp('criticality', 'enum:ke-criticality'),
    dp('recordedOn', 'date'),
  ], {
    annotations: [an('skos:altLabel', 'Allergy', 'en'), an('ap-pii', 'sensitive')],
  }),

  // ---------- medication ----------
  cls('k-medication', 'Medication', 'A substance or product used for treatment.', [
    dp('rxNormCode', 'string', { required: true, key: true, annotations: [an(CODE_SYSTEM, 'http://www.nlm.nih.gov/research/umls/rxnorm')] }),
    dp('name', 'string', { required: true }),
    dp('form', 'enum:ke-doseform'),
  ], {
    annotations: [...labels({ en: 'Medication', fr: 'Médicament', de: 'Medikament', es: 'Medicamento' }), an('skos:altLabel', 'Drug', 'en')],
  }),
  cls('k-medrequest', 'MedicationRequest', 'An order to supply and administer a medication to a patient.', [
    dp('authoredOn', 'dateTime', { required: true }),
    dp('dosageInstruction', 'string', { required: true, annotations: [an('skos:example', '500 mg twice daily for 7 days', 'en')] }),
    dp('quantity', 'integer'),
  ], {
    annotations: [an('skos:altLabel', 'Prescription', 'en'), an('ap-abbreviation', 'Rx')],
  }),

  // ---------- coverage ----------
  cls('k-coverage', 'Coverage', 'An insurance agreement that pays for some or all of a patient’s care.', [
    dp('policyNumber', 'string', { required: true, key: true }),
    dp('validFrom', 'date', { required: true }),
    dp('validTo', 'date'),
  ], {
    annotations: [an('ap-legacy-alias', 'INS_POLICY')],
  }),

  // ---------- enumerations ----------
  // ---------- individuals: one patient's story ----------
  individual('ki-stmarys', 'StMarysHospital', 'A general hospital.', { organizationId: 'ORG-0001', name: "St Mary's Hospital", bedCount: '420', website: 'https://example.org/st-marys' }),
  individual('ki-cardio', 'CardiologyDept', '', { name: 'Cardiology' }),
  individual('ki-mainbldg', 'MainBuilding', '', { locationCode: 'SM-B1', name: 'Main Building' }),
  individual('ki-cardward', 'CardiacWard', '', { locationCode: 'SM-B1-W4', name: 'Cardiac Ward', bedCount: '24' }),
  individual('ki-okoye', 'DrAmaraOkoye', '', {
    personId: 'P-1001', givenName: 'Amara', familyName: 'Okoye', licenseNumber: 'GMC-7034512', specialty: 'cardiology',
  }),
  individual('ki-maria', 'MariaOkafor', 'A reasoner classifies her as a HighRiskPatient: she has a severe condition.', {
    personId: 'P-2001', givenName: 'Maria', familyName: 'Okafor', birthDate: '1984-03-02', gender: 'female', medicalRecordNumber: 'MRN-55821', bloodType: 'O+',
  }, {
    // she has some allergy, details not yet recorded
    typeRestrictions: [rx('hasAllergy', 'some', 'k-allergy')],
    // a fact known to be false (owl:NegativePropertyAssertion): her family name is not the one on an old record
    negatives: [{ id: 'nf1', property: 'familyName', kind: 'data', value: 'Okafor-Smith' }],
  }),
  individual('ki-hf', 'MariasHeartFailure', 'A reasoner classifies it as a SevereCondition from its severity.', {
    code: '84114007', severity: 'severe', clinicalStatus: 'active', onsetDate: '2023-11-10',
  }),
  individual('ki-adm', 'Admission2024', '', { encounterId: 'ENC-9001', start: '2024-05-01T08:30:00Z', end: '2024-05-06T11:00:00Z', status: 'finished', admissionReason: 'Shortness of breath' }),
  individual('ki-warfarin', 'Warfarin', '', { rxNormCode: '11289', name: 'Warfarin', form: 'tablet' }),
  individual('ki-aspirin', 'Aspirin', '', { rxNormCode: '1191', name: 'Aspirin', form: 'tablet' }),

  enumeration('ke-gender', 'AdministrativeGender', 'Gender used for administrative purposes.', ['female', 'male', 'other', 'unknown']),
  enumeration('ke-blood', 'BloodType', 'ABO and Rh blood group.', ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
  enumeration('ke-specialty', 'Specialty', 'Medical specialty.', ['cardiology', 'dermatology', 'emergencyMedicine', 'generalPractice', 'neurology', 'oncology', 'pediatrics', 'surgery']),
  enumeration('ke-encstatus', 'EncounterStatus', 'Where an encounter is in its lifecycle.', ['planned', 'inProgress', 'finished', 'cancelled']),
  enumeration('ke-severity', 'ConditionSeverity', 'How severe a condition is.', ['mild', 'moderate', 'severe']),
  enumeration('ke-clinical', 'ClinicalStatus', 'Whether a condition is current.', ['active', 'recurrence', 'remission', 'resolved']),
  enumeration('ke-criticality', 'AllergyCriticality', 'Potential harm of a future reaction.', ['low', 'high', 'unableToAssess']),
  enumeration('ke-doseform', 'DoseForm', 'Physical form of a medication.', ['tablet', 'capsule', 'injection', 'oralSolution', 'cream', 'inhaler']),
]

let edgeId = 0
/** an individual's class (rdf:type) */
const ins = (individualId: string, classId: string): AppEdge => ({
  id: `ce${++edgeId}`,
  source: individualId,
  target: classId,
  sourceHandle: 't',
  targetHandle: 'b',
  type: 'labeled',
  data: { kind: 'instanceOf', label: '', cardinality: '0..*', inverse: '', description: '' },
})
/** a fact between two individuals */
const fact = (source: string, label: string, target: string): AppEdge => ({
  id: `ce${++edgeId}`,
  source,
  target,
  sourceHandle: 'r',
  targetHandle: 'l',
  type: 'labeled',
  data: { kind: 'assertion', label, cardinality: '0..*', inverse: '', description: '' },
})

const sub = (child: string, parent: string, annotations?: Annotation[]): AppEdge => ({
  id: `ce${++edgeId}`,
  source: child,
  target: parent,
  sourceHandle: 't',
  targetHandle: 'b',
  type: 'labeled',
  data: { kind: 'subClassOf', label: '', cardinality: '0..*', inverse: '', description: '', ...(annotations ? { annotations } : {}) },
})
const rel = (
  source: string,
  label: string,
  target: string,
  cardinality: Cardinality,
  opts: {
    inverse?: string
    characteristics?: Characteristic[]
    description?: string
    annotations?: Annotation[]
    superProperty?: string
    chains?: string[][]
    declaredDomain?: string
  } = {},
): AppEdge => {
  const self = source === target
  const data: EdgeData = {
    kind: 'objectProperty',
    label,
    cardinality,
    inverse: opts.inverse ?? '',
    description: opts.description ?? '',
    ...(opts.characteristics ? { characteristics: opts.characteristics } : {}),
    ...(opts.annotations ? { annotations: opts.annotations } : {}),
    ...(opts.superProperty ? { superProperty: opts.superProperty } : {}),
    ...(opts.chains ? { chains: opts.chains } : {}),
    ...(opts.declaredDomain ? { declaredDomain: opts.declaredDomain } : {}),
  }
  return { id: `ce${++edgeId}`, source, target, sourceHandle: self ? 'r' : 'b', targetHandle: self ? 't' : 't', type: 'labeled', data }
}

const FHIR = [an('dcterms:source', 'Healthcare record conventions (FHIR-style)')]

const edges: AppEdge[] = [
  // hierarchy
  sub('k-patient', 'k-person'),
  sub('k-practitioner', 'k-person'),
  sub('k-physician', 'k-practitioner'),
  sub('k-surgeon', 'k-physician'),
  sub('k-nurse', 'k-practitioner'),
  sub('k-pharmacist', 'k-practitioner'),
  sub('k-hospital', 'k-org'),
  sub('k-clinic', 'k-org'),
  sub('k-insurer', 'k-org'),
  sub('k-building', 'k-location'),
  sub('k-ward', 'k-location'),
  sub('k-room', 'k-location'),
  sub('k-inpatient', 'k-encounter', FHIR),
  sub('k-outpatient', 'k-encounter', FHIR),
  sub('k-emergency', 'k-encounter', FHIR),
  sub('k-vital', 'k-observation'),
  sub('k-lab', 'k-observation'),
  sub('k-severe', 'k-condition'),
  sub('k-highrisk', 'k-patient'),
  sub('k-polypharm', 'k-patient'),

  // encounters
  rel('k-encounter', 'encounterFor', 'k-patient', '1', { inverse: 'hasEncounter', characteristics: ['functional'], description: 'The patient the encounter is about.' }),
  rel('k-encounter', 'attendedBy', 'k-practitioner', '1..*', { inverse: 'attends' }),
  rel('k-encounter', 'takesPlaceAt', 'k-location', '0..*'),
  rel('k-encounter', 'providedBy', 'k-org', '1', { inverse: 'provides', characteristics: ['functional'] }),
  rel('k-encounter', 'partOfEncounter', 'k-encounter', '0..*', {
    inverse: 'hasSubEncounter',
    characteristics: ['transitive'],
    description: 'A smaller encounter within a larger one, e.g. a ward stay within an admission.',
  }),

  // clinical facts
  rel('k-condition', 'conditionOf', 'k-patient', '1', { inverse: 'hasCondition', characteristics: ['functional'] }),
  rel('k-condition', 'diagnosedDuring', 'k-encounter', '0..1'),
  rel('k-observation', 'observationOf', 'k-patient', '1', { inverse: 'hasObservation', characteristics: ['functional'] }),
  rel('k-observation', 'recordedDuring', 'k-encounter', '0..1'),
  rel('k-observation', 'performedBy', 'k-practitioner', '0..1'),
  rel('k-procedure', 'performedOn', 'k-patient', '1', { characteristics: ['functional'] }),
  rel('k-procedure', 'performedBy', 'k-practitioner', '1..*'),
  rel('k-procedure', 'treats', 'k-condition', '0..*'),
  rel('k-patient', 'hasAllergy', 'k-allergy', '0..*', {
    inverse: 'allergyOf',
    characteristics: ['inverseFunctional'],
    description: 'Each recorded allergy belongs to exactly one patient.',
  }),
  rel('k-allergy', 'causedBy', 'k-medication', '0..1'),

  // medication
  rel('k-medrequest', 'prescribes', 'k-medication', '1', { characteristics: ['functional'] }),
  rel('k-medrequest', 'prescribedFor', 'k-patient', '1', { inverse: 'hasPrescription', characteristics: ['functional'] }),
  rel('k-medrequest', 'requestedBy', 'k-physician', '1'),
  rel('k-medrequest', 'treats', 'k-condition', '0..*'),
  rel('k-medication', 'interactsWith', 'k-medication', '0..*', {
    characteristics: ['symmetric', 'irreflexive'],
    description: 'Two medications that should not be taken together without review.',
    annotations: [an('skos:example', 'warfarin interactsWith aspirin', 'en')],
  }),

  // people and organizations
  rel('k-patient', 'hasCareProvider', 'k-practitioner', '0..*', { description: 'A practitioner involved in the patient’s care.', declaredDomain: 'k-person' }),
  // a property chain: a patient received care from whoever provided one of their encounters
  rel('k-patient', 'receivedCareFrom', 'k-org', '0..*', {
    description: 'An organization that provided one of the patient’s encounters.',
    chains: [['hasEncounter', 'providedBy']],
  }),
  rel('k-patient', 'hasPrimaryPhysician', 'k-physician', '0..1', { characteristics: ['functional'], superProperty: 'hasCareProvider' }),
  rel('k-patient', 'emergencyContact', 'k-person', '0..*'),
  rel('k-patient', 'coveredBy', 'k-coverage', '0..*', { inverse: 'covers' }),
  rel('k-coverage', 'issuedBy', 'k-insurer', '1', { characteristics: ['functional'] }),
  rel('k-practitioner', 'supervises', 'k-practitioner', '0..*', {
    inverse: 'supervisedBy',
    characteristics: ['asymmetric', 'irreflexive'],
    description: 'Clinical supervision: if A supervises B, B does not supervise A.',
  }),
  rel('k-practitioner', 'worksIn', 'k-department', '1..*', { inverse: 'staffedBy' }),
  rel('k-department', 'departmentOf', 'k-hospital', '1', { inverse: 'hasDepartment', characteristics: ['functional'] }),
  rel('k-department', 'locatedIn', 'k-location', '0..*'),
  rel('k-org', 'operates', 'k-location', '0..*', { inverse: 'operatedBy' }),
  rel('k-location', 'partOf', 'k-location', '0..*', {
    inverse: 'hasPart',
    characteristics: ['transitive'],
    description: 'A room is part of a ward, which is part of a building; parts of parts are parts.',
  }),

  // individuals
  ins('ki-stmarys', 'k-hospital'),
  ins('ki-cardio', 'k-department'),
  ins('ki-mainbldg', 'k-building'),
  ins('ki-cardward', 'k-ward'),
  ins('ki-okoye', 'k-physician'),
  ins('ki-maria', 'k-patient'),
  ins('ki-hf', 'k-condition'),
  ins('ki-adm', 'k-inpatient'),
  ins('ki-warfarin', 'k-medication'),
  ins('ki-aspirin', 'k-medication'),
  fact('ki-cardio', 'departmentOf', 'ki-stmarys'),
  fact('ki-okoye', 'worksIn', 'ki-cardio'),
  fact('ki-maria', 'hasPrimaryPhysician', 'ki-okoye'),
  fact('ki-hf', 'conditionOf', 'ki-maria'),
  fact('ki-adm', 'encounterFor', 'ki-maria'),
  fact('ki-adm', 'attendedBy', 'ki-okoye'),
  fact('ki-adm', 'providedBy', 'ki-stmarys'),
  fact('ki-adm', 'takesPlaceAt', 'ki-cardward'),
  fact('ki-cardward', 'partOf', 'ki-mainbldg'),
  fact('ki-warfarin', 'interactsWith', 'ki-aspirin'),
]

export const CLINICAL_MODEL: SavedModel = {
  version: 1,
  meta: {
    name: 'Clinical Care',
    baseIri: 'https://example.org/clinical',
    prefix: 'care',
    version: '1.0.0',
    distinctIndividuals: true,
    annotations: [
      an('dcterms:creator', 'Clinical Informatics'),
      an('dcterms:description', 'Patients, practitioners, care settings, encounters, clinical findings and medication.', 'en'),
      an('dcterms:license', 'https://creativecommons.org/licenses/by/4.0/'),
      an('skos:editorialNote', 'Sample ontology for the Ontology Modeler; not for clinical use.', 'en'),
    ],
    customAnnotationProperties: [
      ...DEFAULT_CUSTOM_PROPERTIES,
      { id: CODE_SYSTEM, localName: 'codeSystem', label: 'Code system', description: 'Terminology the codes in this property come from', kind: 'iri' },
    ],
    defaultCustomPropertiesAdded: true,
    annotationTemplate: {
      ontology: ['dcterms:creator', 'dcterms:license'],
      class: ['skos:altLabel', 'ap-steward'],
      dataProperty: ['skos:example', 'ap-pii'],
    },
  },
  nodes,
  edges,
}
