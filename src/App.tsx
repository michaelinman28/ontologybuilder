import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isDerivedId, propertyGraph, type DataPropEdgeT, type DatatypeNodeT } from './lib/propertyGraph'
import { ContextMenu, type MenuState, type MenuTarget } from './components/ContextMenu'
import {
  type OnConnectEnd,
  Background,
  ConnectionMode,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChange,
  type NodeChange,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useShallow } from 'zustand/react/shallow'
import { toTurtle } from './lib/turtle'
import { SIDES, useStore, type Side } from './store'
import { nodeTypes } from './components/Nodes'
import { EdgeMarkers, edgeTypes } from './components/LabeledEdge'
import { inferredEdges, isInferredId, type InferredEdgeT } from './components/InferredEdge'
import { DND_TYPE, Palette } from './components/Palette'
import { Inspector, VocabularyTermLists } from './components/Inspector'
import { Toolbar } from './components/Toolbar'
import { ENUM_COLOR, INDIVIDUAL_COLOR, type AppEdge, type AppNode } from './types'
import { adjacency, neighbourhood, type FocusDepth } from './lib/focus'
import { ComparePanel, decorateForCompare, isGhostId, useCompareView } from './components/CompareDialog'

type CanvasNode = AppNode | DatatypeNodeT
type CanvasEdge = AppEdge | DataPropEdgeT | InferredEdgeT

