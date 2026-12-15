import type {
  CustomAnnotationProperty,
  Annotation,
  AnnotationKind,
  AnnotationTemplate,
  AppEdge,
  AppNode,
  ElementType,
  OntologyMeta,
} from '../types'
import { toLocalName } from './names'

/** A resolved annotation property: built-in or custom. */
export type AnnotationPropertyInfo = {
  /** what Annotation.property stores: the CURIE for built-ins, the id for customs */
  key: string
  /** CURIE used in exports, e.g. "skos:altLabel" or "ord:dataSteward" */
  curie: string
  label: string
  description: string
  kind: AnnotationKind
  datatype?: string
  group: string
  custom: boolean
}

type BuiltIn = Omit<AnnotationPropertyInfo, 'key' | 'custom'>

const b = (curie: string, label: string, kind: AnnotationKind, group: string, description: string, datatype?: string): BuiltIn => ({
  curie,
  label,
  kind,
  group,
  description,
  datatype,
})

export const BUILTIN_ANNOTATION_PROPERTIES: BuiltIn[] = [
  b('rdfs:label', 'Label', 'text', 'RDFS', 'Human-readable name (usually per language)'),
  b('rdfs:comment', 'Comment', 'text', 'RDFS', 'Free-text description'),
  b('rdfs:seeAlso', 'See also', 'iri', 'RDFS', 'Link to a related resource'),
  b('rdfs:isDefinedBy', 'Defined by', 'iri', 'RDFS', 'Where this term is defined'),
  b('skos:prefLabel', 'Preferred label', 'text', 'SKOS', 'The preferred name, one per language'),
  b('skos:altLabel', 'Synonym / alias', 'text', 'SKOS', 'Alternative name, alias or synonym'),
  b('skos:hiddenLabel', 'Hidden label', 'text', 'SKOS', 'Misspellings or codes, for search only'),
  b('skos:definition', 'Definition', 'text', 'SKOS', 'Formal definition (the Definition field also exports as this)'),
  b('skos:example', 'Example', 'text', 'SKOS', 'An example value or instance'),
  b('skos:scopeNote', 'Scope note', 'text', 'SKOS', 'What is and is not included'),
  b('skos:editorialNote', 'Editorial note', 'text', 'SKOS', 'Note for modelers'),
  b('skos:changeNote', 'Change note', 'text', 'SKOS', 'What changed'),
  b('skos:historyNote', 'History note', 'text', 'SKOS', 'Past meaning or use'),
  b('owl:versionInfo', 'Version info', 'text', 'OWL', 'Version of this element'),
  b('owl:deprecated', 'Deprecated', 'typed', 'OWL', 'Retired; should no longer be used', 'xsd:boolean'),
  b('owl:priorVersion', 'Prior version', 'iri', 'OWL', 'IRI of the previous version'),
  b('dcterms:title', 'Title', 'text', 'Dublin Core', 'Formal title'),
  b('dcterms:description', 'Description', 'text', 'Dublin Core', 'Account of the resource'),
  b('dcterms:creator', 'Creator', 'text', 'Dublin Core', 'Who created it'),
  b('dcterms:contributor', 'Contributor', 'text', 'Dublin Core', 'Who contributed'),
  b('dcterms:created', 'Created', 'typed', 'Dublin Core', 'Creation date', 'xsd:date'),
  b('dcterms:modified', 'Modified', 'typed', 'Dublin Core', 'Last change date', 'xsd:date'),
  b('dcterms:source', 'Source', 'text', 'Dublin Core', 'Where it comes from (document, system)'),
  b('dcterms:license', 'License', 'iri', 'Dublin Core', 'License IRI'),
]

/** Used when the model has no template of its own. */
export const DEFAULT_TEMPLATE: AnnotationTemplate = {
  ontology: ['dcterms:creator', 'dcterms:license'],
  class: ['skos:altLabel', 'skos:example'],
  dataProperty: ['skos:example'],
  enum: [],
  objectProperty: [],
  subClassOf: [],
}

export const ELEMENT_TYPE_LABELS: Record<ElementType, string> = {
  ontology: 'Model',
  class: 'Classes',
  dataProperty: 'Data properties',
  objectProperty: 'Object properties',
  subClassOf: 'Subclass links',
  enum: 'Enumerations',
  individual: 'Individuals',
}

