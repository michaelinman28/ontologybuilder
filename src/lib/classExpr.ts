import type { AppEdge, AppNode, FacetKey, Facets, OntologyMeta, Range, XsdType } from '../types'
import { XSD_TYPES } from '../types'
import { toLocalName } from './names'
import { enumIdOf, individualLocalName, isEnumRange } from './model'
import { dataProperties, objectProperties, propKey } from './properties'
import { isOutside, termRef } from './terms'
import { lit } from './literals'
import { FACET_BY_SYMBOL, facetDatatype } from './facets'

/**
 * Class expressions in OWL 2 Manchester syntax, for what the restriction rows can't say:
 *
 *   Patient and (hasCondition some (Condition and (severity value "severe")))
 *   not (hasAllergy some owl:Thing)        hasCareProvider only (Practitioner or Organization)
 *   hasRecord min 2 Record                  {MariaOkafor, JamesLi}       inverse treats some Patient
 *   age some xsd:integer[>= 65]             bloodType value "AB-"
 *
 * Names are the model's: its classes, link and data property names, individuals, enumeration values, and outside
 * vocabulary terms (foaf:Person). Errors say where they are (a 0-based offset into the text).
 */

export class ExprError extends Error {
  constructor(message: string, readonly pos: number, readonly end: number) {
    super(message)
  }
}

export type Literal = { value: string; datatype?: XsdType | 'langString'; lang?: string }
export type DataRange =
  | { k: 'datatype'; type: XsdType | 'Literal'; facets?: Facets }
  | { k: 'enum'; id: string }
  | { k: 'dataOneOf'; values: Literal[] }
export type PropRef = { name: string; inverse: boolean }
export type ClassExpr =
  | { k: 'thing' }
  | { k: 'nothing' }
  | { k: 'class'; id: string }
  | { k: 'outsideClass'; name: string }
  | { k: 'and' | 'or'; items: ClassExpr[] }
  | { k: 'not'; item: ClassExpr }
  | { k: 'oneOf'; ids: string[] }
  | { k: 'objSome' | 'objOnly'; prop: PropRef; filler: ClassExpr }
  | { k: 'objValue'; prop: PropRef; id: string }
  | { k: 'objCard'; prop: PropRef; q: 'min' | 'max' | 'exactly'; n: number; filler?: ClassExpr }
  | { k: 'dataSome' | 'dataOnly'; prop: string; range: DataRange }
  | { k: 'dataValue'; prop: string; value: Literal }
  | { k: 'dataCard'; prop: string; q: 'min' | 'max' | 'exactly'; n: number; range?: DataRange }

// ---------- tokens ----------

type Tok =
  | { t: 'word'; v: string; pos: number; end: number }
  | { t: 'name'; v: string; pos: number; end: number } // 'quoted name'
  | { t: 'string'; v: string; pos: number; end: number; datatype?: string; lang?: string }
  | { t: 'number'; v: string; pos: number; end: number }
  | { t: 'punct'; v: string; pos: number; end: number }
  | { t: 'end'; v: ''; pos: number; end: number }

const KEYWORDS = new Set(['and', 'or', 'not', 'some', 'only', 'value', 'min', 'max', 'exactly', 'inverse', 'that'])

