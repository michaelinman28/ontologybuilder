import type { Edge, Node } from '@xyflow/react'

// ---------- Annotations ----------

/** text = literal with optional language; iri = a link; typed = literal with a datatype (date, boolean, …) */
export type AnnotationKind = 'text' | 'iri' | 'typed'

export type Annotation = {
  id: string
  /** a built-in CURIE such as "skos:altLabel", or the id of a custom annotation property ("ap-…") */
  property: string
  value: string
  lang?: string
}

/** The kinds of model element an annotation can sit on (used by templates and property definitions). */
export const ELEMENT_TYPES = [
  'ontology',
  'class',
  'dataProperty',
  'objectProperty',
  'subClassOf',
  'enum',
  'individual',
] as const
export type ElementType = (typeof ELEMENT_TYPES)[number]

/** A user-defined annotation property, e.g. dataSteward. Emitted as <prefix>:<localName>. */
export type CustomAnnotationProperty = {
  id: string
  localName: string
  label: string
  description: string
  kind: AnnotationKind
  /** xsd datatype for kind "typed" */
  datatype?: string
}

/** Which annotation properties are shown by default (as empty rows) on each element type. */
export type AnnotationTemplate = Partial<Record<ElementType, string[]>>

// ---------- Ontology ----------

export const XSD_TYPES = ['string', 'integer', 'decimal', 'boolean', 'date', 'dateTime', 'anyURI'] as const
export type XsdType = (typeof XSD_TYPES)[number]

/** A data property's range is an XSD type or a reference to an Enumeration node: `enum:<nodeId>`. */
export type Range = XsdType | `enum:${string}`

export type DataProperty = {
  id: string
  name: string
  range: Range
  /** min cardinality 1 */
  required: boolean
  /** allows more than one value (otherwise max cardinality 1) */
  multiple: boolean
  /** identifies an instance (owl:hasKey) */
  key?: boolean
  /** name of the data property this one specialises (rdfs:subPropertyOf) */
  superProperty?: string
  /** name of a data property with exactly the same meaning (owl:equivalentProperty) */
  equivalentProperty?: string
  description?: string
  annotations?: Annotation[]
  /** limits on the values (an OWL datatype restriction, SHACL sh:minInclusive …) */
  facets?: Facets
  /** names of data properties no value can share with this one (owl:propertyDisjointWith) */
  disjointWith?: string[]
}

/**
 * Limits on a data property's values (XSD facets). Bounds are written in the property's type (numbers, dates);
 * lengths and the pattern apply to text.
 */
export type Facets = {
  minInclusive?: string
  maxInclusive?: string
  minExclusive?: string
  maxExclusive?: string
  minLength?: number
  maxLength?: number
  length?: number
  /** a regular expression the whole value must match (XSD pattern) */
  pattern?: string
}
export const FACET_KEYS = ['minInclusive', 'maxInclusive', 'minExclusive', 'maxExclusive', 'minLength', 'maxLength', 'length', 'pattern'] as const
export type FacetKey = (typeof FACET_KEYS)[number]

/**
 * A class axiom written as a Manchester-syntax class expression, for what the restriction rows can't say (nesting,
 * not / or, one-of, inverse properties …): "SubClassOf: hasCondition some (Condition and not MildCondition)".
 */
export type ClassAxiom = {
  id: string
  kind: 'subClassOf' | 'equivalentTo'
  /** the class expression, in Manchester syntax, using the model's names */
  text: string
}

/**
 * A class restriction (an OWL property restriction on the class):
 *   some    — at least one value of the property is a <filler>      (owl:someValuesFrom)
 *   only    — every value of the property is a <filler>             (owl:allValuesFrom)
 *   value   — the property has this exact value (data properties)   (owl:hasValue)
 *   min / max / exactly — how many values (of <filler>, if given)   (owl:[min|max|]QualifiedCardinality)
 */
export const QUANTIFIERS = ['some', 'only', 'value', 'min', 'max', 'exactly'] as const
export type Quantifier = (typeof QUANTIFIERS)[number]

