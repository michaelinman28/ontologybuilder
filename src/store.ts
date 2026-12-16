import { create } from 'zustand'
import { autoPropName, bestHandles, ontologyOnly } from './lib/model'
import { withDefaultCustomProperties } from './lib/annotations'
import { persist } from 'zustand/middleware'
import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type XYPosition,
} from '@xyflow/react'
import type {
  LineStyle,
  AppEdge,
  AppNode,
  ClassData,
  EdgeData,
  EnumData,
  IndividualData,
  OntologyMeta,
  Restriction,
  SavedModel,
  CommentThread,
} from './types'
import { cleanThreads } from './lib/comments'
import { autoSnapshot } from './lib/versions'
import { toLocalName, uid } from './lib/names'
import type { FocusDepth } from './lib/focus'
import { assertionCandidates, propKey } from './lib/properties'
import { SAMPLE_MODEL } from './lib/sample'
import { edgesFor, mapResult, ReasonerUnavailable, runReasoner, withoutAccepted, type Acceptable, type DataCheck, type Inferences } from './lib/reasoner'
import { toTurtle } from './lib/turtle'

export type LinkKind = 'objectProperty' | 'subClassOf'
export type PropertyLayout = 'attached' | 'inside' | 'graph'

type State = {
  meta: OntologyMeta
  nodes: AppNode[]
  edges: AppEdge[]
  /** What a new class→class connection becomes. */
  newLinkKind: LinkKind

  onNodesChange: (changes: NodeChange<AppNode>[]) => void
  onEdgesChange: (changes: EdgeChange<AppEdge>[]) => void
  onConnect: (c: Connection) => void
  /** Link two classes with `preferred` (object property or subclass). */
  addLink: (c: Connection, preferred: LinkKind, selectNew?: boolean) => void
  /** Create a new class directly below `parentId` as its subclass. */
  addSubclass: (parentId: string) => void
  /** Create a new class on `side` of `sourceId`, linked from that side by an object property; the new class is selected. */
  addRelatedClass: (sourceId: string, side: Side) => string | undefined
  /** Create a new class above `childId` and make it the child's superclass. */
  addSuperclass: (childId: string, side?: Side) => string | undefined

  addClass: (pos: XYPosition) => void
  /** Create an individual at `pos`, or next to `classId` as an instance of it; it is selected and its id returned. */
  addIndividual: (pos: XYPosition | null, classId?: string, side?: Side) => string | undefined
  updateIndividual: (id: string, patch: Partial<IndividualData>) => void
  /** mark two individuals as the same thing (or not); both are updated */
  setSameAs: (a: string, b: string, on: boolean) => void
  /** mark two individuals as certainly different (or not); both are updated */
  setDifferentFrom: (a: string, b: string, on: boolean) => void
  addEnum: (pos: XYPosition) => void
  updateEnum: (id: string, patch: Partial<EnumData>) => void
  /** Create an enumeration next to a class and make it the type of one of its data properties. */
  createEnumForProperty: (classId: string, propId: string) => void
  updateClass: (id: string, patch: Partial<ClassData>) => void
  updateEdge: (id: string, patch: Partial<EdgeData>) => void
  /** Move a link's ends to other dots (or other nodes of the same kind); refused if the link would no longer make sense. */
  reconnectEdge: (id: string, c: Connection) => boolean
  /**
   * Move every node to reduce overlaps and crossing links (ELK layered layout); one undo step. `beforeApply` runs
   * once the layout is worked out, just before it is applied (e.g. to make it part of the previous undo step).
   */
  autoOrganize: (beforeApply?: () => void) => Promise<void>
  /** Re-attach links to the sides of their nodes that face each other (all links when no ids are given). */
  tidyEdgeSides: (ids?: string[]) => void
  /** mark two classes as disjoint (or not); both classes are updated */
  setDisjoint: (a: string, b: string, on: boolean) => void
  removeElement: (id: string) => void
  select: (id: string) => void

  setMeta: (patch: Partial<OntologyMeta>) => void
  setNewLinkKind: (k: LinkKind) => void
  /** where data properties are drawn: in their own box attached below the class, or inside the class box */
  propertyLayout: PropertyLayout
  setPropertyLayout: (l: PropertyLayout) => void
  /** the details panel floats as a window (null = docked on the right) */
  inspectorFloat: { x: number; y: number; w: number; h: number } | null
  setInspectorFloat: (r: { x: number; y: number; w: number; h: number } | null) => void
  /** last floating position/size, reused when the panel is popped out again */
  inspectorLastFloat: { x: number; y: number; w: number; h: number } | null
  paletteCollapsed: boolean
  /** the details panel is hidden (a strip on wide screens, a button on narrow ones) */
  inspectorCollapsed: boolean
  setInspectorCollapsed: (c: boolean) => void
  /** the left panel's tab: the building palette or the class tree */
  leftTab: 'build' | 'tree'
  setLeftTab: (t: 'build' | 'tree') => void
  /** show only this element and its neighbours within `depth` steps (a view setting: not saved, not undone) */
  focus: { id: string; depth: FocusDepth } | null
  setFocus: (f: { id: string; depth: FocusDepth } | null) => void
  setPaletteCollapsed: (c: boolean) => void
  /** the reasoner's last findings (not saved, not part of undo) */
  inference: Inferences | null
  /** a reasoning run is in progress */
  reasoning: boolean
  /** why the last run failed; unavailable = the service isn't running */
  reasonError: { message: string; unavailable: boolean; autoOff?: boolean } | null
  /** draw inferred links on the canvas */
  showInferred: boolean
  setShowInferred: (v: boolean) => void
  /** send the model to the reasoner and keep what it finds */
  reason: () => Promise<void>
  clearInference: () => void
  /** state inferences in the model (instance-of, subclass and fact links); one undo step */
  acceptInferences: (items: Acceptable[]) => void
  /** the Vocabularies dialog is open */
  vocabularyDialog: boolean
  setVocabularyDialog: (open: boolean) => void

  // ---------- comments and history ----------
  /** review threads on the model and its elements: saved and undone with the model, never exported to OWL */
  comments: CommentThread[]
  setComments: (threads: CommentThread[]) => void
  /** the name comments are signed with (asked once; kept in this browser only) */
  commentAuthor: string
  setCommentAuthor: (name: string) => void
  /** the list of all comment threads */
  commentsPanel: boolean
  setCommentsPanel: (open: boolean) => void
  /** the History dialog (named versions) */
  historyDialog: boolean
  setHistoryDialog: (open: boolean) => void
  /** put an outside vocabulary's class on the canvas (selects it; an existing one is selected instead) */
  addOutsideClass: (name: string) => void
  /** run the reasoner a moment after each edit */
  autoReason: boolean
  setAutoReason: (on: boolean) => void
  /** let the data check count what the reasoner inferred, while its results are up to date */
  checkInferred: boolean
  setCheckInferred: (on: boolean) => void
  /** the SHACL check of the individuals, kept up to date as the model changes (not saved, not part of undo) */
  dataCheck: DataCheck | null
  checkingData: boolean
  dataCheckError: string | null
  /** validate the individuals against the shapes generated from the model, unless that model was just checked */
  checkData: () => Promise<void>
  /** how links are drawn unless a link sets its own line style */
  defaultLineStyle: LineStyle
  setDefaultLineStyle: (l: LineStyle) => void
  /** graph view: where the user dragged each data property's datatype box (by property id) */
  propNodePositions: Record<string, XYPosition>
  /** an element just created from a menu: the panel selects its whole name so typing replaces it (not saved) */
  selectNameOf: string | null
  setPropNodePosition: (propId: string, p: XYPosition) => void
  /** replace the canvas with `m`; the canvas as it was is kept as an automatic version (`snapshotLabel` names it) */
  load: (m: SavedModel, snapshotLabel?: string) => void
  clear: () => void
}

