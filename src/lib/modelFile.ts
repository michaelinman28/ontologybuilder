import type { SavedModel } from '../types'
import type { MergeConflict } from './merge'

/**
 * The saved model file, written so that Git can diff and merge it line by line:
 *  - the same model always gives the same bytes (keys in a fixed order, numbers in positions rounded);
 *  - elements stay in the model's own order (the order they were made in), so a new element is a new block at the
 *    end and a deleted one is a block gone, and a model reopened and saved again is unchanged;
 *  - small objects (a position, a data property, an annotation) sit on one line, so changing one field of one thing
 *    changes one line;
 *  - nothing the canvas only uses while drawing (selection, measured sizes, dragging, hidden) is written.
 *
 * It is plain JSON (version 1, as before), so older saves open unchanged and any JSON reader can read it.
 * A file the merge driver couldn't merge fully also lists its `conflicts`; the app offers to settle them on open.
 */
export type ModelFile = SavedModel & { conflicts?: MergeConflict[] }

/** Keys that come first, in this order (the rest follow alphabetically). */
const KEY_ORDER = [
  'version', 'meta', 'nodes', 'edges',
  'id', 'type', 'kind', 'prefix', 'name', 'label', 'local', 'property', 'propertyKind',
  'source', 'sourceHandle', 'target', 'targetHandle', 'position', 'x', 'y',
  'range', 'required', 'multiple', 'key', 'quantifier', 'filler', 'count', 'value', 'lang',
  'cardinality', 'inverse', 'baseIri', 'namespace',
  'description', 'data',
]
const RANK = new Map(KEY_ORDER.map((k, i) => [k, i]))

/** fields React Flow (or the canvas) adds while drawing */
const NODE_KEYS = ['id', 'type', 'position', 'data'] as const
const EDGE_KEYS = ['id', 'source', 'sourceHandle', 'target', 'targetHandle', 'type', 'data'] as const

/** positions and offsets that are rounded to whole pixels */
const POINT_KEYS = new Set(['position', 'labelOffset', 'bend'])

/** a value printed on one line when its one-line form is at most this long */
const INLINE = 100

const sortKeys = (keys: string[]) =>
  keys.sort((a, b) => (RANK.get(a) ?? 999) - (RANK.get(b) ?? 999) || (a < b ? -1 : a > b ? 1 : 0))

/** The model as it is written: only what the model is, in a fixed shape. */
export function canonicalModel(m: ModelFile): ModelFile {
  const pick = (x: object, keys: readonly string[]) => {
    const out: Record<string, unknown> = {}
    for (const k of keys) if ((x as Record<string, unknown>)[k] !== undefined) out[k] = (x as Record<string, unknown>)[k]
    return out
  }
  const { meta, nodes, edges, version: _v, ...rest } = m
  return normalise({
    ...rest,
    version: 1,
    meta,
    nodes: nodes.map((n) => pick(n, NODE_KEYS)),
    edges: edges.map((e) => pick(e, EDGE_KEYS)),
  }) as ModelFile
}

/** drop undefined, round points, keep everything else as it is */
function normalise(v: unknown, key = ''): unknown {
  if (Array.isArray(v)) return v.map((x) => normalise(x))
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v)) {
      if (x === undefined) continue
      out[k] = normalise(x, k)
    }
    if (POINT_KEYS.has(key) && typeof out.x === 'number' && typeof out.y === 'number') {
      out.x = Math.round(out.x as number)
      out.y = Math.round(out.y as number)
    }
    return out
  }
  return v
}

/** The text of the saved file. */
export function toModelFile(m: ModelFile): string {
  return write(canonicalModel(m), '') + '\n'
}

function oneLine(v: unknown): string {
  if (Array.isArray(v)) return v.length ? `[${v.map(oneLine).join(', ')}]` : '[]'
  if (v && typeof v === 'object') {
    const keys = sortKeys(Object.keys(v))
    return keys.length ? `{ ${keys.map((k) => `${JSON.stringify(k)}: ${oneLine((v as Record<string, unknown>)[k])}`).join(', ')} }` : '{}'
  }
  return JSON.stringify(v ?? null)
}

function write(v: unknown, indent: string): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null)
  const flat = oneLine(v)
  // the top-level lists of elements always get a line per element
  if (flat.length <= INLINE && indent.length > 2) return flat
  const inner = indent + '  '
  if (Array.isArray(v)) {
    if (!v.length) return '[]'
    return `[\n${v.map((x) => inner + write(x, inner)).join(',\n')}\n${indent}]`
  }
  const keys = sortKeys(Object.keys(v))
  if (!keys.length) return '{}'
  return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${write((v as Record<string, unknown>)[k], inner)}`).join(',\n')}\n${indent}}`
}

/** true for anything that looks like a saved model (version 1) */
export function isSavedModel(x: unknown): x is ModelFile {
  if (typeof x !== 'object' || x === null) return false
  const m = x as Record<string, unknown>
  return m.version === 1 && Array.isArray(m.nodes) && Array.isArray(m.edges) && typeof m.meta === 'object' && m.meta !== null
}

/** Read a saved model file (any version-1 save, old or new). Throws with a plain message when it isn't one. */
export function parseModelFile(text: string): ModelFile {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('Not an Ontology Modeler file (it isn’t JSON)')
  }
  if (!isSavedModel(parsed)) throw new Error('Not an Ontology Modeler file')
  return parsed
}

/** The file name Save suggests: `<name>.ontology.json` (the merge driver is set up for this ending). */
export const modelFileName = (base: string) => `${base || 'model'}.ontology.json`
