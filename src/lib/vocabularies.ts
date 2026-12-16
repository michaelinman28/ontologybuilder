import type { Vocabulary, VocabularyTerm, XsdType } from '../types'

/**
 * Well-known vocabularies, with a short list of their most used terms each, so the browser works offline. Any other
 * vocabulary is read from a file (vocabularyFromRdf).
 */
export type CatalogEntry = Required<Pick<Vocabulary, 'prefix' | 'namespace' | 'title'>> & {
  ontology?: string
  about: string
  terms: VocabularyTerm[]
}

const C = (local: string, label?: string): VocabularyTerm => ({ local, kind: 'class', ...(label ? { label } : {}) })
const O = (local: string, label?: string): VocabularyTerm => ({ local, kind: 'objectProperty', ...(label ? { label } : {}) })
const D = (local: string, range: XsdType = 'string'): VocabularyTerm => ({ local, kind: 'dataProperty', range })

export const CATALOG: CatalogEntry[] = [
  {
    prefix: 'foaf',
    namespace: 'http://xmlns.com/foaf/0.1/',
    ontology: 'http://xmlns.com/foaf/0.1/',
    title: 'FOAF',
    about: 'People, organisations and groups, and the documents and accounts they have.',
    terms: [
      C('Agent'), C('Person'), C('Organization'), C('Group'), C('Document'), C('Image'), C('OnlineAccount'), C('Project'),
      O('knows', 'a person this person knows'), O('member', 'a member of the group'), O('made', 'something this agent made'),
      O('maker', 'an agent that made this'), O('homepage'), O('account'), O('topic'), O('primaryTopic'), O('depiction'),
      D('name'), D('givenName'), D('familyName'), D('nick'), D('title'), D('age', 'integer'), D('mbox_sha1sum'),
    ],
  },
  {
    prefix: 'schema',
    namespace: 'https://schema.org/',
    title: 'schema.org',
    about: 'The vocabulary search engines read: people, organisations, places, products, events, creative works.',
    terms: [
      C('Thing'), C('Person'), C('Organization'), C('Place'), C('PostalAddress'), C('Event'), C('Product'), C('Offer'), C('Order'),
      C('CreativeWork'), C('MedicalCondition'), C('MedicalOrganization'), C('Hospital'),
      O('address'), O('worksFor'), O('memberOf'), O('location'), O('offers'), O('author'), O('knows'), O('parentOrganization'),
      O('brand'), O('itemOffered'),
      D('name'), D('description'), D('identifier'), D('email'), D('telephone'), D('url', 'anyURI'), D('birthDate', 'date'),
      D('givenName'), D('familyName'), D('startDate', 'dateTime'), D('endDate', 'dateTime'), D('price', 'decimal'), D('sku'),
    ],
  },
  {
    prefix: 'prov',
    namespace: 'http://www.w3.org/ns/prov#',
    ontology: 'http://www.w3.org/ns/prov-o',
    title: 'PROV-O',
    about: 'Provenance: which activities used and made which things, and who was responsible.',
    terms: [
      C('Entity'), C('Activity'), C('Agent'), C('Person'), C('Organization'), C('SoftwareAgent'), C('Plan'),
      O('wasGeneratedBy'), O('used'), O('wasAssociatedWith'), O('wasAttributedTo'), O('wasDerivedFrom'), O('actedOnBehalfOf'),
      O('wasInformedBy'),
      D('startedAtTime', 'dateTime'), D('endedAtTime', 'dateTime'), D('generatedAtTime', 'dateTime'),
    ],
  },
  {
    prefix: 'skos',
    namespace: 'http://www.w3.org/2004/02/skos/core#',
    ontology: 'http://www.w3.org/2004/02/skos/core',
    title: 'SKOS',
    about: 'Concept schemes: thesauri, code lists and taxonomies, with broader and narrower concepts.',
    terms: [
      C('Concept'), C('ConceptScheme'), C('Collection'),
      O('broader'), O('narrower'), O('related'), O('inScheme'), O('hasTopConcept'), O('exactMatch'), O('closeMatch'),
      D('notation'),
    ],
  },
  {
    prefix: 'time',
    namespace: 'http://www.w3.org/2006/time#',
    ontology: 'http://www.w3.org/2006/time',
    title: 'OWL-Time',
    about: 'Instants and intervals, and how they are ordered.',
    terms: [
      C('TemporalEntity'), C('Instant'), C('Interval'), C('ProperInterval'),
      O('hasBeginning'), O('hasEnd'), O('before'), O('after'), O('intervalBefore'), O('intervalDuring'),
      D('inXSDDateTimeStamp', 'dateTime'), D('inXSDDate', 'date'),
    ],
  },
  {
    prefix: 'org',
    namespace: 'http://www.w3.org/ns/org#',
    ontology: 'http://www.w3.org/ns/org',
    title: 'W3C Organization',
    about: 'Organisations, their units, sites, posts and memberships.',
    terms: [
      C('Organization'), C('FormalOrganization'), C('OrganizationalUnit'), C('Site'), C('Membership'), C('Role'), C('Post'),
      O('memberOf'), O('hasMember'), O('subOrganizationOf'), O('hasSubOrganization'), O('hasSite'), O('headOf'), O('reportsTo'),
      O('role'), O('organization'), O('member'),
      D('identifier'),
    ],
  },
]

/** schema.org is written with http and https alike */
const sameNs = (a: string, b: string) => a === b || a.replace(/^https?:/, '') === b.replace(/^https?:/, '')

export const catalogEntry = (namespace: string) => CATALOG.find((c) => sameNs(c.namespace, namespace))

/** A vocabulary to add to the model from the catalog (imported when it has an ontology to import). */
export function fromCatalog(c: CatalogEntry): Vocabulary {
  return { prefix: c.prefix, namespace: c.namespace, title: c.title, ...(c.ontology ? { ontology: c.ontology, imported: true } : {}) }
}

/** The terms a vocabulary offers: read from its file, else the catalog's list. */
export const termsOf = (v: Vocabulary): VocabularyTerm[] => v.terms ?? catalogEntry(v.namespace)?.terms ?? []

/** A prefix not used yet: the wanted one, else wanted2, wanted3… */
export function freePrefix(wanted: string, taken: string[]): string {
  const base = wanted.replace(/[^A-Za-z0-9_-]/g, '').replace(/^[^A-Za-z]+/, '') || 'ns'
  if (!taken.includes(base)) return base
  for (let i = 2; ; i++) if (!taken.includes(`${base}${i}`)) return `${base}${i}`
}

/** prefixes the export always declares */
export const RESERVED_PREFIXES = ['owl', 'rdf', 'rdfs', 'xsd', 'skos', 'dcterms', 'sh', 'shapes']