/** Pick the facing sides of two nodes, so links made without a handle still look tidy. */

/** First position around `anchor` (below, above, right, left, then further out) that doesn't overlap a node. */
function freeSpotNear(anchor: AppNode, nodes: AppNode[]): XYPosition {
  const W = 200
  const H = 130
  const size = (n: AppNode) => ({ w: n.measured?.width ?? 190, h: n.measured?.height ?? 90 })
  const overlaps = (x: number, y: number) =>
    nodes.some((n) => {
      const s = size(n)
      return x < n.position.x + s.w + 20 && x + W + 20 > n.position.x && y < n.position.y + s.h + 20 && y + H + 20 > n.position.y
    })
  const a = size(anchor)
  for (let ring = 1; ring <= 6; ring++) {
    const d = ring * 40
    const candidates: XYPosition[] = [
      { x: anchor.position.x, y: anchor.position.y + a.h + d },
      { x: anchor.position.x, y: anchor.position.y - H - d },
      { x: anchor.position.x + a.w + d, y: anchor.position.y },
      { x: anchor.position.x - W - d, y: anchor.position.y },
    ]
    const free = candidates.find((c) => !overlaps(c.x, c.y))
    if (free) return free
  }
  return { x: anchor.position.x, y: anchor.position.y + a.h + 280 }
}

export type Side = 't' | 'r' | 'b' | 'l' | 'tr' | 'br' | 'bl' | 'tl'
export const SIDES: Side[] = ['t', 'r', 'b', 'l', 'tr', 'br', 'bl', 'tl']
const OPPOSITE: Record<Side, Side> = { t: 'b', r: 'l', b: 't', l: 'r', tr: 'bl', br: 'tl', bl: 'tr', tl: 'br' }

