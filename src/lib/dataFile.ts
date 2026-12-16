import { DataFactory, Parser, Store, type Quad, type Quad_Object, type Quad_Subject } from 'n3'
import { Validator } from 'shacl-engine'
import type { AppEdge, AppNode, ClassNodeT, OntologyMeta, Range } from '../types'
import { selfAndAncestors } from './disjoint'
import { autoPropName, individualLocalName, isClass } from './model'
import { toLocalName } from './names'
import { isOutside, termIri } from './terms'
import { propKey } from './properties'
import { detectFormat, NS, parseRdf, type Term } from './rdf'
import { iriIndex, mapReport, type DataProblem, type ShaclProblem } from './reasoner'
import { factory, parse, shapesFor, toProblem } from './shaclLocal'
import { toTurtle } from './turtle'

/**
 * Checking data from outside the model — a Turtle, RDF/XML, JSON-LD or CSV file — against the model's rules
 * (the SHACL shapes it generates), in the browser.
 *
 * The file is checked together with the ontology and the model's own individuals, so the file can refer to them
 * (a CSV of admissions naming patients on the canvas); only the file's own individuals are reported.
 */

const { namedNode, literal, blankNode, quad } = DataFactory
const RDF_TYPE = `${NS.rdf}type`

export type DataFormat = 'turtle' | 'rdfxml' | 'jsonld' | 'csv'

export const FORMAT_LABELS: Record<DataFormat, string> = {
  turtle: 'Turtle / N-Triples',
  rdfxml: 'RDF/XML',
  jsonld: 'JSON-LD',
  csv: 'CSV',
}

/** The format, from the file's extension or else from the text. */
export function detectDataFormat(name: string, text: string): DataFormat {
  const ext = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase()
  if (ext === 'csv' || ext === 'tsv') return 'csv'
  if (ext === 'jsonld' || ext === 'json') return 'jsonld'
  if (ext === 'owl' || ext === 'rdf' || ext === 'xml') return 'rdfxml'
  if (ext === 'ttl' || ext === 'nt' || ext === 'n3') return 'turtle'
  const t = text.trimStart()
  if (t.startsWith('{') || t.startsWith('[')) return 'jsonld'
  if (detectFormat(text) === 'rdfxml') return 'rdfxml'
  // a first line with separators and none of Turtle's IRIs, prefixes or full stops is a header row
  const first = t.split(/\r?\n/, 1)[0] ?? ''
  if (/[,;\t]/.test(first) && !/[<>]|^@|^prefix\b|^base\b|\s\.\s*$/i.test(first)) return 'csv'
  return 'turtle'
}

// ---------- RDF files ----------

const toTerm = (t: Term) =>
  t.kind === 'iri' ? namedNode(t.value) : t.kind === 'bnode' ? blankNode(t.value) : literal(t.value, t.lang ?? (t.datatype ? namedNode(t.datatype) : undefined))

/** The statements in a Turtle, N-Triples, RDF/XML or JSON-LD file (graphs are merged into one). */
export async function readRdf(text: string, format: Exclude<DataFormat, 'csv'>): Promise<Quad[]> {
  if (format === 'turtle') return new Parser().parse(text).map((q) => quad(q.subject, q.predicate, q.object))
  if (format === 'rdfxml') {
    return parseRdf(text, 'rdfxml').triples.map((t) => quad(toTerm(t.s) as Quad_Subject, namedNode(t.p), toTerm(t.o) as Quad_Object))
  }
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (e) {
    throw new Error(`It isn't valid JSON: ${(e as Error).message}`)
  }
  const { default: jsonld } = await import('jsonld')
  let remote: string | undefined
  let nquads: string
  try {
    nquads = (await jsonld.toRDF(doc as object, {
      format: 'application/n-quads',
      // contexts are never fetched from the web: the check stays on this computer
      documentLoader: async (url: string) => {
        remote = url
        throw new Error(`remote context ${url}`)
      },
    })) as unknown as string
  } catch (e) {
    if (remote) throw new Error(`It loads its @context from ${remote}, and contexts aren't fetched from the web. Put the context in the file — the JSON-LD context template gives the model's.`)
    throw new Error(`It isn't valid JSON-LD: ${(e as Error).message}`)
  }
  return new Parser({ format: 'N-Quads' }).parse(nquads).map((q) => quad(q.subject, q.predicate, q.object))
}

/**
 * A JSON-LD context for the model: class and property names map to their IRIs, links take IRIs, data values their
 * types, and "id" / "type" stand for @id / @type. Data written with it checks against the model.
 */
