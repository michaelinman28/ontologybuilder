import type { SavedModel } from '../types'
import { parseModelFile, toModelFile, type ModelFile } from './modelFile'

/**
 * Three-way merge of two versions of a model that grew apart from a common one (`base`): what only one side changed
 * is taken as it is; a field both changed differently, or an element one side deleted while the other changed it, is
 * a conflict. Elements (classes, links, data properties, restrictions, annotations …) are matched by id, so a rename
 * on one side and a new data property on the other merge cleanly. Lists of names (disjoint classes, characteristics,
 * enumeration values) merge as sets. Positions and other layout never conflict: ours wins.
 *
 * Without a base (two files that weren't made from the same one), everything either side has is kept and every
 * field that differs is a conflict.
 */

/** a step in a path: a field name, or the element with this id in a list of elements */
export type PathSeg = string | { id: string }

export type MergeConflict = {
  /** unique within the merge */
  id: string
  path: PathSeg[]
  /** in plain words: "Class Patient › description" */
  label: string
  /** 'edit': both changed it differently; 'deleteEdit': one side deleted what the other changed */
  kind: 'edit' | 'deleteEdit'
  /** the values; missing = not there (deleted, or never set) */
  base?: unknown
  ours?: unknown
  theirs?: unknown
}

export type MergeResult = {
  /** ours, with their changes; where they conflict, ours */
  merged: SavedModel
  conflicts: MergeConflict[]
  /** links dropped because a side deleted one of their ends */
  dropped: string[]
}

/** layout: never a conflict, ours wins */
const LAYOUT_KEYS = new Set(['position', 'labelOffset', 'bend', 'lineStyle', 'sourceHandle', 'targetHandle', 'displayLang'])
/** the merge never carries a file's own conflict list into the result */
const SKIP_KEYS = new Set(['conflicts'])

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const isIdList = (v: unknown): v is { id: string }[] =>
  Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === 'string')
const isWordList = (v: unknown): v is (string | number)[] => Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')
/** equal as JSON, whatever the order of object keys (saving sorts them) */
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
      : JSON.stringify(v ?? null)
const eq = (a: unknown, b: unknown) => stable(a) === stable(b)
const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

export function mergeModels(base: SavedModel | null, ours: SavedModel, theirs: SavedModel): MergeResult {
  const conflicts: MergeConflict[] = []
  const twoWay = base === null
  const names = [ours, theirs, base].filter(Boolean) as SavedModel[]

  const conflict = (path: PathSeg[], kind: MergeConflict['kind'], b: unknown, o: unknown, t: unknown) => {
    const c: MergeConflict = { id: `c${conflicts.length + 1}`, path, label: describePath(path, names), kind }
    if (b !== undefined) c.base = clone(b)
    if (o !== undefined) c.ours = clone(o)
    if (t !== undefined) c.theirs = clone(t)
    conflicts.push(c)
  }

  const merge = (b: unknown, o: unknown, t: unknown, path: PathSeg[]): unknown => {
    if (eq(o, t)) return clone(o)
    const last = path[path.length - 1]
    if (typeof last === 'string' && LAYOUT_KEYS.has(last)) return clone(o !== undefined ? o : t)
    if (!twoWay) {
      if (eq(b, o)) return clone(t)
      if (eq(b, t)) return clone(o)
    }
    // both changed (or, without a base, they differ)
    if (isObj(o) && isObj(t) && (b === undefined || isObj(b))) {
      const out: Record<string, unknown> = {}
      const keys = [...new Set([...Object.keys(o), ...Object.keys(t)])]
      for (const k of keys) {
        if (SKIP_KEYS.has(k) && path.length === 0) continue
        const v = merge(isObj(b) ? b[k] : undefined, o[k], t[k], [...path, k])
        if (v !== undefined) out[k] = v
      }
      return out
    }
    if (isIdList(o) && isIdList(t) && (b === undefined || isIdList(b))) return mergeList(b ?? [], o, t, path)
    if (isWordList(o) && isWordList(t) && (b === undefined || isWordList(b))) {
      // as sets: ours, plus what they added, minus what they removed
      const bb = b ?? []
      const theirsAdded = t.filter((x) => !bb.includes(x) && !o.includes(x))
      const theirsRemoved = twoWay ? [] : bb.filter((x) => !t.includes(x))
      return [...o.filter((x) => !theirsRemoved.includes(x)), ...theirsAdded]
    }
    // without a base, a field only one side has set is simply kept
    if (twoWay && (o === undefined || t === undefined)) return clone(o !== undefined ? o : t)
    conflict(path, 'edit', b, o, t)
    return clone(o)
  }

  const mergeList = (b: { id: string }[], o: { id: string }[], t: { id: string }[], path: PathSeg[]) => {
    const bm = new Map(b.map((x) => [x.id, x]))
    const om = new Map(o.map((x) => [x.id, x]))
    const tm = new Map(t.map((x) => [x.id, x]))
    const out: unknown[] = []
    const take = (id: string) => {
      const bx = bm.get(id)
      const ox = om.get(id)
      const tx = tm.get(id)
      const p = [...path, { id }]
      if (ox && tx) return out.push(merge(bx, ox, tx, p))
      if (!bx || twoWay) {
        // new on one side
        const x = ox ?? tx
        if (x) out.push(clone(x))
        return
      }
      // deleted on at least one side
      if (!ox && !tx) return
      const kept = ox ?? tx
      if (eq(kept, bx)) return // deleted on one side, untouched on the other: gone
      conflict(p, 'deleteEdit', bx, ox, tx)
      if (ox) out.push(clone(ox)) // ours kept it (and changed it)
    }
    // ours' order, then what only they have, in their order
    for (const x of o) take(x.id)
    for (const x of t) if (!om.has(x.id)) take(x.id)
    return out
  }

  const merged = merge(base ?? undefined, stripConflicts(ours), stripConflicts(theirs), []) as SavedModel
  merged.version = 1
  const dropped = dropDanglingEdges(merged)
  return { merged, conflicts, dropped }
}