function Canvas() {
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const onModelNodesChange = useStore((s) => s.onNodesChange)
  const onModelEdgesChange = useStore((s) => s.onEdgesChange)
  const select = useStore((s) => s.select)
  const reconnectEdge = useStore((s) => s.reconnectEdge)
  const propertyLayout = useStore((s) => s.propertyLayout)
  const propPositions = useStore((s) => s.propNodePositions)
  const setPropPosition = useStore((s) => s.setPropNodePosition)
  // sizes React Flow measured for the derived datatype boxes (it needs them to draw their links)
  const [derivedSizes, setDerivedSizes] = useState<Record<string, { width: number; height: number }>>({})

  // graph view: data properties as links to datatype boxes, derived from the model
  const derived = useMemo(
    () => (propertyLayout === 'graph' ? propertyGraph(nodes, propPositions, derivedSizes) : null),
    [propertyLayout, nodes, propPositions, derivedSizes],
  )
  // links the reasoner inferred: shown, never part of the model
  const inference = useStore((s) => s.inference)
  const showInferred = useStore((s) => s.showInferred)
  const inferred = useMemo(() => (showInferred ? inferredEdges(inference, nodes) : []), [showInferred, inference, nodes])

  // focus view: only an element and its neighbours are shown (React Flow's `hidden`, worked out here: the model
  // itself is untouched, so nothing is saved or undone); whatever is selected stays visible
  const focus = useStore((s) => s.focus)
  const adj = useMemo(() => (focus ? adjacency(nodes, edges) : null), [focus, nodes, edges])
  const shown = useMemo(() => {
    if (!focus || !adj) return null
    const ids = neighbourhood(focus.id, focus.depth, adj)
    for (const n of nodes) if (n.selected) ids.add(n.id)
    for (const d of derived?.nodes ?? []) if (ids.has(d.data.classId)) ids.add(d.id)
    return ids
  }, [focus, adj, nodes, derived])
  const allNodes: CanvasNode[] = derived ? [...nodes, ...derived.nodes] : nodes
  const allEdges: CanvasEdge[] = [...edges, ...(derived?.edges ?? []), ...inferred]
  const focusNodes: CanvasNode[] = shown ? allNodes.map((n) => (shown.has(n.id) === !n.hidden ? n : { ...n, hidden: !shown.has(n.id) })) : allNodes
  const focusEdges: CanvasEdge[] = shown
    ? allEdges.map((e) => {
        const hide = !(shown.has(e.source) && shown.has(e.target))
        return !!e.hidden === hide ? e : { ...e, hidden: hide }
      })
    : allEdges
  // compare view: what changed is marked and what was removed is drawn as a ghost (a view only, like the focus view)
  const compareView = useCompareView()
  const { nodes: canvasNodes, edges: canvasEdges } = decorateForCompare(focusNodes, focusEdges, compareView)
  /** the class a derived box or link belongs to */
  const ownerOf = (id: string) =>
    derived?.nodes.find((n) => n.id === id)?.data.classId ?? derived?.edges.find((e) => e.id === id)?.data?.classId

  const onNodesChange = (changes: NodeChange<CanvasNode>[]) => {
    const model: NodeChange<AppNode>[] = []
    const sizes: Record<string, { width: number; height: number }> = {}
    for (const c of changes) {
      const id = 'id' in c ? c.id : c.item.id
      if (isGhostId(id)) continue
      if (!isDerivedId(id)) {
        model.push(c as NodeChange<AppNode>)
        continue
      }
      // derived boxes: remember where they were dragged and how big they are; nothing else changes the model
      const n = derived?.nodes.find((x) => x.id === id)
      if (c.type === 'position' && c.position && n) setPropPosition(n.data.propId, c.position)
      if (c.type === 'dimensions' && c.dimensions) sizes[id] = c.dimensions
    }
    if (Object.keys(sizes).length) setDerivedSizes((s) => ({ ...s, ...sizes }))
    if (model.length) onModelNodesChange(model)
  }
  const onEdgesChange = (changes: EdgeChange<CanvasEdge>[]) => {
    const model = changes.filter((c) => {
      const id = 'id' in c ? c.id : c.item.id
      return !isDerivedId(id) && !isInferredId(id) && !isGhostId(id)
    }) as EdgeChange<AppEdge>[]
    if (model.length) onModelEdgesChange(model)
  }
  const onConnect = useStore((s) => s.onConnect)
  const addClass = useStore((s) => s.addClass)
  const addLink = useStore((s) => s.addLink)
  const addEnum = useStore((s) => s.addEnum)
  const addIndividual = useStore((s) => s.addIndividual)
  const newLinkKind = useStore((s) => s.newLinkKind)
  const { screenToFlowPosition } = useReactFlow()
  const wrapper = useRef<HTMLDivElement>(null)

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      const item = e.dataTransfer.getData(DND_TYPE)
      if (!item) return
      const pos = screenToFlowPosition({ x: e.clientX - 90, y: e.clientY - 20 })
      if (item === 'class') addClass(pos)
      else if (item === 'enum') addEnum(pos)
      else if (item === 'individual') addIndividual(pos)
    },
    [screenToFlowPosition, addClass, addEnum, addIndividual],
  )

  const onDoubleClick = (e: React.MouseEvent) => {
    if ((e.target as Element).classList.contains('react-flow__pane')) {
      addClass(screenToFlowPosition({ x: e.clientX - 90, y: e.clientY - 20 }))
    }
  }

  // a link back to the same node needs two different handles (dragging a dot onto another dot of the same class)
  const isValidConnection = (c: Connection | Edge) =>
    !isDerivedId(c.source) &&
    !isDerivedId(c.target) &&
    (c.source !== c.target || (c.sourceHandle != null && c.sourceHandle !== c.targetHandle))

  // Dropping a link anywhere on a node's body (not just on a dot) connects to that node.
  const onConnectEnd: OnConnectEnd = (event, state) => {
    if (state.isValid || !state.fromNode) return
    const p = 'changedTouches' in event ? event.changedTouches[0] : event
    const el = document.elementFromPoint(p.clientX, p.clientY)?.closest('.react-flow__node')
    const targetId = el?.getAttribute('data-id')
    if (!targetId || targetId === state.fromNode.id || isDerivedId(targetId)) return
    addLink(
      { source: state.fromNode.id, target: targetId, sourceHandle: state.fromHandle?.id ?? null, targetHandle: null },
      newLinkKind,
    )
  }

  const [menu, setMenu] = useState<MenuState | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const openMenu = (e: React.MouseEvent | MouseEvent, target: MenuTarget) => {
    e.preventDefault()
    const r = wrapper.current!.getBoundingClientRect()
    setMenu({
      x: Math.min(e.clientX - r.left, r.width - 200),
      y: Math.max(4, Math.min(e.clientY - r.top, r.height - (target.kind === 'pane' ? 200 : target.kind === 'handle' ? 400 : 190))),
      target,
    })
  }

  return (
    <div
      ref={wrapper}
      className="canvas"
      onDragOver={(e) => e.preventDefault()}
      onClick={(e) => {
        // a click (not a drag) on a class's dot opens the quick-add menu for that side
        const h = (e.target as Element).closest('.react-flow__handle')
        const nodeEl = h?.closest('.react-flow__node-class, .react-flow__node-individual')
        const side = h?.getAttribute('data-handleid')
        if (!h || !nodeEl || !side || !(SIDES as string[]).includes(side)) return
        openMenu(e, { kind: 'handle', id: nodeEl.getAttribute('data-id')!, side: side as Side })
      }}
      onDrop={onDrop}
      onDoubleClick={onDoubleClick}
    >
      <EdgeMarkers />
      {menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {focus && shown && <FocusBar shown={shown} />}
      <ComparePanel />
      <ReactFlow<CanvasNode, CanvasEdge>
        nodes={canvasNodes}
        edges={canvasEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        connectionRadius={30}
        connectOnClick={false}
        // drag either end of a selected link onto another dot to move it
        onReconnect={(old, c) => {
          if (!isDerivedId(old.id)) reconnectEdge(old.id, c)
        }}
        reconnectRadius={14}
        onPaneContextMenu={(e) =>
          openMenu(e, { kind: 'pane', flowPos: screenToFlowPosition({ x: e.clientX, y: e.clientY }) })
        }
        onNodeContextMenu={(e, n) => (isGhostId(n.id) ? e.preventDefault() : openMenu(e, { kind: 'node', id: ownerOf(n.id) ?? n.id }))}
        onEdgeContextMenu={(e, ed) => {
          if (isGhostId(ed.id)) return e.preventDefault()
          const owner = ownerOf(ed.id)
          openMenu(e, owner ? { kind: 'node', id: owner } : { kind: 'edge', id: ed.id })
        }}
        onNodeClick={(_, n) => {
          const owner = ownerOf(n.id)
          if (owner) select(owner)
        }}
        onEdgeClick={(_, ed) => {
          // an inferred link opens its source, whose panel lists the inference with Why?
          const owner = isInferredId(ed.id) ? ed.source : ownerOf(ed.id)
          if (owner) select(owner)
        }}
        onPaneClick={closeMenu}
        onMoveStart={closeMenu}
        isValidConnection={isValidConnection}
        connectionMode={ConnectionMode.Loose}
        zoomOnDoubleClick={false}
        deleteKeyCode={['Delete', 'Backspace']}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        minZoom={0.05}
        // big models: draw only what is in view
        onlyRenderVisibleElements
        snapToGrid
        snapGrid={[10, 10]}
      >
        <Background gap={20} color="#e2e8f0" />
        <Controls />
        <MiniMap
          pannable
          zoomable
          nodeColor={(n) =>
            n.type === 'enum' ? ENUM_COLOR : n.type === 'individual' ? INDIVIDUAL_COLOR : n.type === 'datatype' ? '#facc15' : '#6366f1'
          }
        />
      </ReactFlow>
    </div>
  )
}

/**
 * The focus view's bar: what is focused, how much is shown, how far out, and the way back. It also fits the view to
 * the neighbourhood when the focus changes, and leaves focus on Esc or when the focused element is deleted.
 */
function FocusBar({ shown }: { shown: Set<string> }) {
  const focus = useStore((s) => s.focus)!
  const setFocus = useStore((s) => s.setFocus)
  const name = useStore((s) => s.nodes.find((n) => n.id === focus.id)?.data.label)
  const counts = useStore(
    useShallow((s) => {
      let all = 0
      let visible = 0
      for (const n of s.nodes) {
        if (n.type !== 'class') continue
        all++
        if (shown.has(n.id)) visible++
      }
      return [visible, all]
    }),
  )
  const { fitView } = useReactFlow()
  const gone = name === undefined
  useEffect(() => {
    if (gone) setFocus(null)
  }, [gone, setFocus])
  useEffect(() => {
    // after React Flow has the hidden flags
    const t = setTimeout(() => void fitView({ nodes: [...shown].map((id) => ({ id })), padding: 0.2, duration: 400, maxZoom: 1.2 }), 30)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus.id, focus.depth])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.modal-backdrop:not(.hidden)')) return
      const t = e.target as HTMLElement | null
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))) return
      setFocus(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFocus])
  if (gone) return null
  return (
    <div className="focus-bar" role="status">
      <span>
        Focused on <b>{name || 'Unnamed'}</b> — {counts[0]} of {counts[1]} classes shown
      </span>
      <span className="focus-depth" title="How many steps out from it: superclasses and subclasses, links, individuals, enumerations">
        depth
        {([1, 2, 3] as FocusDepth[]).map((d) => (
          <button key={d} className={d === focus.depth ? 'active' : ''} onClick={() => setFocus({ id: focus.id, depth: d })}>
            {d}
          </button>
        ))}
      </span>
      <button className="link" onClick={() => setFocus(null)} title="Show the whole model (Esc)">
        Show all
      </button>
    </div>
  )
}