function tokenize(text: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    const start = i
    if ('(){}[],'.includes(c)) {
      out.push({ t: 'punct', v: c, pos: i, end: i + 1 })
      i++
      continue
    }
    if (c === '>' || c === '<') {
      const v = text[i + 1] === '=' ? c + '=' : c
      out.push({ t: 'punct', v, pos: i, end: i + v.length })
      i += v.length
      continue
    }
    if (c === '"') {
      let v = ''
      i++
      while (i < text.length && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < text.length) {
          v += text[i + 1]
          i += 2
        } else v += text[i++]
      }
      if (i >= text.length) throw new ExprError('This text has no closing quote "', start, text.length)
      i++
      const tok: Tok = { t: 'string', v, pos: start, end: i }
      if (text.startsWith('^^', i)) {
        const m = /^\^\^([A-Za-z][\w-]*:[\w.-]+)/.exec(text.slice(i))
        if (!m) throw new ExprError('Expected a datatype after ^^, such as xsd:date', i, i + 2)
        tok.datatype = m[1]
        i += m[0].length
      } else if (text[i] === '@') {
        const m = /^@([a-zA-Z]{2,3}(-[a-zA-Z0-9]{1,8})*)/.exec(text.slice(i))
        if (!m) throw new ExprError('Expected a language tag after @, such as @en', i, i + 1)
        tok.lang = m[1]
        i += m[0].length
      }
      tok.end = i
      out.push(tok)
      continue
    }
    if (c === "'") {
      const close = text.indexOf("'", i + 1)
      if (close < 0) throw new ExprError("This name has no closing quote '", start, text.length)
      out.push({ t: 'name', v: text.slice(i + 1, close), pos: start, end: close + 1 })
      i = close + 1
      continue
    }
    const num = /^[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(i))
    if (num) {
      out.push({ t: 'number', v: num[0], pos: i, end: i + num[0].length })
      i += num[0].length
      continue
    }
    const word = /^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?/.exec(text.slice(i))
    if (word) {
      let v = word[0]
      while (v.endsWith('.')) v = v.slice(0, -1)
      out.push({ t: 'word', v, pos: i, end: i + v.length })
      i += v.length
      continue
    }
    throw new ExprError(`Unexpected “${c}”`, i, i + 1)
  }
  out.push({ t: 'end', v: '', pos: text.length, end: text.length })
  return out
}

// ---------- names ----------

type Named = { kind: 'class' | 'individual' | 'enum'; id: string }
type PropInfo = { kind: 'object' | 'data'; name: string; range?: Range }

/** What the model's names stand for, built once per model. */
export class Resolver {
  private readonly types = new Map<string, Named>()
  private readonly individuals = new Map<string, Named>()
  private readonly props = new Map<string, PropInfo>()
  constructor(readonly meta: OntologyMeta, readonly nodes: AppNode[], readonly edges: AppEdge[]) {
    for (const n of nodes) {
      if (!n.data.label.trim()) continue
      if (n.type === 'class') this.types.set(toLocalName(n.data.label, true), { kind: 'class', id: n.id })
      else if (n.type === 'enum') this.types.set(toLocalName(n.data.label, true), { kind: 'enum', id: n.id })
      else this.individuals.set(individualLocalName(n.data.label), { kind: 'individual', id: n.id })
    }
    for (const p of dataProperties(nodes)) this.props.set(propKey(p.name), { kind: 'data', name: p.name, range: p.range })
    for (const p of objectProperties(edges)) if (!this.props.has(propKey(p.name))) this.props.set(propKey(p.name), { kind: 'object', name: p.name })
    // properties named only in facts or restrictions
    for (const e of edges) {
      if (e.data?.kind === 'assertion' && e.data.label.trim() && !this.props.has(propKey(e.data.label))) this.props.set(propKey(e.data.label), { kind: 'object', name: e.data.label.trim() })
    }
    for (const n of nodes) {
      if (n.type !== 'class') continue
      for (const r of n.data.restrictions ?? []) {
        if (r.property.trim() && !this.props.has(propKey(r.property))) this.props.set(propKey(r.property), { kind: r.propertyKind, name: r.property.trim() })
      }
    }
  }
  /** a class, enumeration or individual by name */
  type(name: string): Named | undefined {
    return this.types.get(toLocalName(name, true))
  }
  individual(name: string): Named | undefined {
    return this.individuals.get(individualLocalName(name)) ?? this.individuals.get(toLocalName(name, true)) ?? this.individuals.get(toLocalName(name, false))
  }
  prop(name: string): PropInfo | undefined {
    return this.props.get(propKey(name))
  }
  outside(name: string) {
    return isOutside(this.meta, name)
  }
  node(id: string) {
    return this.nodes.find((n) => n.id === id)
  }
  enumValues(id: string): string[] {
    const n = this.node(id)
    return n?.type === 'enum' ? n.data.values : []
  }
}

