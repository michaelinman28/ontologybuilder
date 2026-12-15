/** The parts of shacl-engine (https://github.com/rdf-ext/shacl-engine) the app uses; the package has no types. */
declare module 'shacl-engine' {
  import type { DatasetCore, Term } from '@rdfjs/types'

  export type PathStep = { quantifier: string; start: 'subject' | 'object'; end: 'subject' | 'object'; predicates: Term[] }
  /** a node in a graph (grapoi pointer); term is the RDF term */
  export type Pointer = { term: Term }
  export type ValidationResult = {
    focusNode?: Pointer
    path?: PathStep[] | null
    value?: Pointer
    severity?: Term
    message: Term[]
    constraintComponent?: Term
    shape?: { ptr?: Pointer }
  }
  export type ValidationReport = { conforms: boolean; results: ValidationResult[] }

  export class Validator {
    constructor(shapes: DatasetCore, options: { factory: unknown; debug?: boolean; details?: boolean })
    validate(data: { dataset: DatasetCore; terms?: Iterable<Term> }, shapes?: { terms?: Iterable<Term> }): Promise<ValidationReport>
  }
}