/** A free spot for a new class on the `side` of `anchor`, moving further out / sideways until nothing overlaps. */
function spotOnSide(anchor: AppNode, side: Side, nodes: AppNode[]): XYPosition {
  const W = 190
  const H = 90
  const size = (n: AppNode) => ({ w: n.measured?.width ?? 190, h: n.measured?.height ?? 90 })
  const overlaps = (p: XYPosition) =>
    nodes.some((n) => {
      const s = size(n)
      return p.x < n.position.x + s.w + 30 && p.x + W + 30 > n.position.x && p.y < n.position.y + s.h + 30 && p.y + H + 30 > n.position.y
    })
  const a = size(anchor)
  const { x, y } = anchor.position
  if (side.length === 2) {
    // diagonal: step out along both axes
    const right = side[1] === 'r'
    const up = side[0] === 't'
    for (let out = 0; out < 6; out++) {
      const p = {
        x: right ? x + a.w + 100 + out * 90 : x - W - 100 - out * 90,
        y: up ? y - H - 80 - out * 80 : y + a.h + 80 + out * 80,
      }
      if (!overlaps(p)) return p
    }
    return { x: right ? x + a.w + 100 : x - W - 100, y: up ? y - H - 80 : y + a.h + 80 }
  }
  for (let out = 0; out < 5; out++) {
    for (const shift of [0, 1, -1, 2, -2]) {
      const p =
        side === 'r' ? { x: x + a.w + 150 + out * 120, y: y + shift * 130 }
        : side === 'l' ? { x: x - W - 150 - out * 120, y: y + shift * 130 }
        : side === 't' ? { x: x + shift * 230, y: y - H - 130 - out * 110 }
        : { x: x + shift * 230, y: y + a.h + 130 + out * 110 }
      if (!overlaps(p)) return p
    }
  }
  return side === 'r' ? { x: x + a.w + 150, y } : side === 'l' ? { x: x - W - 150, y } : side === 't' ? { x, y: y - H - 130 } : { x, y: y + a.h + 130 }
}


/**
 * After a property was renamed (and nothing else still uses the old name), point sub-properties and class
 * restrictions that named it at the new name.
 */
function renamePropertyRefs(nodes: AppNode[], edges: AppEdge[], kind: 'object' | 'data', from: string, to: string) {
  const old = propKey(from)
  if (!from.trim() || !to.trim() || old === propKey(to)) return { nodes, edges }
  const stillUsed =
    kind === 'object'
      ? edges.some((e) => e.data?.kind === 'objectProperty' && (propKey(e.data.label) === old || propKey(e.data.inverse) === old))
      : nodes.some((n) => n.type === 'class' && n.data.dataProperties.some((p) => propKey(p.name) === old))
  if (stillUsed) return { nodes, edges }
  const matches = (name?: string) => !!name && propKey(name) === old
  const renameR = (r: Restriction): Restriction => ({
    ...r,
    ...(r.propertyKind === kind && matches(r.property) ? { property: to } : {}),
    ...(kind === 'object' && r.fillerExpr?.op === 'nested' && matches(r.fillerExpr.property) ? { fillerExpr: { ...r.fillerExpr, property: to } } : {}),
  })
  return {
    nodes: nodes.map((n) => {
      // individuals' values, negative facts and class-expression types that use the renamed property
      if (n.type === 'individual') {
        const touchV = kind === 'data' && n.data.values.some((v) => matches(v.property))
        const touchN = n.data.negatives?.some((f) => f.kind === kind && matches(f.property))
        const touchT = n.data.typeRestrictions?.some((r) => (r.propertyKind === kind && matches(r.property)) || (kind === 'object' && r.fillerExpr?.op === 'nested' && matches(r.fillerExpr.property)))
        if (!touchV && !touchN && !touchT) return n
        return {
          ...n,
          data: {
            ...n.data,
            values: touchV ? n.data.values.map((v) => (matches(v.property) ? { ...v, property: to } : v)) : n.data.values,
            ...(touchN ? { negatives: n.data.negatives!.map((f) => (f.kind === kind && matches(f.property) ? { ...f, property: to } : f)) } : {}),
            ...(touchT ? { typeRestrictions: n.data.typeRestrictions!.map(renameR) } : {}),
          },
        }
      }
      if (n.type !== 'class') return n
      const rs = n.data.restrictions
      const touchR = rs?.some((r) => (r.propertyKind === kind && matches(r.property)) || (kind === 'object' && r.fillerExpr?.op === 'nested' && matches(r.fillerExpr.property)))
      const touchP = kind === 'data' && n.data.dataProperties.some((p) => matches(p.superProperty) || matches(p.equivalentProperty))
      if (!touchR && !touchP) return n
      return {
        ...n,
        data: {
          ...n.data,
          ...(touchR ? { restrictions: rs!.map(renameR) } : {}),
          ...(touchP
            ? {
                dataProperties: n.data.dataProperties.map((p) => ({
                  ...p,
                  ...(matches(p.superProperty) ? { superProperty: to } : {}),
                  ...(matches(p.equivalentProperty) ? { equivalentProperty: to } : {}),
                })),
              }
            : {}),
        },
      }
    }),
    edges:
      kind === 'object'
        ? edges.map((e) => {
            if (!e.data) return e
            // assertions between individuals that use the renamed property
            if (e.data.kind === 'assertion') return matches(e.data.label) ? { ...e, data: { ...e.data, label: to } } : e
            const touch = matches(e.data.superProperty) || matches(e.data.equivalentProperty) || e.data.chains?.some((c) => c.some(matches))
            if (!touch) return e
            return {
              ...e,
              data: {
                ...e.data,
                ...(matches(e.data.superProperty) ? { superProperty: to } : {}),
                ...(matches(e.data.equivalentProperty) ? { equivalentProperty: to } : {}),
                ...(e.data.chains ? { chains: e.data.chains.map((c) => c.map((s) => (matches(s) ? to : s))) } : {}),
              },
            }
          })
        : edges,
  }
}