// ---------- parser ----------

const DATATYPE_NAMES: Record<string, XsdType | 'Literal'> = Object.fromEntries([
  ...XSD_TYPES.map((t) => [`xsd:${t}`, t]),
  ...XSD_TYPES.map((t) => [t, t]),
  ['rdfs:Literal', 'Literal'],
  ['Literal', 'Literal'],
  ['xsd:int', 'integer'],
  ['xsd:long', 'integer'],
  ['xsd:nonNegativeInteger', 'integer'],
  ['xsd:double', 'decimal'],
  ['xsd:float', 'decimal'],
])

/** Parse a class expression, resolving names against the model. Throws ExprError. */
export function parseClassExpr(text: string, r: Resolver): ClassExpr {
  if (!text.trim()) throw new ExprError('Write a class expression, e.g. hasCondition some Condition', 0, 0)
  const toks = tokenize(text)
  let i = 0
  const peek = (k = 0) => toks[Math.min(i + k, toks.length - 1)]
  const next = () => toks[i++]
  const isWord = (t: Tok, v: string) => t.t === 'word' && t.v === v
  const isPunct = (t: Tok, v: string) => t.t === 'punct' && t.v === v
  const fail = (t: Tok, msg: string): never => {
    throw new ExprError(msg, t.pos, Math.max(t.end, t.pos + 1))
  }
  const expectPunct = (v: string, what: string) => {
    const t = next()
    if (!isPunct(t, v)) fail(t, t.t === 'end' ? `Missing “${v}” ${what}` : `Expected “${v}” ${what}, found “${t.v}”`)
  }
  const isNameTok = (t: Tok) => t.t === 'name' || (t.t === 'word' && !KEYWORDS.has(t.v))

  const description = (): ClassExpr => {
    const items = [conjunction()]
    while (isWord(peek(), 'or')) {
      next()
      items.push(conjunction())
    }
    return items.length === 1 ? items[0] : { k: 'or', items }
  }
  const conjunction = (): ClassExpr => {
    const items = [primary()]
    while (isWord(peek(), 'and') || isWord(peek(), 'that')) {
      next()
      items.push(primary())
    }
    return items.length === 1 ? items[0] : { k: 'and', items }
  }
  const primary = (): ClassExpr => {
    const t = peek()
    if (isWord(t, 'not')) {
      next()
      return { k: 'not', item: primary() }
    }
    if (isWord(t, 'inverse')) return restriction()
    if (isNameTok(t)) {
      const after = peek(1)
      if (after.t === 'word' && ['some', 'only', 'value', 'min', 'max', 'exactly'].includes(after.v)) return restriction()
      if (after.t === 'word' && after.v === 'Self') fail(after, '“Self” restrictions aren’t supported')
      // a property followed by something else: point at what should have been some/only/…
      if (r.prop(t.v) && !r.type(t.v) && !r.individual(t.v) && after.t !== 'end') {
        fail(after, `Expected some, only, value, min, max or exactly after the property “${t.v}”, found “${after.v}”`)
      }
    }
    return atomic()
  }
  const atomic = (): ClassExpr => {
    const t = next()
    if (isPunct(t, '(')) {
      const x = description()
      expectPunct(')', 'to close the bracket')
      return x
    }
    if (isPunct(t, '{')) {
      const ids: string[] = []
      for (;;) {
        const it = next()
        if (!isNameTok(it)) fail(it, 'Expected an individual’s name in { … }')
        const ind = r.individual(it.v)
        if (!ind) fail(it, `“${it.v}” isn’t an individual in the model`)
        ids.push(ind!.id)
        const sep = next()
        if (isPunct(sep, '}')) break
        if (!isPunct(sep, ',')) fail(sep, 'Expected “,” or “}” in the list of individuals')
      }
      return { k: 'oneOf', ids }
    }
    if (!isNameTok(t)) {
      if (t.t === 'end') fail(t, 'The expression stops too early: a class or restriction is missing')
      fail(t, `Expected a class, a restriction or “(”, found “${t.v}”`)
    }
    return className(t)
  }
  const className = (t: Tok): ClassExpr => {
    const v = t.v
    if (v === 'owl:Thing' || v === 'Thing') return { k: 'thing' }
    if (v === 'owl:Nothing' || v === 'Nothing') return { k: 'nothing' }
    const named = r.type(v)
    if (named?.kind === 'class') return { k: 'class', id: named.id }
    if (named?.kind === 'enum') fail(t, `“${v}” is an enumeration (a type of value), not a class`)
    if (r.outside(v)) return { k: 'outsideClass', name: v }
    if (r.individual(v)) fail(t, `“${v}” is an individual; write {${v}} for “just this one”`)
    if (r.prop(v)) fail(t, `“${v}” is a property: follow it with some, only, value, min, max or exactly`)
    return fail(t, `There’s no class called “${v}” in the model`)
  }
  const restriction = (): ClassExpr => {
    let inverse = false
    const first = peek()
    if (isWord(first, 'inverse')) {
      next()
      inverse = true
      if (isPunct(peek(), '(')) {
        next()
        const pt = next()
        expectPunct(')', 'after the inverse property')
        return restrictionOn(pt, true)
      }
    }
    const pt = next()
    return restrictionOn(pt, inverse)
  }
  const restrictionOn = (pt: Tok, inverse: boolean): ClassExpr => {
    if (!isNameTok(pt)) fail(pt, 'Expected a property name')
    const info = r.prop(pt.v)
    const outside = !info && r.outside(pt.v)
    if (!info && !outside) fail(pt, `There’s no property called “${pt.v}” in the model`)
    const name = info?.name ?? pt.v
    const qt = next()
    if (qt.t !== 'word' || !['some', 'only', 'value', 'min', 'max', 'exactly'].includes(qt.v)) {
      return fail(qt, `Expected some, only, value, min, max or exactly after “${pt.v}”`)
    }
    const q = qt.v as 'some' | 'only' | 'value' | 'min' | 'max' | 'exactly'
    // object or data property: the model says; for an outside term the filler decides
    const kind: 'object' | 'data' = info?.kind ?? (looksLikeData(q) ? 'data' : 'object')
    if (kind === 'data' && inverse) fail(pt, `“${name}” is a data property: it has no inverse`)
    const prop: PropRef = { name, inverse }
    if (q === 'value') {
      const vt = next()
      if (kind === 'object') {
        if (!isNameTok(vt)) fail(vt, `Expected an individual after “${name} value”`)
        const ind = r.individual(vt.v)
        if (!ind) fail(vt, `“${vt.v}” isn’t an individual in the model`)
        return { k: 'objValue', prop, id: ind!.id }
      }
      return { k: 'dataValue', prop: name, value: literal(vt, info?.range) }
    }
    if (q === 'some' || q === 'only') {
      if (kind === 'object') return { k: q === 'some' ? 'objSome' : 'objOnly', prop, filler: primary() }
      return { k: q === 'some' ? 'dataSome' : 'dataOnly', prop: name, range: dataRange() }
    }
    const nt = next()
    if (nt.t !== 'number' || !/^\d+$/.test(nt.v)) fail(nt, `Expected a whole number after “${q}”`)
    const n = Number(nt.v)
    const hasFiller = isNameTok(peek()) || isPunct(peek(), '(') || isPunct(peek(), '{') || isWord(peek(), 'not') || isWord(peek(), 'inverse')
    if (kind === 'object') return { k: 'objCard', prop, q, n, ...(hasFiller ? { filler: primary() } : {}) }
    return { k: 'dataCard', prop: name, q, n, ...(hasFiller ? { range: dataRange() } : {}) }
  }
  /** for an outside property: does what follows the quantifier look like data? */
  const looksLikeData = (q: string) => {
    const t = peek()
    if (q === 'value') return t.t === 'string' || t.t === 'number' || isWord(t, 'true') || isWord(t, 'false')
    const f = q === 'min' || q === 'max' || q === 'exactly' ? peek(1) : t
    return f.t === 'word' && (DATATYPE_NAMES[f.v] !== undefined || r.type(f.v)?.kind === 'enum')
  }
  const literal = (t: Tok, range?: Range): Literal => {
    if (t.t === 'string') {
      if (t.lang) return { value: t.v, lang: t.lang }
      if (t.datatype) {
        const dt = DATATYPE_NAMES[t.datatype]
        if (!dt || dt === 'Literal') fail(t, `${t.datatype} isn’t a type this app knows (use xsd:string, xsd:integer, xsd:date …)`)
        return { value: t.v, datatype: dt as XsdType }
      }
      return { value: t.v }
    }
    if (t.t === 'number') return { value: t.v, datatype: /^[+-]?\d+$/.test(t.v) ? 'integer' : 'decimal' }
    if (isWord(t, 'true') || isWord(t, 'false')) return { value: t.v, datatype: 'boolean' }
    // a bare enumeration value: severity value Severe
    if (isNameTok(t) && range && isEnumRange(range)) {
      const vals = r.enumValues(enumIdOf(range))
      const hit = vals.find((x) => x === t.v) ?? vals.find((x) => x.toLowerCase() === t.v.toLowerCase())
      if (hit !== undefined) return { value: hit }
      fail(t, `“${t.v}” isn’t one of the values (${vals.join(', ')})`)
    }
    return fail(t, t.t === 'end' ? 'A value is missing' : `Expected a value such as "text", 42 or true, found “${t.v}”`)
  }
  const dataRange = (): DataRange => {
    const t = next()
    if (isPunct(t, '{')) {
      const values: Literal[] = []
      for (;;) {
        values.push(literal(next()))
        const sep = next()
        if (isPunct(sep, '}')) break
        if (!isPunct(sep, ',')) fail(sep, 'Expected “,” or “}” in the list of values')
      }
      return { k: 'dataOneOf', values }
    }
    if (!isNameTok(t)) fail(t, 'Expected a type such as xsd:integer, or an enumeration')
    const named = r.type(t.v)
    if (named?.kind === 'enum') return { k: 'enum', id: named.id }
    const type = DATATYPE_NAMES[t.v]
    if (!type) fail(t, `“${t.v}” isn’t a value type: use xsd:string, xsd:integer, xsd:decimal, xsd:boolean, xsd:date, xsd:dateTime, xsd:anyURI or an enumeration`)
    if (!isPunct(peek(), '[')) return { k: 'datatype', type }
    next()
    const facets: Facets = {}
    for (;;) {
      const ft = next()
      const key: FacetKey | undefined = FACET_BY_SYMBOL[ft.v]
      if (!key || (ft.t !== 'punct' && ft.t !== 'word')) fail(ft, 'Expected a limit: >=, <=, >, <, length, minLength, maxLength or pattern')
      const vt = next()
      if (key === 'pattern') {
        if (vt.t !== 'string') fail(vt, 'A pattern is written in quotes: pattern "[A-Z]{3}"')
        facets.pattern = vt.v
      } else if (key === 'length' || key === 'minLength' || key === 'maxLength') {
        if (vt.t !== 'number' || !/^\d+$/.test(vt.v)) fail(vt, 'A length is a whole number')
        facets[key] = Number(vt.v)
      } else {
        if (vt.t !== 'number' && vt.t !== 'string') fail(vt, 'Expected a number, or a date in quotes')
        facets[key!] = vt.v
      }
      const sep = next()
      if (isPunct(sep, ']')) break
      if (!isPunct(sep, ',')) fail(sep, 'Expected “,” or “]” after a limit')
    }
    if (type === 'Literal') fail(t, 'Limits need a type, e.g. xsd:integer[>= 0]')
    return { k: 'datatype', type, facets }
  }

  const x = description()
  const rest = peek()
  if (rest.t !== 'end') {
    if (isPunct(rest, ')')) fail(rest, 'This “)” has no matching “(”')
    fail(rest, `Unexpected “${rest.v}”: join parts with and / or, and put brackets around nested expressions`)
  }
  return x
}

