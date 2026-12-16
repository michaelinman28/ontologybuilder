import type { AppEdge, AppNode, ClassData, ClassNodeT, DataProperty, EdgeData, EnumNodeT, IndividualNodeT, OntologyMeta, Range } from '../types'
import { toLocalName } from './names'

export const isEnumRange = (r: Range): r is `enum:${string}` => r.startsWith('enum:')
export const enumIdOf = (r: `enum:${string}`) => r.slice(5)

export const isClass = (n: AppNode): n is ClassNodeT => n.type === 'class'
export const isEnum = (n: AppNode): n is EnumNodeT => n.type === 'enum'
export const isIndividual = (n: AppNode): n is IndividualNodeT => n.type === 'individual'

/** An individual's IRI local name: its name made IRI-safe, keeping the case of its first letter. */
export const individualLocalName = (label: string) => toLocalName(label, /^[A-Z]/.test(label.trim()))

/** The classes an individual is directly an instance of. */
export function typesOf(id: string, nodes: AppNode[], edges: AppEdge[]): ClassNodeT[] {
  return edges
    .filter((e) => e.data?.kind === 'instanceOf' && e.source === id)
    .map((e) => nodes.find((n) => n.id === e.target))
    .filter((n): n is ClassNodeT => !!n && isClass(n))
}

/** The individuals directly typed by a class. */
export function membersOf(classId: string, nodes: AppNode[], edges: AppEdge[]): IndividualNodeT[] {
  const ids = new Set(edges.filter((e) => e.data?.kind === 'instanceOf' && e.target === classId).map((e) => e.source))
  return nodes.filter((n): n is IndividualNodeT => isIndividual(n) && ids.has(n.id))
}

/** Direct superclasses of a class (via subClassOf links). */
export function superclassesOf(id: string, nodes: AppNode[], edges: AppEdge[]): ClassNodeT[] {
  return edges
    .filter((e) => e.data?.kind === 'subClassOf' && e.source === id)
    .map((e) => nodes.find((n) => n.id === e.target))
    .filter((n): n is ClassNodeT => !!n && isClass(n))
}

/** The key property of a class, searching up the hierarchy (first key found wins). */
export function findKey(
  cls: ClassNodeT,
  nodes: AppNode[],
  edges: AppEdge[],
  seen = new Set<string>(),
): DataProperty | undefined {
  if (seen.has(cls.id)) return undefined
  seen.add(cls.id)
  const own = cls.data.dataProperties.find((p) => p.key && p.name.trim())
  if (own) return own
  for (const sup of superclassesOf(cls.id, nodes, edges)) {
    const k = findKey(sup, nodes, edges, seen)
    if (k) return k
  }
  return undefined
}

/** The pair of handles (t/r/b/l) that gives the shortest link between two nodes. */
export function bestHandles(a: AppNode, b: AppNode): { sourceHandle: string; targetHandle: string } {
  const centre = (n: AppNode) => ({
    x: n.position.x + (n.measured?.width ?? 190) / 2,
    y: n.position.y + (n.measured?.height ?? 80) / 2,
  })
  const ca = centre(a)
  const cb = centre(b)
  const dx = cb.x - ca.x
  const dy = cb.y - ca.y
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? { sourceHandle: 'r', targetHandle: 'l' } : { sourceHandle: 'l', targetHandle: 'r' }
  return dy > 0 ? { sourceHandle: 'b', targetHandle: 't' } : { sourceHandle: 't', targetHandle: 'b' }
}

/**
 * Default name of an object property: source class + verb + target class, in camelCase —
 * Balance → Source gives balanceHasSource; a link from a class to itself, productRelatedToProduct.
 */
export const autoPropName = (sourceLabel: string, targetLabel: string, self = sourceLabel === targetLabel) =>
  toLocalName(`${sourceLabel} ${self ? 'related to' : 'has'} ${targetLabel}`, false)

/**
 * Keep only what belongs to an ontology. Models saved by earlier versions of the app could hold a business layer
 * (Actor, Process, … elements and their relations) and API settings (REST resources, read-only, default values,
 * value limits and patterns, embedding in payloads, server URL, abstract classes); those are dropped here.
 */
export function ontologyOnly(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): { meta: OntologyMeta; nodes: AppNode[]; edges: AppEdge[] } {
  const { serverUrl: _s, ...cleanMeta } = meta as OntologyMeta & { serverUrl?: unknown }
  const kept = nodes.filter((n) => n.type === 'class' || n.type === 'enum' || n.type === 'individual')
  const ids = new Set(kept.map((n) => n.id))
  const prop = ({ id, name, range, required, multiple, key, superProperty, equivalentProperty, facets, disjointWith, description, annotations }: DataProperty): DataProperty => ({
    id, name, range, required, multiple,
    ...(key ? { key } : {}),
    ...(superProperty ? { superProperty } : {}),
    ...(equivalentProperty ? { equivalentProperty } : {}),
    ...(facets ? { facets } : {}),
    ...(disjointWith?.length ? { disjointWith } : {}),
    ...(description ? { description } : {}),
    ...(annotations ? { annotations } : {}),
  })
  return {
    meta: cleanMeta,
    nodes: kept.map((n) => {
      if (n.type !== 'class') return n
      const { api: _a, abstract: _ab, ...data } = n.data as ClassData & { api?: unknown; abstract?: unknown }
      return { ...n, data: { ...data, dataProperties: data.dataProperties.map(prop) } }
    }),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target) && !!e.data && ['objectProperty', 'subClassOf', 'instanceOf', 'assertion'].includes(e.data.kind))
      .map((e) => {
        const { composition: _c, ...data } = e.data as EdgeData & { composition?: unknown }
        return { ...e, data }
      }),
  }
}