export type Restriction = {
  id: string
  /** an object property (link name or inverse name) or a data property, by name */
  property: string
  propertyKind: 'object' | 'data'
  quantifier: Quantifier
  /** object: a class node id (an individual id for "value"); data: an XSD type or enum:<id>; '' = anything (owl:Thing / rdfs:Literal) */
  filler: string
  /** for min / max / exactly */
  count?: number
  /** for value: the literal */
  value?: string
  /** object properties: a class expression instead of a named class as the filler (not / or / and / a nested restriction) */
  fillerExpr?: FillerExpr
  /** part of the class's definition (owl:equivalentClass) rather than only a necessary condition */
  defining?: boolean
}

/**
 * A class expression used as a restriction's filler:
 *   not C          — anything that isn't a C                (owl:complementOf)
 *   C1 or C2 …     — anything that is at least one of them   (owl:unionOf)
 *   C1 and C2 …    — anything that is all of them            (owl:intersectionOf)
 *   p some/only C, p value i — a nested restriction          (owl:Restriction)
 */
export type FillerExpr =
  | { op: 'not' | 'or' | 'and'; classes: string[] }
  | { op: 'nested'; property: string; quantifier: 'some' | 'only' | 'value'; target: string }

export type ClassData = {
  label: string
  description: string
  dataProperties: DataProperty[]
  /** necessary conditions and (when defining) the class's definition */
  restrictions?: Restriction[]
  annotations?: Annotation[]
  /** classes that share no members with this one (kept symmetric: both sides list each other) */
  disjointWith?: string[]
  /** no member belongs to two of this class's direct subclasses ({disjoint} in UML) */
  disjointSubclasses?: boolean
  /** every member belongs to at least one direct subclass ({complete} in UML) */
  completeSubclasses?: boolean
  /** its members are exactly its individuals, no others (owl:oneOf) */
  enumerated?: boolean
  /** further superclasses and definitions written as class expressions (Manchester syntax) */
  axioms?: ClassAxiom[]
}

/** A data property value of an individual: "birthDate 1984-03-02". */
export type PropertyValue = {
  id: string
  /** a data property, by name */
  property: string
  value: string
  /** language of a string value */
  lang?: string
}

/** A named individual (an instance): its classes come from "instance of" links, its relations from assertion links. */
export type IndividualData = {
  label: string
  description: string
  values: PropertyValue[]
  annotations?: Annotation[]
  /** individuals that are the same thing under another name (owl:sameAs, kept symmetric) */
  sameAs?: string[]
  /** individuals that are certainly not this one (owl:differentFrom, kept symmetric) */
  differentFrom?: string[]
  /** memberships given as a class expression: "hasCondition some SevereCondition" (rdf:type a restriction) */
  typeRestrictions?: Restriction[]
  /** facts that are known to be false (owl:NegativePropertyAssertion) */
  negatives?: NegativeFact[]
}

/** "MariaOkafor is not allergyOf …", "… does not have bloodType AB-". */
export type NegativeFact = {
  id: string
  property: string
  kind: 'object' | 'data'
  /** object: an individual id */
  target?: string
  /** data: the value */
  value?: string
}

export type EnumData = {
  label: string
  description: string
  values: string[]
  annotations?: Annotation[]
}

export const ENUM_COLOR = '#0d9488'
export const INDIVIDUAL_COLOR = '#c2410c'


// ---------- Graph ----------

export type ClassNodeT = Node<ClassData, 'class'>
export type EnumNodeT = Node<EnumData, 'enum'>
export type IndividualNodeT = Node<IndividualData, 'individual'>
export type AppNode = ClassNodeT | EnumNodeT | IndividualNodeT

/**
 * objectProperty and subClassOf join two classes; instanceOf joins an individual to one of its classes (rdf:type);
 * assertion joins two individuals by an object property (label = the property's name).
 */
export type EdgeKind = 'objectProperty' | 'subClassOf' | 'instanceOf' | 'assertion'

export const CARDINALITIES = ['0..1', '1', '0..*', '1..*'] as const
export type Cardinality = (typeof CARDINALITIES)[number]