export function jsonLdContext(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): object {
  const ns = `${meta.baseIri.replace(/[#/]+$/, '')}#`
  const prefix = meta.prefix || 'ex'
  // "id": "care:AnaSilva" names an individual (a relative IRI can't resolve against a base ending in #); link values
  // are plain names, read against the model's namespace
  const ctx: Record<string, unknown> = { '@vocab': ns, [prefix]: ns, id: '@id', type: '@type', label: `${NS.rdfs}label`, xsd: NS.xsd }
  // outside vocabularies' terms are written prefix:local
  for (const v of meta.vocabularies ?? []) if (!(v.prefix in ctx)) ctx[v.prefix] = v.namespace
  for (const c of nodes.filter(isClass)) {
    for (const p of c.data.dataProperties) {
      if (!p.name.trim()) continue
      const name = isOutside(meta, p.name) ? p.name.trim() : propKey(p.name)
      if (p.range !== 'string' && !p.range.startsWith('enum:')) ctx[name] = { '@id': termIri(meta, p.name, false), '@type': `xsd:${p.range}` }
    }
  }
  for (const link of links(nodes, edges)) ctx[link.name] = { '@id': termIri(meta, link.name, false), '@type': '@vocab' }
  return { '@context': ctx }
}

// ---------- CSV ----------

export type Table = { headers: string[]; rows: string[][] }

/** CSV (or semicolon / tab separated) text: quoted fields may hold separators, quotes ("") and line breaks. */
export function parseCsv(text: string): Table {
  const src = text.replace(/^﻿/, '')
  const firstLine = src.split(/\r?\n/, 1)[0] ?? ''
  const sep = ['\t', ';', ','].reduce((best, c) => (firstLine.split(c).length > firstLine.split(best).length ? c : best), ',')
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  const nonEmpty = rows.filter((r) => r.some((c) => c.trim()))
  if (!nonEmpty.length) throw new Error('The file is empty.')
  const [headers, ...body] = nonEmpty
  return { headers: headers.map((h) => h.trim()), rows: body }
}

/** What a CSV column holds. */
export type ColumnTarget =
  | { kind: 'ignore' }
  | { kind: 'id' }
  | { kind: 'label' }
  | { kind: 'data'; name: string; range: Range }
  /** inverse: the column names the link's inverse, so the row is the link's target */
  | { kind: 'link'; name: string; inverse: boolean }

export type CsvMapping = { classId: string; columns: ColumnTarget[] }

export type ColumnOption = { key: string; label: string; target: ColumnTarget }

const targetKey = (t: ColumnTarget) => (t.kind === 'data' || t.kind === 'link' ? `${t.kind}:${t.name}:${t.kind === 'link' && t.inverse ? 'inv' : ''}` : t.kind)
export { targetKey as columnTargetKey }

type Link = { name: string; inverse: boolean; source: string; target: string }

/** Every link of the model, read in both directions where the link names its inverse. */
function links(nodes: AppNode[], edges: AppEdge[]): Link[] {
  const label = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? ''
  const out: Link[] = []
  for (const e of edges) {
    if (e.data?.kind !== 'objectProperty') continue
    const name = propKey(e.data.label || autoPropName(label(e.source), label(e.target), e.source === e.target))
    out.push({ name, inverse: false, source: e.source, target: e.target })
    if (e.data.inverse.trim()) out.push({ name: propKey(e.data.inverse), inverse: true, source: e.target, target: e.source })
  }
  return out
}

/** What a column of rows of this class can hold: its data properties and links, including inherited ones. */
export function columnOptions(classId: string, nodes: AppNode[], edges: AppEdge[]): ColumnOption[] {
  const classes = selfAndAncestors(classId, edges)
  const out: ColumnOption[] = [
    { key: 'ignore', label: '— skip —', target: { kind: 'ignore' } },
    { key: 'id', label: 'ID (names the row)', target: { kind: 'id' } },
    { key: 'label', label: 'label', target: { kind: 'label' } },
  ]
  const seen = new Set<string>()
  const add = (o: ColumnOption) => {
    if (seen.has(o.key)) return
    seen.add(o.key)
    out.push(o)
  }
  for (const id of classes) {
    const c = nodes.find((n): n is ClassNodeT => n.id === id && isClass(n))
    for (const p of c?.data.dataProperties ?? []) {
      if (!p.name.trim()) continue
      const target: ColumnTarget = { kind: 'data', name: propKey(p.name), range: p.range }
      add({ key: targetKey(target), label: p.name, target })
    }
  }
  for (const l of links(nodes, edges)) {
    if (!classes.has(l.source)) continue
    const target: ColumnTarget = { kind: 'link', name: l.name, inverse: l.inverse }
    const to = nodes.find((n) => n.id === l.target)?.data.label
    add({ key: targetKey(target), label: `${l.name} → ${to}`, target })
  }
  return out
}

