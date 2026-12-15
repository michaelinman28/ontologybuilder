import { DataFactory, Parser, Store } from 'n3'
import { Validator, type ValidationResult } from 'shacl-engine'
import type { AppEdge, AppNode, OntologyMeta } from '../types'
import { selfAndAncestors } from './disjoint'
import { individualLocalName, isClass, isIndividual, typesOf } from './model'
import { propKey } from './properties'
import { mapReport, type DataCheck, type ShaclProblem, type ShaclReport } from './reasoner'
import { toShacl } from './shacl'
import { toTurtle } from './turtle'

/**
 * SHACL validation of the model's individuals, in the browser (shacl-engine, SHACL Core).
 *
 * Two things differ from validating the exported files with a full validator:
 *  - shacl-engine looks up rdfs:subClassOf in the shapes graph, not the data graph, so the ontology's subclass
 *    statements are added to the shapes: otherwise a Person shape wouldn't apply to Patients;
 *  - keys are SPARQL constraints in the export; here they are checked directly (SPARQL support would add a large
 *    query engine to the app).
 */

const RDFS_SUBCLASS = 'http://www.w3.org/2000/01/rdf-schema#subClassOf'
export const factory = { ...DataFactory, dataset: () => new Store() }

export const parse = (turtle: string, into = new Store()) => {
  into.addQuads(new Parser().parse(turtle))
  return into
}

const local = (iri: string | undefined) => iri?.replace(/^.*[#/]/, '')

export function toProblem(r: ValidationResult): ShaclProblem {
  const focus = r.focusNode?.term
  const shape = r.shape?.ptr?.term
  const step = r.path?.length === 1 && r.path[0].predicates.length === 1 ? r.path[0] : undefined
  const pathIri = step?.predicates[0].value
  return {
    severity: local(r.severity?.value) ?? 'Violation',
    focusNode: focus?.termType === 'NamedNode' ? focus.value : null,
    path: pathIri ? (step!.start === 'object' ? `^${pathIri}` : pathIri) : null,
    value: r.value?.term ? r.value.term.value : null,
    message: r.message.map((m) => m.value).join(' ') || null,
    shape: shape?.termType === 'NamedNode' ? shape.value : null,
    constraint: local(r.constraintComponent?.value)?.replace('ConstraintComponent', '') ?? null,
  }
}

/** Individuals sharing the values of a class's key (members of subclasses count). */
export function duplicateKeys(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): ShaclProblem[] {
  const ns = `${meta.baseIri.replace(/[#/]+$/, '')}#`
  const out: ShaclProblem[] = []
  const individuals = nodes.filter(isIndividual)
  const classesOf = new Map(individuals.map((i) => [i.id, new Set(typesOf(i.id, nodes, edges).flatMap((c) => [...selfAndAncestors(c.id, edges)]))]))
  for (const c of nodes.filter(isClass)) {
    const keys = c.data.dataProperties.filter((p) => p.key && p.name.trim())
    if (!keys.length) continue
    const seen = new Map<string, AppNode>()
    for (const i of individuals) {
      if (!classesOf.get(i.id)?.has(c.id)) continue
      const vals = keys.map((k) => i.data.values.find((v) => propKey(v.property) === propKey(k.name) && v.value.trim())?.value.trim())
      if (vals.some((v) => v === undefined)) continue // a missing key value is reported by its own rule
      const sig = JSON.stringify(vals)
      const other = seen.get(sig)
      if (!other) {
        seen.set(sig, i)
        continue
      }
      out.push({
        severity: 'Violation',
        focusNode: ns + individualLocalName(i.data.label),
        path: keys.length === 1 ? ns + propKey(keys[0].name) : null,
        value: keys.length === 1 ? vals[0]! : null,
        message: `Another ${c.data.label} has the same ${keys.map((k) => k.name).join(' and ')} (${other.data.label})`,
        shape: null,
        constraint: 'Key',
      })
    }
  }
  return out
}

/** The model's shapes, ready for shacl-engine; `ontology` is the parsed OWL file (its subclass statements are added). */
export function shapesFor(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[], ontology: Store, closed = false): Store {
  const shapes = parse(toShacl(meta, nodes, edges, { restrictions: true, keys: false, closed }))
  // the subclass statements between named classes (see above)
  for (const q of ontology.getQuads(null, RDFS_SUBCLASS, null, null)) if (q.subject.termType === 'NamedNode' && q.object.termType === 'NamedNode') shapes.addQuad(q)
  return shapes
}

/** Validate the model's individuals against the shapes generated from it. */
export async function validateLocally(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): Promise<ShaclReport> {
  const start = performance.now()
  const ontology = toTurtle(meta, nodes, edges)
  const data = parse(ontology)
  const shapes = shapesFor(meta, nodes, edges, data)
  const report = await new Validator(shapes, { factory }).validate({ dataset: data })
  const problems = [...report.results.map(toProblem), ...duplicateKeys(meta, nodes, edges)]
  return { conforms: report.conforms && problems.length === 0, elapsedMs: Math.round(performance.now() - start), problems }
}

/** Validate, and map the problems onto canvas elements. */
export async function checkDataLocally(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[], key: string): Promise<DataCheck> {
  return mapReport(await validateLocally(meta, nodes, edges), key, meta, nodes, edges)
}