/** Re-check the individuals with SHACL shortly after the model changes. */
function useLiveDataCheck() {
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  // new reasoner results can change what the check counts
  const inference = useStore((s) => s.inference)
  const checkInferred = useStore((s) => s.checkInferred)
  const checkData = useStore((s) => s.checkData)
  useEffect(() => {
    const t = setTimeout(() => void checkData(), 500)
    return () => clearTimeout(t)
  }, [meta, nodes, edges, inference, checkInferred, checkData])
}

/** the model last sent by reasoning-after-edits, so a run that fails isn't repeated until the model changes */
let lastAutoRun = ''

/** With “Reason after each edit” on, run the reasoner a moment after the model stops changing. */
function useAutoReason() {
  const autoReason = useStore((s) => s.autoReason)
  const meta = useStore((s) => s.meta)
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const reasoning = useStore((s) => s.reasoning)
  useEffect(() => {
    if (!autoReason || reasoning) return
    const t = setTimeout(() => {
      const s = useStore.getState()
      if (!s.nodes.length) return
      const turtle = toTurtle(s.meta, s.nodes, s.edges)
      if (s.inference?.turtle === turtle || lastAutoRun === turtle) return
      lastAutoRun = turtle
      void s.reason()
    }, 1200)
    return () => clearTimeout(t)
  }, [autoReason, meta, nodes, edges, reasoning])
}

export default function App() {
  useLiveDataCheck()
  useAutoReason()
  return (
    <ReactFlowProvider>
      <div className="app">
        <Toolbar />
        <div className="main">
          <Palette />
          <Canvas />
          <Inspector />
        </div>
        <VocabularyTermLists />
      </div>
    </ReactFlowProvider>
  )
}