const stripConflicts = (m: SavedModel): SavedModel => {
  const { conflicts: _c, ...rest } = m as SavedModel & { conflicts?: unknown }
  return rest as SavedModel
}

/** links whose ends a side deleted can't stay */
function dropDanglingEdges(m: SavedModel): string[] {
  const ids = new Set(m.nodes.map((n) => n.id))
  const dropped: string[] = []
  m.edges = m.edges.filter((e) => {
    const ok = ids.has(e.source) && ids.has(e.target)
    if (!ok) dropped.push(e.data?.label || e.id)
    return ok
  })
  return dropped
}

/** "Class Patient › data property birthDate › range" */
export function describePath(path: PathSeg[], models: SavedModel[]): string {
  const words: string[] = []
  let cur: unknown[] = models
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]
    if (typeof seg === 'string') {
      cur = cur.map((x) => (isObj(x) ? x[seg] : undefined))
      if (i === 0 && seg === 'meta') {
        words.push('Model')
        continue
      }
      if (seg === 'data' || seg === 'nodes' || seg === 'edges') continue
      words.push(FIELD_WORDS[seg] ?? seg)
      continue
    }
    const items = cur.map((x) => (Array.isArray(x) ? x.find((y) => isObj(y) && y.id === seg.id) : undefined))
    const item = items.find(Boolean) as Record<string, unknown> | undefined
    const prev = path[i - 1]
    // replace the list's own word ("data properties") with the element's
    if (typeof prev === 'string' && prev !== 'nodes' && prev !== 'edges') words.pop()
    words.push(elementWord(prev, item, models))
    cur = items
  }
  return words.join(' › ') || 'Model'
}

const FIELD_WORDS: Record<string, string> = {
  label: 'name',
  baseIri: 'IRI',
  range: 'type',
  multiple: 'many',
  cardinality: 'how many',
  dataProperties: 'data properties',
  restrictions: 'restrictions',
  annotations: 'annotations',
  disjointWith: 'disjoint with',
  superProperty: 'specialises',
  equivalentProperty: 'same as',
  facets: 'limits',
  source: 'from',
  target: 'to',
}

