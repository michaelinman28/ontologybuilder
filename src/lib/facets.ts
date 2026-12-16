import { FACET_KEYS, type FacetKey, type Facets, type XsdType } from '../types'
import { lit } from './literals'

/**
 * Limits on data values (XSD facets): "age is between 0 and 150", "a code is 3 letters", "an email matches …".
 * OWL writes them as a datatype restriction (owl:onDatatype + owl:withRestrictions), SHACL as sh:minInclusive and
 * friends, Manchester syntax as xsd:integer[>= 0, <= 150].
 */

export const FACET_INFO: Record<FacetKey, { label: string; symbol: string; explain: string; kind: 'bound' | 'length' | 'pattern' }> = {
  minInclusive: { label: 'at least', symbol: '>=', explain: 'the smallest value allowed', kind: 'bound' },
  maxInclusive: { label: 'at most', symbol: '<=', explain: 'the largest value allowed', kind: 'bound' },
  minExclusive: { label: 'more than', symbol: '>', explain: 'values must be larger than this', kind: 'bound' },
  maxExclusive: { label: 'less than', symbol: '<', explain: 'values must be smaller than this', kind: 'bound' },
  minLength: { label: 'min length', symbol: 'minLength', explain: 'the fewest characters', kind: 'length' },
  maxLength: { label: 'max length', symbol: 'maxLength', explain: 'the most characters', kind: 'length' },
  length: { label: 'length', symbol: 'length', explain: 'exactly this many characters', kind: 'length' },
  pattern: { label: 'pattern', symbol: 'pattern', explain: 'a regular expression the whole value must match', kind: 'pattern' },
}

/** Manchester's facet symbols → facet keys */
export const FACET_BY_SYMBOL: Record<string, FacetKey> = Object.fromEntries(FACET_KEYS.map((k) => [FACET_INFO[k].symbol, k]))

/** which facets make sense for a type */
export function facetsFor(type: XsdType | 'Literal'): FacetKey[] {
  switch (type) {
    case 'integer':
    case 'decimal':
    case 'date':
    case 'dateTime':
      return ['minInclusive', 'maxInclusive', 'minExclusive', 'maxExclusive']
    case 'string':
    case 'anyURI':
      return ['minLength', 'maxLength', 'length', 'pattern']
    default:
      return []
  }
}

/** the facets that are set, in a fixed order */
export function facetEntries(f: Facets | undefined): [FacetKey, string | number][] {
  if (!f) return []
  return FACET_KEYS.flatMap((k) => {
    const v = f[k]
    if (v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v))) return []
    return [[k, v] as [FacetKey, string | number]]
  })
}

export const hasFacets = (f: Facets | undefined) => facetEntries(f).length > 0

/** a facet's value as a Turtle literal: bounds in the base type, lengths as non-negative integers, patterns as text */
export function facetLiteral(key: FacetKey, value: string | number, base: XsdType | 'Literal'): string {
  const kind = FACET_INFO[key].kind
  if (kind === 'length') return `"${value}"^^xsd:nonNegativeInteger`
  if (kind === 'pattern') return lit(String(value))
  const v = String(value).trim()
  return base === 'Literal' || base === 'string' ? lit(v) : `${lit(v)}^^xsd:${base}`
}

/** an anonymous datatype: the base type with the facets as limits (OWL 2 datatype restriction) */
export function facetDatatype(base: XsdType, f: Facets): string {
  const parts = facetEntries(f).map(([k, v]) => `[ xsd:${k} ${facetLiteral(k, v, base)} ]`)
  return `[ a rdfs:Datatype ; owl:onDatatype xsd:${base} ; owl:withRestrictions ( ${parts.join(' ')} ) ]`
}

/** "[>= 0, <= 150]", as Manchester syntax writes facets */
export function facetText(f: Facets | undefined): string {
  const parts = facetEntries(f).map(([k, v]) => `${FACET_INFO[k].symbol} ${FACET_INFO[k].kind === 'pattern' ? JSON.stringify(String(v)) : v}`)
  return parts.length ? `[${parts.join(', ')}]` : ''
}

/** plain words: "at least 0, at most 150" */
export function facetWords(f: Facets | undefined): string {
  return facetEntries(f)
    .map(([k, v]) => `${FACET_INFO[k].label} ${FACET_INFO[k].kind === 'pattern' ? `/${v}/` : v}`)
    .join(', ')
}