const simplify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The class a file most likely holds: named by the file ("patients.csv"), else the one whose names fit most columns. */
export function guessClass(fileName: string, headers: string[], nodes: AppNode[], edges: AppEdge[]): string | undefined {
  const classes = nodes.filter(isClass)
  const stem = simplify(fileName.replace(/\.[a-z]+$/i, ''))
  const named = classes.find((c) => {
    const n = simplify(c.data.label)
    return stem === n || stem === `${n}s` || stem === `${n}es` || (n.endsWith('y') && stem === `${n.slice(0, -1)}ies`)
  })
  if (named) return named.id
  let best: { id: string; score: number } | undefined
  for (const c of classes) {
    const names = new Set(columnOptions(c.id, nodes, edges).map((o) => simplify(o.label.replace(/ → .*/, ''))))
    const score = headers.filter((h) => names.has(simplify(h))).length
    if (score > (best?.score ?? 0)) best = { id: c.id, score }
  }
  return best?.id ?? classes[0]?.id
}

/** Columns matched to the class's properties by name; a column called id / identifier / name names the rows (else a key column does). */
export function suggestMapping(table: Table, classId: string, nodes: AppNode[], edges: AppEdge[]): CsvMapping {
  const options = columnOptions(classId, nodes, edges)
  const byName = new Map(options.filter((o) => o.target.kind === 'data' || o.target.kind === 'link').map((o) => [simplify(o.label.replace(/ → .*/, '')), o.target]))
  const used = new Set<string>()
  const columns = table.headers.map((h): ColumnTarget => {
    const s = simplify(h)
    let t: ColumnTarget = { kind: 'ignore' }
    if (['id', 'identifier', 'iri', 'uri', 'key', 'name'].includes(s) && !used.has('id')) t = { kind: 'id' }
    else if (byName.has(s)) t = byName.get(s)!
    else if (s === 'label' || s === 'rdfslabel') t = { kind: 'label' }
    if (used.has(targetKey(t)) && t.kind !== 'ignore') t = { kind: 'ignore' }
    used.add(targetKey(t))
    return t
  })
  return { classId, columns }
}

export type Rows = {
  quads: Quad[]
  /** a row's individual: its IRI → row numbers (1 = the first data row) */
  rowsOf: Map<string, number[]>
  notes: string[]
}

/**
 * The rows as statements: each row is an individual of the class (named by the ID column, else by a key column,
 * else by its row number); empty cells give no value; a cell may hold several values separated by “|”.
 */
