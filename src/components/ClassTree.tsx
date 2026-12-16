import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useShallow } from 'zustand/react/shallow'
import { useStore } from '../store'
import type { AppEdge, AppNode, ClassData } from '../types'
import { isDeprecated } from '../lib/annotations'
import { buildClassTree, descendantCounter, visibleRows } from '../lib/classTree'
import { isOutside } from '../lib/terms'

const ROW = 24
/** at most this many classes start opened */
const OPEN_ALL_UP_TO = 150

type Row =
  | { kind: 'class'; key: string; id: string; depth: number; hasChildren: boolean; expanded: boolean; match: boolean }
  | { kind: 'group'; key: string; group: 'enum' | 'individual'; count: number; expanded: boolean }
  | { kind: 'item'; key: string; id: string; label: string; group: 'enum' | 'individual' }

/** Select an element and bring it to the middle of the canvas (re-focusing the focus view on it, if one is on). */
export function useReveal() {
  const { getNode, setCenter, getZoom } = useReactFlow()
  return useCallback(
    (id: string) => {
      const s = useStore.getState()
      s.select(id)
      if (s.focus && s.focus.id !== id) s.setFocus({ id, depth: s.focus.depth })
      // after the focus view has shown it
      requestAnimationFrame(() => {
        const n = getNode(id)
        if (!n) return
        const w = n.measured?.width ?? n.width ?? 180
        const h = n.measured?.height ?? n.height ?? 80
        setCenter(n.position.x + w / 2, n.position.y + h / 2, { zoom: Math.max(getZoom(), 0.8), duration: 400 })
      })
    },
    [getNode, setCenter, getZoom],
  )
}

/**
 * The class tree: the subclass hierarchy beside the canvas, for models too big to read on the canvas. A class with
 * several superclasses is listed under each. Only the rows in view are drawn, so it stays fast with thousands.
 */
