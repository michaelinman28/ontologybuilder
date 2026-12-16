import type { OntologyMeta, Vocabulary } from '../types'
import { toLocalName } from './names'

/**
 * Names and IRIs.
 *
 * The model's own terms get IRIs in its namespace, made from their names (“Blood type” → care:BloodType). A name
 * written as prefix:local, with a prefix declared as an outside vocabulary (foaf:Person, schema:name), is that
 * vocabulary's term: it keeps its IRI, it's drawn greyed, and the export uses it without restating its definition.
 */

/** a prefixed name as Turtle can write it */
const SAFE_LOCAL = /^[A-Za-z_][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*$/
const CURIE = /^\s*([A-Za-z][\w-]*):([^\s:/]\S*)\s*$/

export const ownNamespace = (meta: OntologyMeta) => `${meta.baseIri.replace(/[#/]+$/, '')}#`
export const ownPrefix = (meta: OntologyMeta) => meta.prefix || 'ex'

export type OutsideTerm = { vocabulary: Vocabulary; prefix: string; local: string; iri: string }

/** The vocabulary term a name stands for (“foaf:Person”), or undefined for the model's own terms. */
export function outsideTerm(meta: OntologyMeta, name: string | undefined): OutsideTerm | undefined {
  const m = name ? CURIE.exec(name) : null
  if (!m || m[1] === ownPrefix(meta)) return undefined
  const vocabulary = meta.vocabularies?.find((v) => v.prefix === m[1])
  return vocabulary ? { vocabulary, prefix: m[1], local: m[2], iri: vocabulary.namespace + m[2] } : undefined
}

export const isOutside = (meta: OntologyMeta, name: string | undefined) => !!outsideTerm(meta, name)

/** A name's IRI. `upperFirst`: classes, enumerations (PascalCase) or properties (camelCase). */
export function termIri(meta: OntologyMeta, name: string, upperFirst: boolean): string {
  return outsideTerm(meta, name)?.iri ?? ownNamespace(meta) + toLocalName(name, upperFirst)
}

/** A name as Turtle writes it: a prefixed name, or <iri> when the local part can't be written that way. */
export function termRef(meta: OntologyMeta, name: string, upperFirst: boolean): string {
  const o = outsideTerm(meta, name)
  if (!o) return `${ownPrefix(meta)}:${toLocalName(name, upperFirst)}`
  return SAFE_LOCAL.test(o.local) ? `${o.prefix}:${o.local}` : `<${o.iri}>`
}

/** The name the model uses for an IRI: an outside term's prefix:local, else the local name in the model's namespace. */
export function nameOfIri(meta: OntologyMeta, iri: string): string | undefined {
  const ns = ownNamespace(meta)
  if (iri.startsWith(ns)) return iri.slice(ns.length)
  const v = [...(meta.vocabularies ?? [])].sort((a, b) => b.namespace.length - a.namespace.length).find((x) => iri.startsWith(x.namespace) && iri.length > x.namespace.length)
  return v ? `${v.prefix}:${iri.slice(v.namespace.length)}` : undefined
}

/** @prefix lines for the outside vocabularies (skipping prefixes a document already declares). */
export function vocabularyPrefixes(meta: OntologyMeta, taken: string[] = []): string[] {
  return (meta.vocabularies ?? []).filter((v) => !taken.includes(v.prefix)).map((v) => `@prefix ${v.prefix}: <${v.namespace}> .`)
}

/** The ontologies the model imports (owl:imports). */
export const importsOf = (meta: OntologyMeta) => [...new Set((meta.vocabularies ?? []).filter((v) => v.imported && v.ontology).map((v) => v.ontology!))]