export function csvToQuads(table: Table, mapping: CsvMapping, meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[]): Rows {
  const ns = `${meta.baseIri.replace(/[#/]+$/, '')}#`
  const cls = nodes.find((n) => n.id === mapping.classId)
  if (!cls || !isClass(cls)) throw new Error('Choose the class the rows belong to.')
  const classIri = namedNode(termIri(meta, cls.data.label, true))
  const keyNames = new Set([...selfAndAncestors(cls.id, edges)].flatMap((id) => {
    const c = nodes.find((n) => n.id === id)
    return c && isClass(c) ? c.data.dataProperties.filter((p) => p.key).map((p) => propKey(p.name)) : []
  }))
  const idCol = mapping.columns.findIndex((c) => c.kind === 'id')
  const keyCol = idCol >= 0 ? -1 : mapping.columns.findIndex((c) => c.kind === 'data' && keyNames.has(c.name))
  const quads: Quad[] = []
  const rowsOf = new Map<string, number[]>()
  const notes: string[] = []
  const individual = (v: string) => namedNode(ns + individualLocalName(v.trim()))
  table.rows.forEach((row, r) => {
    const n = r + 1
    const named = idCol >= 0 ? row[idCol]?.trim() : keyCol >= 0 ? row[keyCol]?.trim() : ''
    const me = named ? individual(named) : namedNode(`${ns}${toLocalName(cls.data.label, true)}Row${n}`)
    rowsOf.set(me.value, [...(rowsOf.get(me.value) ?? []), n])
    quads.push(quad(me, namedNode(RDF_TYPE), classIri))
    mapping.columns.forEach((t, c) => {
      const cell = row[c]?.trim()
      if (!cell || t.kind === 'ignore' || t.kind === 'id') return
      for (const v of cell.split('|').map((x) => x.trim()).filter(Boolean)) {
        if (t.kind === 'label') quads.push(quad(me, namedNode(`${NS.rdfs}label`), literal(v)))
        else if (t.kind === 'data') {
          const typed = t.range === 'string' || t.range.startsWith('enum:') ? literal(v) : literal(v, namedNode(NS.xsd + t.range))
          quads.push(quad(me, namedNode(termIri(meta, t.name, false)), typed))
        } else {
          // an inverse column states the link from the other side
          const other = individual(v)
          const name = t.inverse ? inverseOf(t.name, nodes, edges) : t.name
          if (t.inverse && name) quads.push(quad(other, namedNode(termIri(meta, name, false)), me))
          else quads.push(quad(me, namedNode(termIri(meta, t.name, false)), other))
        }
      }
    })
  })
  for (const [iri, rows] of rowsOf) {
    if (rows.length > 1) notes.push(`Rows ${rows.join(', ')} have the same name (${iri.slice(ns.length)}), so they are read as one individual.`)
  }
  if (idCol < 0 && keyCol < 0) notes.push('No column names the rows, so they are named by row number (links from other files can’t reach them).')
  const skipped = mapping.columns.filter((c) => c.kind === 'ignore').length
  if (skipped) notes.push(`${skipped} column${skipped === 1 ? ' is' : 's are'} skipped.`)
  return { quads, rowsOf, notes }
}

/** The forward name of a link, given its inverse's name. */
function inverseOf(inverseName: string, nodes: AppNode[], edges: AppEdge[]): string | undefined {
  const all = links(nodes, edges)
  const k = all.findIndex((l) => l.inverse && l.name === inverseName)
  // links() lists a link's forward reading just before its inverse
  return k > 0 ? all[k - 1].name : undefined
}

// ---------- checking ----------

/** A problem in the file: `classIds` are the model classes its individual is stated to be in. */
export type FileProblem = DataProblem & { classIds: string[]; rows?: number[] }

export type FileCheck = {
  conforms: boolean
  elapsedMs: number
  /** statements read from the file */
  statements: number
  /** the file's individuals (subjects), and how many of them are in a model class */
  individuals: number
  typed: number
  problems: FileProblem[]
}

const termKey = (t: { termType: string; value: string }) => `${t.termType}:${t.value}`

/** Check the file's statements against the model's shapes. `closed`: report properties the model doesn't name. */
export async function checkQuads(
  fileQuads: Quad[],
  meta: OntologyMeta,
  nodes: AppNode[],
  edges: AppEdge[],
  opts: { closed?: boolean; rowsOf?: Map<string, number[]> } = {},
): Promise<FileCheck> {
  const start = performance.now()
  const ontology = parse(toTurtle(meta, nodes, edges))
  const data = new Store([...ontology.getQuads(null, null, null, null), ...fileQuads])
  const shapes = shapesFor(meta, nodes, edges, ontology)
  const report = await new Validator(shapes, { factory }).validate({ dataset: data })

  const idx = iriIndex(meta, nodes)
  const subjects = new Map<string, Quad_Subject>()
  for (const q of fileQuads) subjects.set(termKey(q.subject), q.subject)
  const classIdsOf = (s: Quad_Subject) =>
    [...new Set(data.getQuads(s, RDF_TYPE, null, null).map((q) => idx.node(q.object.value)).filter((id): id is string => !!id && nodes.some((n) => n.id === id && isClass(n))))]

  const raw: { problem: ShaclProblem; subject: Quad_Subject }[] = []
  for (const r of report.results) {
    const focus = r.focusNode?.term
    const subject = focus && subjects.get(termKey(focus))
    if (subject) raw.push({ problem: toProblem(r), subject })
  }
  raw.push(...duplicateKeysIn(data, [...subjects.values()], classIdsOf, meta, nodes, edges))
  if (opts.closed) raw.push(...unknownProperties(fileQuads, ontology))

  const mapped = mapReport({ conforms: true, elapsedMs: 0, problems: raw.map((x) => x.problem) }, '', meta, nodes, edges)
  const problems = mapped.problems.map((p, i): FileProblem => {
    const subject = raw[i].subject
    return {
      ...p,
      // the file's individual, even when it has the name of one on the canvas
      node: undefined,
      focus: subject.termType === 'NamedNode' ? p.focus : '(unnamed node)',
      value: p.value?.startsWith(idx.ns) ? p.value.slice(idx.ns.length) : p.value,
      classIds: classIdsOf(subject),
      rows: subject.termType === 'NamedNode' ? opts.rowsOf?.get(subject.value) : undefined,
    }
  })
  const typed = [...subjects.values()].filter((s) => classIdsOf(s).length > 0).length
  return {
    conforms: problems.length === 0,
    elapsedMs: Math.round(performance.now() - start),
    statements: fileQuads.length,
    individuals: subjects.size,
    typed,
    problems,
  }
}