export function ClassTree() {
  // only what the tree shows: moving or selecting things on the canvas doesn't rebuild it
  const classFlat = useStore(useShallow((s) => s.nodes.flatMap((n) => (n.type === 'class' ? [n.id, n.data] : []))))
  const subFlat = useStore(useShallow((s) => s.edges.flatMap((e) => (e.data?.kind === 'subClassOf' ? [e.source, e.target] : []))))
  const instanceTargets = useStore(useShallow((s) => s.edges.flatMap((e) => (e.data?.kind === 'instanceOf' ? [e.target] : []))))
  const enumFlat = useStore(useShallow((s) => s.nodes.flatMap((n) => (n.type === 'enum' ? [n.id, n.data.label] : []))))
  const indFlat = useStore(useShallow((s) => s.nodes.flatMap((n) => (n.type === 'individual' ? [n.id, n.data.label] : []))))
  const selectedId = useStore((s) => s.nodes.find((n) => n.selected)?.id)
  const meta = useStore((s) => s.meta)
  const unsat = useStore((s) => (s.inference?.consistent ? s.inference.unsatisfiable : undefined))
  const focus = useStore((s) => s.focus)
  const setFocus = useStore((s) => s.setFocus)
  const reveal = useReveal()

  const classData = useMemo(() => {
    const m = new Map<string, ClassData>()
    for (let i = 0; i < classFlat.length; i += 2) m.set(classFlat[i] as string, classFlat[i + 1] as ClassData)
    return m
  }, [classFlat])
  const tree = useMemo(() => {
    const nodes = [...classData].map(([id, data]) => ({ id, type: 'class', data }) as AppNode)
    const edges: AppEdge[] = []
    for (let i = 0; i < subFlat.length; i += 2) edges.push({ id: '', source: subFlat[i], target: subFlat[i + 1], data: { kind: 'subClassOf' } } as AppEdge)
    return buildClassTree(nodes, edges)
  }, [classData, subFlat])
  const countBelow = useMemo(() => descendantCounter(tree), [tree])
  const individualsOf = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of instanceTargets) m.set(t, (m.get(t) ?? 0) + 1)
    return m
  }, [instanceTargets])
  const pairs = (flat: string[]) => {
    const out: { id: string; label: string }[] = []
    for (let i = 0; i < flat.length; i += 2) out.push({ id: flat[i], label: flat[i + 1] })
    return out.sort((a, b) => a.label.localeCompare(b.label))
  }
  const enums = useMemo(() => pairs(enumFlat), [enumFlat])
  const individuals = useMemo(() => pairs(indFlat), [indFlat])

  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [groupsOpen, setGroupsOpen] = useState({ enum: false, individual: false })
  const [cursor, setCursor] = useState(0)
  const started = useRef(false)
  useEffect(() => {
    // a small model starts fully open
    if (started.current || !tree.label.size) return
    started.current = true
    if (tree.label.size <= OPEN_ALL_UP_TO) setExpanded(new Set(tree.children.keys()))
  }, [tree])

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = visibleRows(tree, expanded, filter).map((r) => ({ kind: 'class', ...r }))
    const q = filter.trim().toLowerCase()
    for (const [group, list] of [['enum', enums], ['individual', individuals]] as const) {
      const shown = q ? list.filter((x) => x.label.toLowerCase().includes(q)) : list
      if (!shown.length) continue
      const open = q ? true : groupsOpen[group]
      out.push({ kind: 'group', key: `#${group}`, group, count: shown.length, expanded: open })
      if (open) for (const x of shown) out.push({ kind: 'item', key: `#${group}/${x.id}`, id: x.id, label: x.label, group })
    }
    return out
  }, [tree, expanded, filter, enums, individuals, groupsOpen])

  // selecting something on the canvas shows it in the tree
  const list = useRef<HTMLDivElement>(null)
  // selecting opens the class in the details panel, which focuses its name field: keep the keys in the tree
  const show = (id: string) => {
    reveal(id)
    requestAnimationFrame(() => list.current?.focus({ preventScroll: true }))
  }
  const scrollToRow = (i: number) => {
    const el = list.current
    if (!el) return
    if (i * ROW < el.scrollTop) el.scrollTop = i * ROW
    else if ((i + 1) * ROW > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * ROW - el.clientHeight
  }
  useEffect(() => {
    if (!selectedId) return
    if (tree.label.has(selectedId)) {
      // open the way down to it (along its first superclasses)
      const up: string[] = []
      let p = tree.parents.get(selectedId)?.[0]
      while (p && !up.includes(p)) {
        up.push(p)
        p = tree.parents.get(p)?.[0]
      }
      if (up.some((x) => !expanded.has(x))) {
        setExpanded((e) => new Set([...e, ...up]))
        return // the rows change; this runs again
      }
    } else {
      const group = enums.some((x) => x.id === selectedId) ? 'enum' : individuals.some((x) => x.id === selectedId) ? 'individual' : null
      if (group && !groupsOpen[group]) {
        setGroupsOpen((g) => ({ ...g, [group]: true }))
        return
      }
    }
    const i = rows.findIndex((r) => r.kind !== 'group' && r.id === selectedId)
    if (i >= 0) {
      setCursor(i)
      scrollToRow(i)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, rows])

  // only the rows in view are drawn
  const [view, setView] = useState({ top: 0, height: 400 })
  useEffect(() => {
    const el = list.current
    if (!el) return
    const measure = () => setView({ top: el.scrollTop, height: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const first = Math.max(0, Math.floor(view.top / ROW) - 10)
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + 10)

  const toggle = (id: string) =>
    setExpanded((e) => {
      const next = new Set(e)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const toggleGroup = (g: 'enum' | 'individual') => setGroupsOpen((o) => ({ ...o, [g]: !o[g] }))
  const focusOn = (id: string) => {
    setFocus({ id, depth: focus?.depth ?? 1 })
    useStore.getState().select(id)
  }

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const r = rows[cursor]
    const move = (i: number) => {
      const c = Math.max(0, Math.min(rows.length - 1, i))
      setCursor(c)
      scrollToRow(c)
    }
    if (e.key === 'ArrowDown') move(cursor + 1)
    else if (e.key === 'ArrowUp') move(cursor - 1)
    else if (e.key === 'Home') move(0)
    else if (e.key === 'End') move(rows.length - 1)
    else if (e.key === 'PageDown') move(cursor + Math.floor(view.height / ROW))
    else if (e.key === 'PageUp') move(cursor - Math.floor(view.height / ROW))
    else if (e.key === 'ArrowRight' && r) {
      if (r.kind === 'class' && r.hasChildren && !r.expanded && !filter.trim()) toggle(r.id)
      else if (r.kind === 'group' && !r.expanded) toggleGroup(r.group)
      else move(cursor + 1)
    } else if (e.key === 'ArrowLeft' && r) {
      if (r.kind === 'class' && r.expanded && !filter.trim()) toggle(r.id)
      else if (r.kind === 'group' && r.expanded) toggleGroup(r.group)
      else {
        // to the row above it one level up
        const depth = r.kind === 'class' ? r.depth : r.kind === 'item' ? 1 : 0
        for (let i = cursor - 1; i >= 0; i--) {
          const x = rows[i]
          if ((x.kind === 'class' && x.depth < depth) || (r.kind === 'item' && x.kind === 'group')) return move(i)
        }
      }
    } else if ((e.key === 'Enter' || e.key === ' ') && r) {
      if (r.kind === 'group') toggleGroup(r.group)
      else show(r.id)
    } else if ((e.key === 'f' || e.key === 'F') && r && r.kind !== 'group') focusOn(r.id)
    else return
    e.preventDefault()
  }

  const unsatSet = useMemo(() => new Set(unsat ?? []), [unsat])
  const label = (r: Row) => {
    if (r.kind === 'group') return r.group === 'enum' ? `Enumerations (${r.count})` : `Individuals (${r.count})`
    if (r.kind === 'item') return r.label || 'Unnamed'
    return classData.get(r.id)?.label || 'Unnamed'
  }

  return (
    <div className="class-tree">
      <div className="tree-counts muted">
        {tree.label.size} class{tree.label.size === 1 ? '' : 'es'}
        {enums.length > 0 && ` · ${enums.length} enumeration${enums.length === 1 ? '' : 's'}`}
        {individuals.length > 0 && ` · ${individuals.length} individual${individuals.length === 1 ? '' : 's'}`}
      </div>
      <input
        className="tree-filter"
        type="search"
        placeholder="Filter by name…"
        value={filter}
        onChange={(e) => {
          setFilter(e.target.value)
          setCursor(0)
          if (list.current) list.current.scrollTop = 0
        }}
      />
      <div className="tree-tools">
        <button className="link" onClick={() => setExpanded(new Set(tree.children.keys()))} disabled={!!filter.trim()}>
          Expand all
        </button>
        <button className="link" onClick={() => setExpanded(new Set())} disabled={!!filter.trim()}>
          Collapse all
        </button>
        {filter.trim() && <span className="muted">{rows.filter((r) => r.kind === 'class' && r.match).length} match</span>}
      </div>
      <div
        ref={list}
        className="tree-list"
        tabIndex={0}
        role="tree"
        aria-label="Classes"
        onKeyDown={onKey}
        onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
      >
        {!rows.length && <p className="muted tree-empty">{filter.trim() ? 'Nothing matches.' : 'No classes yet.'}</p>}
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {rows.slice(first, last).map((r, k) => {
            const i = first + k
            const id = r.kind === 'group' ? undefined : r.id
            const data = r.kind === 'class' ? classData.get(r.id) : undefined
            const name = label(r)
            const below = r.kind === 'class' && r.hasChildren && !r.expanded ? countBelow(r.id) : 0
            const inds = r.kind === 'class' ? individualsOf.get(r.id) ?? 0 : 0
            const cls = [
              'tree-row',
              `tree-${r.kind}`,
              r.kind === 'item' ? `tree-${r.group}` : '',
              i === cursor ? 'cursor' : '',
              id && id === selectedId ? 'selected' : '',
              id && focus?.id === id ? 'focused' : '',
              data && isOutside(meta, data.label) ? 'outside' : '',
              data && isDeprecated(data.annotations) ? 'deprecated' : '',
              id && unsatSet.has(id) ? 'unsat' : '',
              r.kind === 'class' && r.match ? 'match' : '',
            ].filter(Boolean).join(' ')
            return (
              <div
                key={r.key}
                className={cls}
                role="treeitem"
                aria-expanded={r.kind === 'item' ? undefined : r.kind === 'group' || r.hasChildren ? r.expanded : undefined}
                aria-selected={id === selectedId}
                style={{ top: i * ROW, paddingLeft: 4 + (r.kind === 'class' ? r.depth : r.kind === 'item' ? 1 : 0) * 14 }}
                title={[
                  name,
                  data && isOutside(meta, data.label) ? 'From an outside vocabulary' : '',
                  data && isDeprecated(data.annotations) ? 'Deprecated' : '',
                  id && unsatSet.has(id) ? 'The reasoner found that nothing can be a member of this class' : '',
                  inds ? `${inds} individual(s)` : '',
                ].filter(Boolean).join('\n')}
                onClick={() => {
                  setCursor(i)
                  if (r.kind === 'group') toggleGroup(r.group)
                  else show(r.id)
                }}
              >
                {r.kind === 'class' || r.kind === 'group' ? (
                  <button
                    className="tree-toggle"
                    tabIndex={-1}
                    style={{ visibility: r.kind === 'group' || r.hasChildren ? 'visible' : 'hidden' }}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (r.kind === 'group') toggleGroup(r.group)
                      else if (!filter.trim()) toggle(r.id)
                    }}
                  >
                    {r.expanded ? '▾' : '▸'}
                  </button>
                ) : (
                  <span className={`tree-dot ${r.group}`} />
                )}
                <span className="tree-name">{name}</span>
                {unsatSet.has(id ?? '') && <span className="tree-badge unsat-badge">⊥</span>}
                {below > 0 && <span className="tree-badge" title={`${below} subclass(es) below`}>{below}</span>}
                {inds > 0 && <span className="tree-badge ind-badge" title={`${inds} individual(s)`}>●{inds}</span>}
                {id && (
                  <button
                    className="tree-focus"
                    tabIndex={-1}
                    title="Focus: show only this and its neighbours (F)"
                    onClick={(e) => {
                      e.stopPropagation()
                      setCursor(i)
                      focusOn(id)
                    }}
                  >
                    ◎
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </div>
      <p className="muted tree-help">↑ ↓ move · → ← open and close · Enter shows it · F focuses on it</p>
    </div>
  )
}