function elementWord(list: PathSeg | undefined, item: Record<string, unknown> | undefined, models: SavedModel[]): string {
  if (!item) return '(element)'
  const data = isObj(item.data) ? item.data : undefined
  switch (list) {
    case 'nodes':
      return `${item.type === 'enum' ? 'Enumeration' : item.type === 'individual' ? 'Individual' : 'Class'} ${data?.label || '(unnamed)'}`
    case 'edges': {
      const name = (id: unknown) => models.map((m) => m.nodes.find((n) => n.id === id)?.data.label).find(Boolean) ?? '?'
      if (data?.kind === 'subClassOf') return `Subclass link ${name(item.source)} → ${name(item.target)}`
      if (data?.kind === 'instanceOf') return `Type ${name(item.source)} → ${name(item.target)}`
      return `Link ${data?.label || '(unnamed)'} (${name(item.source)} → ${name(item.target)})`
    }
    case 'dataProperties':
      return `data property ${item.name}`
    case 'restrictions':
      return `restriction on ${item.property || '(property)'}`
    case 'annotations':
      return `annotation ${item.property}`
    case 'values':
      return `value of ${item.property}`
    case 'axioms':
      return 'class expression'
    case 'customAnnotationProperties':
      return `custom annotation property ${item.label || item.localName}`
    default:
      return String(item.name ?? item.label ?? item.id)
  }
}

/** a value, briefly, for showing a conflict's sides */
export function valueText(v: unknown): string {
  if (v === undefined) return '(not there)'
  if (typeof v === 'string') return v.trim() ? `“${v.length > 80 ? v.slice(0, 79) + '…' : v}”` : '(empty)'
  if (typeof v === 'number' || typeof v === 'boolean') return typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)
  if (Array.isArray(v)) return v.length ? v.map((x) => (isObj(x) ? String(x.name ?? x.label ?? x.property ?? x.id) : String(x))).join(', ') : '(none)'
  if (isObj(v)) {
    const d = isObj(v.data) ? v.data : v
    const name = d.label ?? d.name ?? d.property
    return name ? `“${name}” (still there, changed)` : JSON.stringify(v).slice(0, 80)
  }
  return String(v)
}

/** Apply the chosen side of each conflict (missing choice = ours, which the merge already holds). */
export function resolveConflicts(merged: SavedModel, conflicts: MergeConflict[], choice: Record<string, 'ours' | 'theirs'>): SavedModel {
  const out = clone(merged)
  for (const c of conflicts) {
    if (choice[c.id] !== 'theirs') continue
    setAt(out as unknown as Record<string, unknown>, c.path, clone(c.theirs))
  }
  dropDanglingEdges(out)
  return out
}

/** set (or with undefined, remove) the value at a path; an element missing from its list is added */
function setAt(root: Record<string, unknown>, path: PathSeg[], value: unknown) {
  let cur: unknown = root
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]
    const lastStep = i === path.length - 1
    if (typeof seg === 'string') {
      if (!isObj(cur)) return
      if (lastStep) {
        if (value === undefined) delete cur[seg]
        else cur[seg] = value
        return
      }
      if (cur[seg] === undefined) cur[seg] = typeof path[i + 1] === 'string' ? {} : []
      cur = cur[seg]
      continue
    }
    if (!Array.isArray(cur)) return
    const at = cur.findIndex((x) => isObj(x) && x.id === seg.id)
    if (lastStep) {
      if (value === undefined) {
        if (at >= 0) cur.splice(at, 1)
      } else if (at >= 0) cur[at] = value
      else cur.push(value)
      return
    }
    if (at < 0) return
    cur = cur[at]
  }
}

/**
 * Merge three saved files (the text of each), as the Git merge driver does: base may be empty or missing (no common
 * version). Returns the merged file's text, which lists any conflicts for the app to settle on open, with ours'
 * values in place meanwhile.
 */
export function mergeModelTexts(baseText: string | null, oursText: string, theirsText: string): { text: string; conflicts: MergeConflict[]; dropped: string[] } {
  const base = baseText && baseText.trim() ? parseModelFile(baseText) : null
  const { merged, conflicts, dropped } = mergeModels(base, parseModelFile(oursText), parseModelFile(theirsText))
  const file: ModelFile = conflicts.length ? { ...merged, conflicts } : merged
  return { text: toModelFile(file), conflicts, dropped }
}