const STANDARD = [NS.rdf, NS.rdfs, NS.owl, NS.skos, NS.dcterms, NS.dc]
const DECLARED = ['ObjectProperty', 'DatatypeProperty', 'AnnotationProperty'].map((t) => NS.owl + t)

/**
 * Statements whose property the model doesn't name (nor RDF, RDFS, OWL, SKOS or Dublin Core). Unlike closed
 * shapes, an individual in two classes may use the properties of both.
 */
function unknownProperties(fileQuads: Quad[], ontology: Store): { problem: ShaclProblem; subject: Quad_Subject }[] {
  const known = new Set(DECLARED.flatMap((t) => ontology.getQuads(null, RDF_TYPE, t, null).map((q) => q.subject.value)))
  return fileQuads
    .filter((q) => !known.has(q.predicate.value) && !STANDARD.some((ns) => q.predicate.value.startsWith(ns)))
    .map((q) => ({
      subject: q.subject,
      problem: {
        severity: 'Violation',
        focusNode: q.subject.termType === 'NamedNode' ? q.subject.value : null,
        path: q.predicate.value,
        value: q.object.value,
        message: `The model has no property ${q.predicate.value.replace(/^.*[#/]/, '')}`,
        shape: null,
        constraint: 'Closed',
      },
    }))
}

/** Individuals of the file sharing a class's key values (the export checks these with SPARQL). */
function duplicateKeysIn(
  data: Store,
  subjects: Quad_Subject[],
  classIdsOf: (s: Quad_Subject) => string[],
  meta: OntologyMeta,
  nodes: AppNode[],
  edges: AppEdge[],
): { problem: ShaclProblem; subject: Quad_Subject }[] {
  const out: { problem: ShaclProblem; subject: Quad_Subject }[] = []
  const classesOf = new Map(subjects.map((s) => [s, new Set(classIdsOf(s).flatMap((c) => [...selfAndAncestors(c, edges)]))]))
  for (const c of nodes.filter(isClass)) {
    const keys = c.data.dataProperties.filter((p) => p.key && p.name.trim())
    if (!keys.length) continue
    const seen = new Map<string, Quad_Subject>()
    for (const s of subjects) {
      if (!classesOf.get(s)?.has(c.id)) continue
      const vals = keys.map((k) => data.getQuads(s, termIri(meta, k.name, false), null, null)[0]?.object.value)
      if (vals.some((v) => v === undefined)) continue
      const sig = JSON.stringify(vals)
      const other = seen.get(sig)
      if (!other) {
        seen.set(sig, s)
        continue
      }
      out.push({
        subject: s,
        problem: {
          severity: 'Violation',
          focusNode: s.termType === 'NamedNode' ? s.value : null,
          path: keys.length === 1 ? termIri(meta, keys[0].name, false) : null,
          value: keys.length === 1 ? vals[0]! : null,
          message: `Another ${c.data.label} has the same ${keys.map((k) => k.name).join(' and ')} (${other.value.replace(/^.*[#/]/, '')})`,
          shape: null,
          constraint: 'Key',
        },
      })
    }
  }
  return out
}

/** The problems as CSV, for working through them elsewhere. */
export function problemsCsv(problems: FileProblem[], nodes: AppNode[]): string {
  const cell = (s: string | undefined) => (s && /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : (s ?? ''))
  const lines = ['severity,individual,rows,property,value,problem,rule']
  for (const p of problems) {
    lines.push([p.severity, p.focus, p.rows?.join(' '), p.property ? (p.inverse ? `(${p.property} of)` : p.property) : '', p.value ?? (p.valueNode && nodes.find((n) => n.id === p.valueNode)?.data.label), p.message, p.constraint].map((x) => cell(x)).join(','))
  }
  return lines.join('\n') + '\n'
}
