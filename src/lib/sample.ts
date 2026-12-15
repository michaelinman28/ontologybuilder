import type { Annotation, AppEdge, AppNode, EdgeData, SavedModel } from '../types'
import { DEFAULT_CUSTOM_PROPERTIES } from './annotations'

const e = (id: string, source: string, target: string, data: Partial<EdgeData>): AppEdge => ({
  id,
  source,
  target,
  type: 'labeled',
  data: { kind: 'objectProperty', label: '', cardinality: '0..*', inverse: '', description: '', ...data },
})

const an = (id: string, property: string, value: string, lang?: string): Annotation => ({
  id,
  property,
  value,
  ...(lang ? { lang } : {}),
})

const nodes: AppNode[] = [
  {
    id: 'c-party', type: 'class', position: { x: 80, y: 40 },
    data: { label: 'Party', description: 'Any person or organization that buys or supplies products.',
      completeSubclasses: true,
      disjointWith: ['c-order', 'c-product'],
      annotations: [an('a1', 'skos:altLabel', 'Counterparty', 'en'), an('a2', 'ap-steward', 'Customer Data team')],
      dataProperties: [
      { id: 'dp-0', name: 'partyId', range: 'string', required: true, multiple: false, key: true, description: 'Identifies the party' },
      { id: 'dp-1', name: 'name', range: 'string', required: true, multiple: false },
      { id: 'dp-2', name: 'email', range: 'string', required: false, multiple: true,
        annotations: [an('a3', 'ap-pii', 'personal'), an('a4', 'skos:example', 'jane@example.com')] },
    ] },
  },
  {
    id: 'c-customer', type: 'class', position: { x: 80, y: 300 },
    data: { label: 'Customer', description: 'A party that buys products.',
      annotations: [
        an('a5', 'skos:prefLabel', 'Customer', 'en'),
        an('a6', 'skos:prefLabel', 'Client', 'fr'),
        an('a7', 'skos:altLabel', 'Buyer', 'en'),
        an('a8', 'ap-steward', 'Customer Data team'),
      ],
      dataProperties: [
      { id: 'dp-3', name: 'tier', range: 'enum:en-tier', required: true, multiple: false },
      { id: 'dp-4', name: 'since', range: 'date', required: false, multiple: false },
    ] },
  },
  {
    id: 'c-order', type: 'class', position: { x: 440, y: 300 },
    data: { label: 'Order', description: 'A request from a customer to buy products.',
      disjointWith: ['c-party'],
      annotations: [
        an('a9', 'skos:prefLabel', 'Order', 'en'),
        an('a10', 'skos:prefLabel', 'Commande', 'fr'),
        an('a11', 'skos:scopeNote', 'Excludes quotes and returns.', 'en'),
        an('a19', 'ap-legacy-alias', 'SALES_ORDER_HDR'),
      ],
      dataProperties: [
      { id: 'dp-10', name: 'orderNumber', range: 'string', required: true, multiple: false, key: true },
      { id: 'dp-5', name: 'total', range: 'decimal', required: true, multiple: false },
      { id: 'dp-6', name: 'status', range: 'enum:en-status', required: true, multiple: false },
      { id: 'dp-7', name: 'placedAt', range: 'dateTime', required: true, multiple: false },
    ] },
  },
  {
    id: 'c-product', type: 'class', position: { x: 800, y: 300 },
    data: { label: 'Product', description: 'Something that is offered for sale.',
      disjointWith: ['c-party'],
      annotations: [an('a12', 'skos:prefLabel', 'Product', 'en'), an('a13', 'skos:prefLabel', 'Produit', 'fr')],
      dataProperties: [
      { id: 'dp-8', name: 'sku', range: 'string', required: true, multiple: false, key: true,
        annotations: [an('a14', 'skos:example', 'AB-1234'), an('a15', 'skos:altLabel', 'product code', 'en'), an('a20', 'ap-abbreviation', 'SKU')] },
      { id: 'dp-9', name: 'price', range: 'decimal', required: true, multiple: false },
    ] },
  },
  {
    id: 'c-supplier', type: 'class', position: { x: -240, y: 40 },
    data: { label: 'Supplier', description: 'A party that supplies products. A party can be both a supplier and a customer.', dataProperties: [
      { id: 'dp-11', name: 'leadTimeDays', range: 'integer', required: false, multiple: false },
    ] },
  },
  {
    id: 'en-tier', type: 'enum', position: { x: -220, y: 300 },
    data: { label: 'CustomerTier', description: 'Loyalty tier', values: ['bronze', 'silver', 'gold'] },
  },
  {
    id: 'en-status', type: 'enum', position: { x: 440, y: 40 },
    data: { label: 'OrderStatus', description: '', values: ['pending', 'paid', 'shipped', 'cancelled'] },
  },
]

const edges: AppEdge[] = [
  {
    ...e('e-1', 'c-customer', 'c-party', { kind: 'subClassOf', annotations: [an('a16', 'dcterms:source', 'CRM data model v2')] }),
    sourceHandle: 't',
    targetHandle: 'b',
  },
  { ...e('e-2', 'c-customer', 'c-order', { label: 'places', cardinality: '0..*', inverse: 'placedBy', characteristics: ['inverseFunctional'] }), sourceHandle: 'r', targetHandle: 'l' },
  { ...e('e-3', 'c-order', 'c-product', { label: 'contains', cardinality: '1..*' }), sourceHandle: 'r', targetHandle: 'l' },
  {
    ...e('e-7', 'c-product', 'c-product', {
      label: 'compatibleWith',
      cardinality: '0..*',
      characteristics: ['symmetric', 'irreflexive'],
      description: 'Products that work together, e.g. a printer and its cartridges.',
    }),
    sourceHandle: 'r',
    targetHandle: 't',
  },
  { ...e('e-8', 'c-supplier', 'c-party', { kind: 'subClassOf' }), sourceHandle: 'r', targetHandle: 'l' },
]

export const SAMPLE_MODEL: SavedModel = {
  version: 1,
  meta: {
    name: 'Order Domain',
    baseIri: 'https://example.org/order',
    prefix: 'ord',
    version: '0.1.0',
    annotations: [
      an('a17', 'dcterms:creator', 'Data Architecture'),
      an('a18', 'dcterms:license', 'https://creativecommons.org/licenses/by/4.0/'),
    ],
    customAnnotationProperties: DEFAULT_CUSTOM_PROPERTIES,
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