/** Parse, returning the error instead of throwing. */
export function checkClassExpr(text: string, r: Resolver): { expr?: ClassExpr; error?: ExprError } {
  try {
    return { expr: parseClassExpr(text, r) }
  } catch (e) {
    if (e instanceof ExprError) return { error: e }
    throw e
  }
}

// ---------- uses ----------

/** every property an expression names, with its kind, and whether it counts values of it */
export function propertiesIn(x: ClassExpr): { name: string; kind: 'object' | 'data'; counted: boolean }[] {
  const out: { name: string; kind: 'object' | 'data'; counted: boolean }[] = []
  const walk = (e: ClassExpr) => {
    switch (e.k) {
      case 'and':
      case 'or':
        e.items.forEach(walk)
        break
      case 'not':
        walk(e.item)
        break
      case 'objSome':
      case 'objOnly':
        out.push({ name: e.prop.name, kind: 'object', counted: false })
        walk(e.filler)
        break
      case 'objValue':
        out.push({ name: e.prop.name, kind: 'object', counted: false })
        break
      case 'objCard':
        out.push({ name: e.prop.name, kind: 'object', counted: true })
        if (e.filler) walk(e.filler)
        break
      case 'dataSome':
      case 'dataOnly':
      case 'dataValue':
        out.push({ name: e.prop, kind: 'data', counted: false })
        break
      case 'dataCard':
        out.push({ name: e.prop, kind: 'data', counted: true })
        break
    }
  }
  walk(x)
  return out
}