/** All annotation properties available in a model: built-ins then customs. */
export function annotationProperties(meta: OntologyMeta): AnnotationPropertyInfo[] {
  const p = meta.prefix || 'ex'
  return [
    ...BUILTIN_ANNOTATION_PROPERTIES.map((x) => ({ ...x, key: x.curie, custom: false })),
    ...(meta.customAnnotationProperties ?? []).map((c) => ({
      key: c.id,
      curie: `${p}:${toLocalName(c.localName || c.label, false)}`,
      label: c.label || c.localName,
      description: c.description,
      kind: c.kind,
      datatype: c.kind === 'typed' ? c.datatype || 'xsd:string' : undefined,
      group: 'Custom',
      custom: true,
    })),
  ]
}

export function propertyInfo(meta: OntologyMeta, key: string): AnnotationPropertyInfo | undefined {
  return annotationProperties(meta).find((x) => x.key === key)
}

export const templateFor = (meta: OntologyMeta, type: ElementType): string[] =>
  (meta.annotationTemplate ?? DEFAULT_TEMPLATE)[type] ?? []

/** Annotations that will be exported: known property, non-empty value. */
export const usable = (meta: OntologyMeta, anns: Annotation[] | undefined) =>
  (anns ?? []).filter((a) => a.value.trim() && propertyInfo(meta, a.property))

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')

/** Turtle object for an annotation value. */
export function turtleValue(info: AnnotationPropertyInfo, a: Annotation): string {
  const v = a.value.trim()
  if (info.kind === 'iri') {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) || v.startsWith('urn:')) return `<${v}>`
    if (/^[A-Za-z][\w-]*:[\w-]+$/.test(v)) return v // CURIE
    return `"${esc(v)}"^^xsd:anyURI`
  }
  if (info.kind === 'typed') return `"${esc(v)}"^^${info.datatype ?? 'xsd:string'}`
  return a.lang ? `"${esc(v)}"@${a.lang}` : `"${esc(v)}"`
}

/** Name to show on the canvas in the chosen display language, falling back to the model name. */
export function displayLabel(name: string, anns: Annotation[] | undefined, lang: string | undefined): string {
  if (!lang) return name
  const pick = (prop: string) => anns?.find((a) => a.property === prop && a.lang === lang && a.value.trim())?.value
  return pick('skos:prefLabel') ?? pick('rdfs:label') ?? name
}

/** Every element's annotations, for language lists and search. */
export function allAnnotations(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): Annotation[] {
  const out: Annotation[] = [...(meta.annotations ?? [])]
  for (const n of nodes) {
    out.push(...(n.data.annotations ?? []))
    if (n.type === 'class') for (const p of n.data.dataProperties) out.push(...(p.annotations ?? []))
  }
  for (const e of edges) out.push(...(e.data?.annotations ?? []))
  return out
}

export const languagesUsed = (meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]) =>
  [...new Set(allAnnotations(meta, nodes, edges).map((a) => a.lang?.trim()).filter((l): l is string => !!l))].sort()

export const isDeprecated = (anns: Annotation[] | undefined) =>
  !!anns?.some((a) => a.property === 'owl:deprecated' && a.value.trim().toLowerCase() === 'true')

/**
 * Custom annotation properties every model starts with (common data-governance fields that have no
 * standard RDFS/SKOS/OWL/Dublin Core equivalent). "alias" is not here: it is the built-in skos:altLabel.
 */
export const DEFAULT_CUSTOM_PROPERTIES: CustomAnnotationProperty[] = [
  { id: 'ap-steward', localName: 'dataSteward', label: 'Data steward', description: 'Team or person accountable for this data', kind: 'text' },
  { id: 'ap-pii', localName: 'piiClassification', label: 'PII classification', description: 'none, personal or sensitive', kind: 'text' },
  { id: 'ap-abbreviation', localName: 'abbreviation', label: 'Abbreviation', description: 'Short form of the name, e.g. SKU', kind: 'text' },
  { id: 'ap-legacy-alias', localName: 'legacyAlias', label: 'Legacy alias', description: 'Name used in an older system or model', kind: 'text' },
]

/** Adds the standard custom properties a model doesn't have yet (matched by id or name); only once per model. */
export function withDefaultCustomProperties(meta: OntologyMeta): OntologyMeta {
  if (meta.defaultCustomPropertiesAdded) return meta
  const existing = meta.customAnnotationProperties ?? []
  const names = new Set(existing.map((c) => toLocalName(c.localName || c.label, false).toLowerCase()))
  const ids = new Set(existing.map((c) => c.id))
  const missing = DEFAULT_CUSTOM_PROPERTIES.filter((d) => !ids.has(d.id) && !names.has(d.localName.toLowerCase()))
  return { ...meta, customAnnotationProperties: [...existing, ...missing], defaultCustomPropertiesAdded: true }
}
