import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react'
import type { AppNode } from '../types'
import type { Inferences } from '../lib/reasoner'
import { bestHandles } from '../lib/model'
import { useStore } from '../store'

/** A link the reasoner inferred: drawn grey and dashed, never saved, and not editable. */
export type InferredEdgeT = Edge<{ kind: 'subClassOf' | 'instanceOf' | 'assertion'; label: string }, 'inferred'>

export const INFERRED_PREFIX = 'inf:'
export const isInferredId = (id: string) => id.startsWith(INFERRED_PREFIX)

/** Canvas edges for the inferred subclasses, types and facts. */
export function inferredEdges(inf: Inferences | null, nodes: AppNode[]): InferredEdgeT[] {
  if (!inf?.consistent) return []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const out: InferredEdgeT[] = []
  const add = (kind: NonNullable<InferredEdgeT['data']>['kind'], source: string, target: string, label: string) => {
    const a = byId.get(source)
    const b = byId.get(target)
    if (!a || !b || a === b) return
    out.push({
      id: `${INFERRED_PREFIX}${kind}:${source}:${label}:${target}`,
      type: 'inferred',
      source,
      target,
      ...bestHandles(a, b),
      selectable: false,
      deletable: false,
      reconnectable: false,
      focusable: false,
      data: { kind, label },
    })
  }
  for (const s of inf.subClassOf) add('subClassOf', s.sub, s.sup, 'subclass (inferred)')
  for (const t of inf.types) add('instanceOf', t.individual, t.cls, 'instance of (inferred)')
  for (const f of inf.facts) add('assertion', f.subject, f.object, f.property)
  return out
}

export function InferredEdge(props: EdgeProps<InferredEdgeT>) {
  const [path, x, y] = getBezierPath(props)
  const kind = props.data?.kind ?? 'assertion'
  const select = useStore((s) => s.select)
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={kind === 'subClassOf' ? 'url(#m-inferred-subclass)' : 'url(#m-inferred-arrow)'}
        style={{ stroke: '#94a3b8', strokeWidth: 1.5, strokeDasharray: '2 4' }}
      />
      <EdgeLabelRenderer>
        <div
          className="edge-label edge-inferred nodrag nopan"
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          title="Inferred by the reasoner: click to see it in the panel, with Why?"
          onClick={() => select(props.source)}
        >
          {kind === 'assertion' ? <>{props.data?.label} <i>(inferred)</i></> : props.data?.label}
        </div>
      </EdgeLabelRenderer>
    </>
  )
}