/** add or remove a symmetric link between two individuals (sameAs / differentFrom) on both of them */
function pairwise(nodes: AppNode[], field: 'sameAs' | 'differentFrom', a: string, b: string, on: boolean): AppNode[] {
  if (a === b) return nodes
  return nodes.map((n) => {
    if (n.type !== 'individual' || (n.id !== a && n.id !== b)) return n
    const other = n.id === a ? b : a
    const list = (n.data[field] ?? []).filter((x) => x !== other)
    const next = on ? [...list, other] : list
    return { ...n, data: { ...n.data, [field]: next.length ? next : undefined } }
  })
}

const deselectAll =<T extends { selected?: boolean }>(items: T[]): T[] =>
  items.map((i) => (i.selected ? { ...i, selected: false } : i))

/** the model (as Turtle) whose data check is running, so a newer edit's check wins */
let dataCheckRunning: string | null = null

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      meta: withDefaultCustomProperties(SAMPLE_MODEL.meta),
      nodes: SAMPLE_MODEL.nodes,
      edges: SAMPLE_MODEL.edges,
      newLinkKind: 'objectProperty',
      propertyLayout: 'graph',

      onNodesChange: (changes) => set({ nodes: applyNodeChanges(changes, get().nodes) }),
      onEdgesChange: (changes) => set({ edges: applyEdgeChanges(changes, get().edges) }),

      onConnect: (c) => get().addLink(c, get().newLinkKind),

      addLink: (c, preferred, selectNew = true) => {
        const { nodes, edges } = get()
        const self = c.source === c.target
        const src = nodes.find((n) => n.id === c.source)
        const tgt = nodes.find((n) => n.id === c.target)
        if (!src || !tgt || src.type === 'enum' || tgt.type === 'enum') return
        // with individuals the ends decide the kind: individual → class is "instance of", individual → individual an assertion
        if (src.type === 'individual' || tgt.type === 'individual') {
          const indToClass = src.type === 'individual' && tgt.type === 'class'
          const classToInd = src.type === 'class' && tgt.type === 'individual'
          if (indToClass || classToInd) {
            const [ind, cls] = indToClass ? [src.id, tgt.id] : [tgt.id, src.id]
            if (edges.some((e) => e.data?.kind === 'instanceOf' && e.source === ind && e.target === cls)) return
            const swap = classToInd
            const a = indToClass ? src : tgt
            const b = indToClass ? tgt : src
            const h = bestHandles(a, b)
            const edge: AppEdge = {
              id: uid('e'),
              source: ind,
              target: cls,
              sourceHandle: (swap ? c.targetHandle : c.sourceHandle) ?? h.sourceHandle,
              targetHandle: (swap ? c.sourceHandle : c.targetHandle) ?? h.targetHandle,
              type: 'labeled',
              selected: selectNew,
              data: { kind: 'instanceOf', label: '', cardinality: '0..*', inverse: '', description: '' },
            }
            set({ nodes: selectNew ? deselectAll(nodes) : nodes, edges: [...(selectNew ? deselectAll(edges) : edges), edge] })
            return
          }
          // two individuals: the first object property that fits their classes, else any
          const candidates = assertionCandidates(src.id, tgt.id, nodes, edges)
          const label = candidates.find((x) => x.fits)?.name ?? candidates[0]?.name ?? 'relatedTo'
          const auto = self ? { sourceHandle: 'r', targetHandle: 't' } : bestHandles(src, tgt)
          const edge: AppEdge = {
            ...c,
            sourceHandle: c.sourceHandle ?? auto.sourceHandle,
            targetHandle: c.targetHandle ?? auto.targetHandle,
            id: uid('e'),
            type: 'labeled',
            selected: selectNew,
            data: { kind: 'assertion', label, cardinality: '0..*', inverse: '', description: '' },
          }
          set({ nodes: selectNew ? deselectAll(nodes) : nodes, edges: [...(selectNew ? deselectAll(edges) : edges), edge] })
          return
        }
        const kind = preferred
        // a class can link to itself (e.g. Product compatibleWith Product), but can't be its own subclass
        if (self && kind === 'subClassOf') return
        // only one subClassOf link per pair
        if (kind === 'subClassOf' && edges.some((e) => e.data?.kind === 'subClassOf' && e.source === c.source && e.target === c.target)) return
        const label = kind === 'objectProperty' ? autoPropName(src.data.label, tgt.data.label, self) : ''
        const auto = self ? { sourceHandle: 'r', targetHandle: 't' } : bestHandles(src, tgt)
        const edge: AppEdge = {
          ...c,
          sourceHandle: c.sourceHandle ?? auto.sourceHandle,
          targetHandle: c.targetHandle ?? auto.targetHandle,
          id: uid('e'),
          type: 'labeled',
          selected: selectNew,
          data: { kind, label, cardinality: '0..*', inverse: '', description: '' },
        }
        set({
          nodes: selectNew ? deselectAll(nodes) : nodes,
          // appended, not React Flow's addEdge: that drops a link whose ends and dots match an existing one, so a
          // second property between the same two classes (or a second link from a class to itself) was lost
          edges: [...(selectNew ? deselectAll(edges) : edges), edge],
        })
      },

      addSubclass: (parentId) => {
        const parent = get().nodes.find((n) => n.id === parentId)
        if (!parent || parent.type !== 'class') return
        const siblings = get().edges.filter((e) => e.data?.kind === 'subClassOf' && e.target === parentId).length
        const id = uid('c')
        const node: AppNode = {
          id,
          type: 'class',
          position: { x: parent.position.x + siblings * 230, y: parent.position.y + 200 },
          selected: true,
          data: { label: `${parent.data.label}Subclass${siblings + 1}`, description: '', dataProperties: [] },
        }
        const edge: AppEdge = {
          id: uid('e'),
          source: id,
          target: parentId,
          sourceHandle: 't',
          targetHandle: 'b',
          type: 'labeled',
          data: { kind: 'subClassOf', label: '', cardinality: '0..*', inverse: '', description: '' },
        }
        set({ nodes: [...deselectAll(get().nodes), node], edges: [...deselectAll(get().edges), edge] })
      },

      addRelatedClass: (sourceId, side) => {
        const { nodes, edges } = get()
        const src = nodes.find((n) => n.id === sourceId)
        if (!src || src.type !== 'class') return
        const n = nodes.filter((x) => x.type === 'class').length + 1
        const id = uid('c')
        const label = `NewClass${n}`
        const node: AppNode = {
          id,
          type: 'class',
          position: spotOnSide(src, side, nodes),
          selected: true,
          data: { label, description: '', dataProperties: [] },
        }
        const edge: AppEdge = {
          id: uid('e'),
          source: sourceId,
          target: id,
          sourceHandle: side,
          targetHandle: OPPOSITE[side],
          type: 'labeled',
          data: { kind: 'objectProperty', label: autoPropName(src.data.label, label, false), cardinality: '0..*', inverse: '', description: '' },
        }
        set({ nodes: [...deselectAll(nodes), node], edges: [...deselectAll(edges), edge] })
        return id
      },

      addSuperclass: (childId, side = 't') => {
        const { nodes, edges } = get()
        const child = nodes.find((n) => n.id === childId)
        if (!child || child.type !== 'class') return
        const id = uid('c')
        const node: AppNode = {
          id,
          type: 'class',
          position: spotOnSide(child, side, nodes),
          selected: true,
          data: { label: `${child.data.label}Parent`, description: '', dataProperties: [] },
        }
        const edge: AppEdge = {
          id: uid('e'),
          source: childId,
          target: id,
          sourceHandle: side,
          targetHandle: OPPOSITE[side],
          type: 'labeled',
          data: { kind: 'subClassOf', label: '', cardinality: '0..*', inverse: '', description: '' },
        }
        set({ nodes: [...deselectAll(nodes), node], edges: [...deselectAll(edges), edge] })
        return id
      },

      addClass: (pos) => {
        const n = get().nodes.filter((x) => x.type === 'class').length + 1
        const node: AppNode = {
          id: uid('c'),
          type: 'class',
          position: pos,
          selected: true,
          data: { label: `NewClass${n}`, description: '', dataProperties: [] },
        }
        set({ nodes: [...deselectAll(get().nodes), node], edges: deselectAll(get().edges) })
      },

      addIndividual: (pos, classId, side = 'b') => {
        const { nodes, edges } = get()
        const cls = classId ? nodes.find((n) => n.id === classId && n.type === 'class') : undefined
        if (classId && !cls) return
        // patient1, patient2, … for a class's instances; individual1, … otherwise
        const base = cls ? toLocalName(cls.data.label, false) : 'individual'
        const taken = new Set(nodes.map((n) => n.data.label))
        let i = 1
        while (taken.has(`${base}${i}`)) i++
        const id = uid('in')
        const node: AppNode = {
          id,
          type: 'individual',
          position: cls ? spotOnSide(cls, side, nodes) : (pos ?? { x: 0, y: 0 }),
          selected: true,
          data: { label: `${base}${i}`, description: '', values: [] },
        }
        const newEdges = cls
          ? [
              {
                id: uid('e'),
                source: id,
                target: cls.id,
                sourceHandle: OPPOSITE[side],
                targetHandle: side,
                type: 'labeled' as const,
                data: { kind: 'instanceOf' as const, label: '', cardinality: '0..*' as const, inverse: '', description: '' },
              },
            ]
          : []
        set({ nodes: [...deselectAll(nodes), node], edges: [...deselectAll(edges), ...newEdges] })
        return id
      },

      updateIndividual: (id, patch) => {
        set({ nodes: get().nodes.map((n) => (n.id === id && n.type === 'individual' ? { ...n, data: { ...n.data, ...patch } } : n)) })
      },

      setSameAs: (a, b, on) => set({ nodes: pairwise(get().nodes, 'sameAs', a, b, on) }),
      setDifferentFrom: (a, b, on) => set({ nodes: pairwise(get().nodes, 'differentFrom', a, b, on) }),

      updateClass: (id, patch) => {
        const old = get().nodes.find((n) => n.id === id)
        const renamed = old && old.type === 'class' && patch.label !== undefined && patch.label !== old.data.label
        let nodes = get().nodes.map((n) => (n.id === id && n.type === 'class' ? { ...n, data: { ...n.data, ...patch } } : n))
        let edges = get().edges
        // data properties renamed in this change: keep sub-properties and restrictions pointing at them
        if (old?.type === 'class' && patch.dataProperties) {
          for (const p of patch.dataProperties) {
            const before = old.data.dataProperties.find((x) => x.id === p.id)
            if (before && before.name !== p.name) ({ nodes, edges } = renamePropertyRefs(nodes, edges, 'data', before.name, p.name))
          }
        }
        set({
          nodes,
          // object properties still carrying their automatic name (orderHasCustomer) follow the new class name
          edges: renamed
            ? edges.map((e) => {
                if ((e.source !== id && e.target !== id) || e.data?.kind !== 'objectProperty') return e
                const self = e.source === e.target
                const label = (nid: string, useNew: boolean) =>
                  nid === id ? (useNew ? patch.label! : old.data.label) : (get().nodes.find((n) => n.id === nid)?.data.label ?? '')
                return e.data.label === autoPropName(label(e.source, false), label(e.target, false), self)
                  ? { ...e, data: { ...e.data, label: autoPropName(label(e.source, true), label(e.target, true), self) } }
                  : e
              })
            : edges,
        })
      },

      addEnum: (pos) => {
        const n = get().nodes.filter((x) => x.type === 'enum').length + 1
        const node: AppNode = {
          id: uid('en'),
          type: 'enum',
          position: pos,
          selected: true,
          data: { label: `NewEnum${n}`, description: '', values: ['valueA', 'valueB'] },
        }
        set({ nodes: [...deselectAll(get().nodes), node], edges: deselectAll(get().edges) })
      },

      createEnumForProperty: (classId, propId) => {
        const cls = get().nodes.find((n) => n.id === classId)
        if (!cls || cls.type !== 'class') return
        const prop = cls.data.dataProperties.find((p) => p.id === propId)
        const enumId = uid('en')
        // e.g. Order.status → OrderStatus, placed to the left of the class
        const label = toLocalName(`${cls.data.label} ${prop?.name || 'Values'}`, true)
        const node: AppNode = {
          id: enumId,
          type: 'enum',
          position: freeSpotNear(cls, get().nodes),
          data: { label, description: '', values: ['valueA', 'valueB'] },
        }
        set({
          nodes: [
            ...get().nodes.map((n) =>
              n.id === classId && n.type === 'class'
                ? {
                    ...n,
                    data: {
                      ...n.data,
                      dataProperties: n.data.dataProperties.map((p) =>
                        p.id === propId ? { ...p, range: `enum:${enumId}` as const } : p,
                      ),
                    },
                  }
                : n,
            ),
            node,
          ],
        })
      },

      updateEnum: (id, patch) =>
        set({
          nodes: get().nodes.map((n) => (n.id === id && n.type === 'enum' ? { ...n, data: { ...n.data, ...patch } } : n)),
        }),

      updateEdge: (id, patch) => {
        const before = get().edges.find((e) => e.id === id)?.data
        let edges = get().edges.map((e) =>
          e.id === id && e.data && !(patch.kind === 'subClassOf' && e.source === e.target) ? { ...e, data: { ...e.data, ...patch } } : e,
        )
        let nodes = get().nodes
        // a renamed property (or inverse name) keeps its sub-properties and restrictions
        if (before?.kind === 'objectProperty') {
          if (patch.label !== undefined) ({ nodes, edges } = renamePropertyRefs(nodes, edges, 'object', before.label, patch.label))
          if (patch.inverse !== undefined) ({ nodes, edges } = renamePropertyRefs(nodes, edges, 'object', before.inverse, patch.inverse))
        }
        set({ nodes, edges })
      },

      reconnectEdge: (id, c) => {
        const { nodes, edges } = get()
        const e = edges.find((x) => x.id === id)
        const src = nodes.find((n) => n.id === c.source)
        const tgt = nodes.find((n) => n.id === c.target)
        if (!e?.data || !src || !tgt) return false
        const kind = e.data.kind
        // each kind of link keeps the kinds of ends it is made for
        const ends: Record<string, [string, string]> = {
          objectProperty: ['class', 'class'],
          subClassOf: ['class', 'class'],
          instanceOf: ['individual', 'class'],
          assertion: ['individual', 'individual'],
        }
        if (src.type !== ends[kind][0] || tgt.type !== ends[kind][1]) return false
        if (c.source === c.target && (kind === 'subClassOf' || c.sourceHandle === c.targetHandle)) return false
        set({
          edges: edges.map((x) =>
            x.id === id
              ? { ...x, source: c.source, target: c.target, sourceHandle: c.sourceHandle ?? null, targetHandle: c.targetHandle ?? null }
              : x,
          ),
        })
        return true
      },

      autoOrganize: async (beforeApply) => {
        const { nodes, edges, propertyLayout } = get()
        if (!nodes.length) return
        const { autoLayout } = await import('./lib/autoLayout')
        const { positions, propPositions } = await autoLayout(nodes, edges, propertyLayout === 'graph')
        beforeApply?.()
        set({
          nodes: get().nodes.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n)),
          // a fresh layout starts from plain lines with their labels on them
          edges: get().edges.map((e) => (e.data && (e.data.bend || e.data.labelOffset) ? { ...e, data: { ...e.data, bend: undefined, labelOffset: undefined } } : e)),
          propNodePositions: propertyLayout === 'graph' ? { ...get().propNodePositions, ...propPositions } : get().propNodePositions,
        })
        get().tidyEdgeSides()
      },

      tidyEdgeSides: (ids) => {
        const byId = new Map(get().nodes.map((n) => [n.id, n]))
        set({
          edges: get().edges.map((e) => {
            if ((ids && !ids.includes(e.id)) || e.source === e.target) return e
            const a = byId.get(e.source)
            const b = byId.get(e.target)
            if (!a || !b) return e
            const h = bestHandles(a, b)
            return h.sourceHandle === e.sourceHandle && h.targetHandle === e.targetHandle ? e : { ...e, ...h }
          }),
        })
      },

      setDisjoint: (a, b, on) => {
        if (a === b) return
        set({
          nodes: get().nodes.map((n) => {
            if (n.type !== 'class' || (n.id !== a && n.id !== b)) return n
            const other = n.id === a ? b : a
            const list = (n.data.disjointWith ?? []).filter((x) => x !== other)
            return { ...n, data: { ...n.data, disjointWith: on ? [...list, other] : list } }
          }),
        })
      },

      removeElement: (id) =>
        set({
          // properties typed by a deleted enumeration fall back to string
          nodes: get()
            .nodes.filter((n) => n.id !== id)
            .map((n) =>
              n.type === 'individual' && (n.data.sameAs?.includes(id) || n.data.differentFrom?.includes(id) || n.data.negatives?.some((f) => f.target === id))
                ? {
                    ...n,
                    data: {
                      ...n.data,
                      sameAs: n.data.sameAs?.filter((x) => x !== id),
                      differentFrom: n.data.differentFrom?.filter((x) => x !== id),
                      negatives: n.data.negatives?.filter((f) => f.target !== id),
                    },
                  }
                : n,
            )
            .map((n) =>
              n.type === 'class' && n.data.disjointWith?.includes(id)
                ? { ...n, data: { ...n.data, disjointWith: n.data.disjointWith.filter((x) => x !== id) } }
                : n,
            )
            .map((n) =>
              n.type === 'class' && n.data.dataProperties.some((p) => p.range === `enum:${id}`)
                ? {
                    ...n,
                    data: {
                      ...n.data,
                      dataProperties: n.data.dataProperties.map((p) =>
                        p.range === `enum:${id}` ? { ...p, range: 'string' as const } : p,
                      ),
                    },
                  }
                : n,
            ),
          edges: get().edges.filter((e) => e.id !== id && e.source !== id && e.target !== id),
        }),

      select: (id) =>
        // only the elements whose selection changes are replaced, so a big canvas redraws two nodes, not all of them
        set({
          nodes: get().nodes.map((n) => (!!n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })),
          edges: get().edges.map((e) => (!!e.selected === (e.id === id) ? e : { ...e, selected: e.id === id })),
        }),

      setMeta: (patch) => set({ meta: { ...get().meta, ...patch } }),
      setNewLinkKind: (k) => set({ newLinkKind: k }),
      setPropertyLayout: (l) => set({ propertyLayout: l }),
      defaultLineStyle: 'curved',
      inspectorFloat: null,
      inspectorLastFloat: null,
      setInspectorFloat: (r) => set(r ? { inspectorFloat: r, inspectorLastFloat: r } : { inspectorFloat: null }),
      paletteCollapsed: false,
      inspectorCollapsed: false,
      setInspectorCollapsed: (c) => set({ inspectorCollapsed: c }),
      leftTab: 'build',
      setLeftTab: (t) => set({ leftTab: t }),
      focus: null,
      setFocus: (f) => set({ focus: f }),
      setPaletteCollapsed: (c) => set({ paletteCollapsed: c }),
      inference: null,
      reasoning: false,
      reasonError: null,
      showInferred: true,
      setShowInferred: (v) => set({ showInferred: v }),
      reason: async () => {
        if (get().reasoning) return
        const { meta, nodes, edges } = get()
        const turtle = toTurtle(meta, nodes, edges)
        set({ reasoning: true, reasonError: null })
        try {
          const result = await runReasoner(turtle)
          set({ inference: mapResult(result, turtle, meta, nodes), reasoning: false })
        } catch (e) {
          const unavailable = e instanceof ReasonerUnavailable
          const autoOff = unavailable && get().autoReason
          set({
            reasoning: false,
            reasonError: { message: e instanceof Error ? e.message : String(e), unavailable, autoOff },
            // with the service down, reasoning after edits would fail on every edit
            ...(unavailable ? { autoReason: false } : {}),
          })
        }
      },
      clearInference: () => set({ inference: null, reasonError: null }),
      acceptInferences: (items) => {
        const { meta, nodes, edges, inference } = get()
        const added = edgesFor(items, nodes, edges, () => uid('e'))
        if (!inference) return
        const newEdges = [...edges, ...added]
        // stating what already follows changes no conclusion: up-to-date results stay up to date
        const current = inference.turtle === toTurtle(meta, nodes, edges)
        const rest = withoutAccepted(inference, items)
        set({ edges: newEdges, inference: current ? { ...rest, turtle: toTurtle(meta, nodes, newEdges) } : rest })
      },
      vocabularyDialog: false,
      setVocabularyDialog: (open) => set({ vocabularyDialog: open }),
      comments: [],
      setComments: (threads) => set({ comments: threads }),
      commentAuthor: '',
      setCommentAuthor: (name) => set({ commentAuthor: name.trim() }),
      commentsPanel: false,
      setCommentsPanel: (open) => set({ commentsPanel: open }),
      historyDialog: false,
      setHistoryDialog: (open) => set({ historyDialog: open }),
      addOutsideClass: (name) => {
        const { nodes, edges } = get()
        const existing = nodes.find((n) => n.type === 'class' && n.data.label.trim() === name)
        if (existing) return get().select(existing.id)
        // to the right of everything, near the top
        const right = nodes.length ? Math.max(...nodes.map((n) => n.position.x + (n.measured?.width ?? 200))) + 60 : 0
        const top = nodes.length ? Math.min(...nodes.map((n) => n.position.y)) : 0
        const placed = nodes.filter((n) => n.position.x >= right - 1).length
        const node: AppNode = {
          id: uid('c'),
          type: 'class',
          position: { x: right, y: top + placed * 90 },
          selected: true,
          data: { label: name, description: '', dataProperties: [] },
        }
        set({ nodes: [...deselectAll(nodes), node], edges: deselectAll(edges) })
      },
      autoReason: false,
      setAutoReason: (on) => set({ autoReason: on }),
      checkInferred: true,
      setCheckInferred: (on) => set({ checkInferred: on }),
      dataCheck: null,
      checkingData: false,
      dataCheckError: null,
      checkData: async () => {
        const { meta, nodes, edges } = get()
        if (!nodes.some((n) => n.type === 'individual')) {
          if (get().dataCheck || get().dataCheckError) set({ dataCheck: null, dataCheckError: null })
          return
        }
        // the Turtle export is the model's meaning: moving or selecting things doesn't change it
        const turtle = toTurtle(meta, nodes, edges)
        // the reasoner's findings count when asked for and they are about this model
        const { inference, checkInferred } = get()
        const inferred = checkInferred && inference?.consistent && inference.turtle === turtle ? { types: inference.types, facts: inference.facts } : undefined
        const key = inferred ? `${turtle}\n# with inferences ${inference!.types.length}/${inference!.facts.length}` : turtle
        if (key === get().dataCheck?.key || key === dataCheckRunning) return
        dataCheckRunning = key
        set({ checkingData: true })
        try {
          // loaded on first use: the SHACL engine isn't needed until there are individuals
          const { checkDataLocally } = await import('./lib/shaclLocal')
          const result = await checkDataLocally(meta, nodes, edges, key, inferred)
          if (dataCheckRunning === key) set({ dataCheck: result, dataCheckError: null, checkingData: false })
        } catch (e) {
          if (dataCheckRunning === key) set({ dataCheckError: e instanceof Error ? e.message : String(e), checkingData: false })
        } finally {
          if (dataCheckRunning === key) dataCheckRunning = null
        }
      },
      setDefaultLineStyle: (l) => set({ defaultLineStyle: l }),
      propNodePositions: {},
      selectNameOf: null,
      setPropNodePosition: (propId, p) => set({ propNodePositions: { ...get().propNodePositions, [propId]: p } }),
      load: (m, snapshotLabel) => {
        // a save point first: the canvas is about to be replaced
        autoSnapshot(toSavedModel(), snapshotLabel ?? `Before opening “${m.meta?.name || 'a model'}”`)
        const o = ontologyOnly(m.meta, m.nodes, m.edges)
        set({ comments: cleanThreads(m.comments), meta: withDefaultCustomProperties(o.meta), nodes: deselectAll(o.nodes), edges: deselectAll(o.edges), inference: null, reasonError: null, dataCheck: null, dataCheckError: null, focus: null })
      },
      clear: () => {
        autoSnapshot(toSavedModel(), 'Before clearing the canvas')
        set({ nodes: [], edges: [], comments: [], inference: null, dataCheck: null, focus: null })
      },
    }),
    {
      name: 'ontology-modeler',
      // selection is not persisted, so a reload starts with nothing selected
      // models saved before the standard custom properties existed get them on next open
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<typeof current>
        // models stored before the business layer and API settings were removed are cleaned on load
        const o = ontologyOnly(p.meta ?? current.meta, p.nodes ?? current.nodes, p.edges ?? current.edges)
        return { ...current, ...p, meta: withDefaultCustomProperties(o.meta), nodes: o.nodes, edges: o.edges, comments: cleanThreads(p.comments) }
      },
      partialize: (s) => ({
        meta: s.meta,
        nodes: deselectAll(s.nodes),
        edges: deselectAll(s.edges),
        newLinkKind: s.newLinkKind,
        propertyLayout: s.propertyLayout,
        defaultLineStyle: s.defaultLineStyle,
        inspectorFloat: s.inspectorFloat,
        inspectorLastFloat: s.inspectorLastFloat,
        paletteCollapsed: s.paletteCollapsed,
        inspectorCollapsed: s.inspectorCollapsed,
        leftTab: s.leftTab,
        propNodePositions: s.propNodePositions,
        autoReason: s.autoReason,
        checkInferred: s.checkInferred,
        comments: s.comments,
        commentAuthor: s.commentAuthor,
      }),
    },
  ),
)

export function toSavedModel(): SavedModel {
  const { meta, nodes, edges, comments } = useStore.getState()
  return {
    version: 1,
    ...(comments.length ? { comments } : {}),
    meta,
    nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data }) as AppNode),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle, type, data }) => ({
      id, source, target, sourceHandle, targetHandle, type, data,
    })),
  }
}