export type EdgeData = {
  kind: EdgeKind
  label: string
  cardinality: Cardinality
  inverse: string
  description: string
  annotations?: Annotation[]
  /** OWL property characteristics (object properties only) */
  characteristics?: Characteristic[]
  /** name of the object property this one specialises (rdfs:subPropertyOf) */
  superProperty?: string
  /** name of an object property with exactly the same meaning (owl:equivalentProperty) */
  equivalentProperty?: string
  /** chains of property names that imply this property: hasParent, hasBrother ⇒ hasUncle (owl:propertyChainAxiom) */
  chains?: string[][]
  /** names of object properties that never link the same two things as this one (owl:propertyDisjointWith) */
  disjointWith?: string[]
  /** a class to state as the property's domain instead of the union of its links' classes (rdfs:domain) */
  declaredDomain?: string
  /** a class to state as the property's range instead of the union of its links' targets (rdfs:range) */
  declaredRange?: string
  /** how the link is drawn; unset = the model-wide default */
  lineStyle?: LineStyle
  /** where the label was dragged to, relative to the middle of the line */
  labelOffset?: { x: number; y: number }
  /** how far the middle of the line was pulled: stretches a curve, moves a right-angled line's middle segment */
  bend?: { x: number; y: number }
}

export const LINE_STYLES = ['curved', 'step', 'straight'] as const
export type LineStyle = (typeof LINE_STYLES)[number]
export const LINE_STYLE_LABEL: Record<LineStyle, string> = { step: 'Right-angled', curved: 'Curved', straight: 'Straight' }

export const CHARACTERISTICS = [
  'functional',
  'inverseFunctional',
  'transitive',
  'symmetric',
  'asymmetric',
  'reflexive',
  'irreflexive',
] as const
export type Characteristic = (typeof CHARACTERISTICS)[number]

export type AppEdge = Edge<EdgeData, 'labeled'>

/** A term in an outside vocabulary, as the vocabulary browser lists it. */
export type VocabularyTerm = {
  /** local name in the vocabulary's namespace */
  local: string
  kind: 'class' | 'objectProperty' | 'dataProperty'
  label?: string
  comment?: string
  /** a data property's value type */
  range?: XsdType
}

/**
 * An outside vocabulary whose terms the model uses (FOAF, schema.org, …). A class or property named prefix:local
 * with this prefix is that vocabulary's term.
 */
export type Vocabulary = {
  prefix: string
  /** the terms' namespace, e.g. http://xmlns.com/foaf/0.1/ */
  namespace: string
  title?: string
  /** the ontology's IRI, for owl:imports */
  ontology?: string
  /** write owl:imports for it */
  imported?: boolean
  /** terms read from a file (built-in vocabularies list theirs in the catalog) */
  terms?: VocabularyTerm[]
}

export type OntologyMeta = {
  name: string
  baseIri: string
  prefix: string
  /** ontology version (owl:versionInfo) */
  version?: string
  annotations?: Annotation[]
  customAnnotationProperties?: CustomAnnotationProperty[]
  /** undefined → the built-in default template */
  annotationTemplate?: AnnotationTemplate
  /** language used for names on the canvas (from rdfs:label / skos:prefLabel); empty = model names */
  displayLang?: string
  /** every individual is a different thing (owl:AllDifferent); otherwise two names may denote the same thing */
  distinctIndividuals?: boolean
  /** set once the standard custom annotation properties were added, so deleting one doesn't bring it back */
  defaultCustomPropertiesAdded?: boolean
  /** outside vocabularies whose terms the model uses */
  vocabularies?: Vocabulary[]
}

export type SavedModel = {
  version: 1
  meta: OntologyMeta
  nodes: AppNode[]
  edges: AppEdge[]
  /** review comments (not part of the ontology: never exported to OWL or SHACL) */
  comments?: CommentThread[]
}

// ---------- comments (review threads) ----------

/** What a comment thread is about: the whole model, an element (class, enumeration, individual, link) or a data property. */
export type CommentTarget =
  | { type: 'model' }
  | { type: 'element'; id: string }
  | { type: 'dataProperty'; classId: string; propertyId: string }

export type Comment = {
  id: string
  author: string
  text: string
  /** ISO time it was written */
  time: string
  /** ISO time of the last edit */
  edited?: string
}

export type CommentThread = {
  id: string
  target: CommentTarget
  /** what it was about when started (shown if the element is deleted later) */
  about: string
  comments: Comment[]
  resolved?: boolean
  resolvedBy?: string
  resolvedAt?: string
}