/** SHACL constraints for the facets */
export function facetShacl(f: Facets | undefined, base: XsdType): string[] {
  return facetEntries(f).map(([k, v]) => {
    if (k === 'length') return `sh:minLength ${v} ; sh:maxLength ${v}`
    // an XSD pattern matches the whole value; SHACL's (a SPARQL regex) matches anywhere, so it is anchored
    if (k === 'pattern') return `sh:pattern ${lit(`^(?:${v})$`)}`
    const kind = FACET_INFO[k].kind
    return `sh:${k} ${kind === 'length' ? v : facetLiteral(k, v, base)}`
  })
}

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/
const INTEGER = /^[+-]?\d+$/
const DATE = /^-?\d{4,}-\d{2}-\d{2}(Z|[+-]\d{2}:\d{2})?$/
const DATETIME = /^-?\d{4,}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/

/** a bound written in the base type, as a number (or a date) to compare; undefined when it isn't one */
function boundValue(v: string, base: XsdType): number | undefined {
  const s = v.trim()
  if (base === 'integer') return INTEGER.test(s) ? Number(s) : undefined
  if (base === 'decimal') return NUMBER.test(s) ? Number(s) : undefined
  if (base === 'date') return DATE.test(s) ? Date.parse(s.slice(0, 10)) : undefined
  if (base === 'dateTime') return DATETIME.test(s) ? Date.parse(s) : undefined
  return undefined
}

/** What is wrong with a set of facets on a type: facets the type can't have, values that aren't of the type, contradictions. */
export function facetProblems(f: Facets | undefined, base: XsdType | `enum:${string}`): string[] {
  const entries = facetEntries(f)
  if (!entries.length) return []
  if (base.startsWith('enum:')) return ['an enumeration already lists its values: limits don’t apply']
  const type = base as XsdType
  const allowed = facetsFor(type)
  const out: string[] = []
  for (const [k, v] of entries) {
    if (!allowed.includes(k)) {
      out.push(`“${FACET_INFO[k].label}” doesn’t apply to ${type} values`)
      continue
    }
    const kind = FACET_INFO[k].kind
    if (kind === 'bound' && boundValue(String(v), type) === undefined) out.push(`“${FACET_INFO[k].label} ${v}” isn’t a ${type} value`)
    if (kind === 'length' && !(Number.isInteger(Number(v)) && Number(v) >= 0)) out.push(`“${FACET_INFO[k].label} ${v}” should be a whole number, 0 or more`)
    if (kind === 'pattern') {
      try {
        new RegExp(String(v))
      } catch {
        out.push(`the pattern /${v}/ isn’t a valid regular expression`)
      }
    }
  }
  if (!out.length) {
    const b = (k: FacetKey) => (f?.[k] !== undefined && f[k] !== '' ? boundValue(String(f[k]), type) : undefined)
    const lo = [b('minInclusive'), b('minExclusive')].filter((x): x is number => x !== undefined)
    const hi = [b('maxInclusive'), b('maxExclusive')].filter((x): x is number => x !== undefined)
    const tight = (b('minExclusive') !== undefined || b('maxExclusive') !== undefined)
    if (lo.length && hi.length && (Math.max(...lo) > Math.min(...hi) || (tight && Math.max(...lo) === Math.min(...hi)))) out.push('the lower limit is above the upper one, so no value fits')
    const n = (k: FacetKey) => (typeof f?.[k] === 'number' ? (f[k] as number) : undefined)
    const minL = n('minLength') ?? n('length')
    const maxL = n('maxLength') ?? n('length')
    if (minL !== undefined && maxL !== undefined && minL > maxL) out.push('the minimum length is above the maximum, so no value fits')
  }
  return out
}

/** a value against the facets (for checks in the app): the first limit it breaks, or undefined */
export function facetViolation(value: string, f: Facets | undefined, base: XsdType): string | undefined {
  for (const [k, v] of facetEntries(f)) {
    const kind = FACET_INFO[k].kind
    if (kind === 'bound') {
      const x = boundValue(value, base)
      const lim = boundValue(String(v), base)
      if (x === undefined || lim === undefined) continue
      const ok = k === 'minInclusive' ? x >= lim : k === 'maxInclusive' ? x <= lim : k === 'minExclusive' ? x > lim : x < lim
      if (!ok) return `${FACET_INFO[k].label} ${v}`
    } else if (kind === 'length') {
      const len = [...value].length
      const ok = k === 'minLength' ? len >= Number(v) : k === 'maxLength' ? len <= Number(v) : len === Number(v)
      if (!ok) return `${FACET_INFO[k].label} ${v}`
    } else {
      try {
        if (!new RegExp(`^(?:${v})$`, 'u').test(value)) return `matching /${v}/`
      } catch {
        /* reported by the checks */
      }
    }
  }
  return undefined
}