/** node ids an expression names (classes, individuals, enumerations) */
export function idsIn(x: ClassExpr): string[] {
  const out: string[] = []
  const range = (d: DataRange | undefined) => {
    if (d?.k === 'enum') out.push(d.id)
  }
  const walk = (e: ClassExpr) => {
    if (e.k === 'class') out.push(e.id)
    else if (e.k === 'oneOf') out.push(...e.ids)
    else if (e.k === 'and' || e.k === 'or') e.items.forEach(walk)
    else if (e.k === 'not') walk(e.item)
    else if (e.k === 'objSome' || e.k === 'objOnly') walk(e.filler)
    else if (e.k === 'objCard' && e.filler) walk(e.filler)
    else if (e.k === 'objValue') out.push(e.id)
    else if (e.k === 'dataSome' || e.k === 'dataOnly') range(e.range)
    else if (e.k === 'dataCard') range(e.range)
  }
  walk(x)
  return out
}

// ---------- Turtle ----------

/**
 * The expression as Turtle (blank nodes for the anonymous parts). `declare` is told each property it uses, so the
 * export can declare properties named nowhere else.
 */
export function exprTurtle(x: ClassExpr, r: Resolver, declare: (prop: string, kind: 'object' | 'data') => void = () => {}): string {
  const { meta } = r
  const p = meta.prefix || 'ex'
  const node = (id: string) => r.node(id)
  const cls = (id: string) => termRef(meta, node(id)?.data.label ?? '', true)
  const ind = (id: string) => `${p}:${individualLocalName(node(id)?.data.label ?? '')}`
  const prop = (pr: PropRef, kind: 'object' | 'data') => {
    const ref = termRef(meta, pr.name, false)
    declare(ref, kind)
    return pr.inverse ? `[ owl:inverseOf ${ref} ]` : ref
  }
  const literalTtl = (l: Literal, propName?: string) => {
    if (l.lang) return `${lit(l.value)}@${l.lang}`
    const range = propName ? r.prop(propName)?.range : undefined
    const dt = l.datatype ?? (range && !isEnumRange(range) && range !== 'string' ? range : undefined)
    return dt && dt !== 'langString' && dt !== 'string' ? `${lit(l.value)}^^xsd:${dt}` : lit(l.value)
  }
  const dataRange = (d: DataRange): string => {
    if (d.k === 'enum') return termRef(meta, node(d.id)?.data.label ?? '', true)
    if (d.k === 'dataOneOf') return `[ a rdfs:Datatype ; owl:oneOf ( ${d.values.map((v) => literalTtl(v)).join(' ')} ) ]`
    if (d.type === 'Literal') return 'rdfs:Literal'
    return d.facets && Object.keys(d.facets).length ? facetDatatype(d.type, d.facets) : `xsd:${d.type}`
  }
  const nn = (n: number) => `"${n}"^^xsd:nonNegativeInteger`
  const card = (q: 'min' | 'max' | 'exactly', n: number, on?: { what: 'owl:onClass' | 'owl:onDataRange'; filler: string }) => {
    const kw = q === 'exactly' ? '' : q
    if (!on) return `owl:${kw}${kw ? 'C' : 'c'}ardinality ${nn(n)}`
    return `owl:${kw ? `${kw}QualifiedCardinality` : 'qualifiedCardinality'} ${nn(n)} ; ${on.what} ${on.filler}`
  }
  const head = (pr: string) => `[ a owl:Restriction ; owl:onProperty ${pr} ; `
  const w = (e: ClassExpr): string => {
    switch (e.k) {
      case 'thing':
        return 'owl:Thing'
      case 'nothing':
        return 'owl:Nothing'
      case 'class':
        return cls(e.id)
      case 'outsideClass':
        return termRef(meta, e.name, true)
      case 'and':
        return `[ a owl:Class ; owl:intersectionOf ( ${e.items.map(w).join(' ')} ) ]`
      case 'or':
        return `[ a owl:Class ; owl:unionOf ( ${e.items.map(w).join(' ')} ) ]`
      case 'not':
        return `[ a owl:Class ; owl:complementOf ${w(e.item)} ]`
      case 'oneOf':
        return `[ a owl:Class ; owl:oneOf ( ${e.ids.map(ind).join(' ')} ) ]`
      case 'objSome':
        return `${head(prop(e.prop, 'object'))}owl:someValuesFrom ${w(e.filler)} ]`
      case 'objOnly':
        return `${head(prop(e.prop, 'object'))}owl:allValuesFrom ${w(e.filler)} ]`
      case 'objValue':
        return `${head(prop(e.prop, 'object'))}owl:hasValue ${ind(e.id)} ]`
      case 'objCard':
        return `${head(prop(e.prop, 'object'))}${card(e.q, e.n, e.filler ? { what: 'owl:onClass', filler: w(e.filler) } : undefined)} ]`
      case 'dataSome':
        return `${head(prop({ name: e.prop, inverse: false }, 'data'))}owl:someValuesFrom ${dataRange(e.range)} ]`
      case 'dataOnly':
        return `${head(prop({ name: e.prop, inverse: false }, 'data'))}owl:allValuesFrom ${dataRange(e.range)} ]`
      case 'dataValue':
        return `${head(prop({ name: e.prop, inverse: false }, 'data'))}owl:hasValue ${literalTtl(e.value, e.prop)} ]`
      case 'dataCard':
        return `${head(prop({ name: e.prop, inverse: false }, 'data'))}${card(e.q, e.n, e.range ? { what: 'owl:onDataRange', filler: dataRange(e.range) } : undefined)} ]`
    }
  }
  return w(x)
}

/** A name as a class expression writes it: quoted when it isn't a plain word. */
export function exprName(name: string): string {
  return /^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?$/.test(name) && !name.endsWith('.') && !KEYWORDS.has(name) ? name : `'${name.replace(/'/g, '')}'`
}
