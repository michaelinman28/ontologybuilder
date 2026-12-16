import { useEffect, useMemo, useRef, useState } from 'react'
import { SearchSelect } from './SearchSelect'
import { useReactFlow } from '@xyflow/react'
import { useStore } from '../store'
import type { Annotation } from '../types'
import { propertyInfo } from '../lib/annotations'

type Hit = {
  key: string
  /** element to select */
  selectId: string
  /** node to centre the canvas on */
  focusNodeId: string
  title: string
  kind: string
  /** where the match was found, when not the name */
  where?: string
}

/** Build a matcher: /regex/ (case-insensitive) or a plain case-insensitive substring. */
function matcher(q: string): ((s: string) => boolean) | { error: string } {
  const m = q.match(/^\/(.+)\/$/)
  if (m) {
    try {
      const re = new RegExp(m[1], 'i')
      return (s: string) => re.test(s)
    } catch (e) {
      return { error: (e as Error).message.split(': ').pop() ?? 'invalid regex' }
    }
  }
  const needle = q.toLowerCase()
  return (s: string) => s.toLowerCase().includes(needle)
}

/** Search names, definitions, enumeration values and annotation values; Ctrl+K focuses it. */
export function Search() {
  const nodes = useStore((s) => s.nodes)
  const edges = useStore((s) => s.edges)
  const meta = useStore((s) => s.meta)
  const select = useStore((s) => s.select)
  const { fitView } = useReactFlow()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        input.current?.focus()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const result = useMemo(() => {
    if (!q.trim()) return { hits: [] as Hit[] }
    const m = matcher(q.trim())
    if (typeof m !== 'function') return { hits: [] as Hit[], error: m.error }
    const hits: Hit[] = []
    const annMatch = (anns: Annotation[] | undefined) => {
      const a = anns?.find((x) => m(x.value))
      return a ? `${propertyInfo(meta, a.property)?.label ?? a.property}: ${a.value}` : undefined
    }
    const check = (base: Omit<Hit, 'where'>, name: string, definition: string | undefined, anns: Annotation[] | undefined, extra?: string[]) => {
      if (m(name)) hits.push(base)
      else if (definition && m(definition)) hits.push({ ...base, where: `Definition: ${definition}` })
      else {
        const where = annMatch(anns) ?? extra?.filter((x) => m(x)).map((x) => `Value: ${x}`)[0]
        if (where) hits.push({ ...base, where })
      }
    }
    for (const n of nodes) {
      const kind = n.type === 'class' ? 'Class' : n.type === 'individual' ? 'Individual' : 'Enumeration'
      check(
        { key: n.id, selectId: n.id, focusNodeId: n.id, title: n.data.label, kind },
        n.data.label,
        n.data.description,
        n.data.annotations,
        n.type === 'enum' ? n.data.values : n.type === 'individual' ? n.data.values.map((v) => v.value) : undefined,
      )
      if (n.type === 'class') {
        for (const p of n.data.dataProperties) {
          check(
            { key: p.id, selectId: n.id, focusNodeId: n.id, title: `${n.data.label}.${p.name}`, kind: 'Data property' },
            p.name,
            p.description,
            p.annotations,
          )
        }
      }
    }
    const label = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? '?'
    for (const e of edges) {
      if (!e.data || e.data.kind === 'instanceOf') continue
      const verb = e.data.kind === 'subClassOf' ? 'is a' : e.data.label
      check(
        {
          key: e.id,
          selectId: e.id,
          focusNodeId: e.source,
          title: `${label(e.source)} ${verb} ${label(e.target)}`,
          kind: e.data.kind === 'objectProperty' ? 'Object property' : e.data.kind === 'subClassOf' ? 'Subclass link' : 'Fact',
        },
        e.data.label,
        e.data.description,
        e.data.annotations,
      )
    }
    return { hits: hits.slice(0, 30) }
  }, [q, nodes, edges, meta])

  const go = (h: Hit) => {
    select(h.selectId)
    fitView({ nodes: [{ id: h.focusNodeId }], duration: 300, maxZoom: 1.2, padding: 0.6 })
    setOpen(false)
  }

  const closing = useRef<ReturnType<typeof setTimeout>>()
  return (
    <div className="search">
      <input
        ref={input}
        value={q}
        placeholder="Search names & annotations (Ctrl+K)"
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => {
          // coming straight back must not let the last blur's pending close hide the new results
          clearTimeout(closing.current)
          setOpen(true)
        }}
        onBlur={() => {
          // late enough for a click on a result to land first
          closing.current = setTimeout(() => setOpen(false), 150)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && result.hits[0]) go(result.hits[0])
          if (e.key === 'Escape') {
            setOpen(false)
            input.current?.blur()
          }
        }}
      />
      {open && q.trim() && (
        <div className="search-results">
          {result.error && <div className="search-empty error">Invalid regex: {result.error}</div>}
          {!result.error && result.hits.length === 0 && <div className="search-empty">No matches</div>}
          {result.hits.map((h) => (
            <button key={h.key} className="search-hit" onMouseDown={(e) => e.preventDefault()} onClick={() => go(h)}>
              <span className="search-kind">{h.kind}</span>
              <span className="search-title">{h.title}</span>
              {h.where && <span className="search-where">{h.where}</span>}
            </button>
          ))}
          <div className="search-tip">Tip: /regex/ for a regular expression</div>
        </div>
      )}
    </div>
  )
}

/** Choose which language's labels (skos:prefLabel / rdfs:label) the canvas shows. */
export function DisplayLanguage({ languages }: { languages: string[] }) {
  const lang = useStore((s) => s.meta.displayLang ?? '')
  const setMeta = useStore((s) => s.setMeta)
  if (languages.length === 0 && !lang) return null
  return (
    <SearchSelect
      className="lang-switch"
      value={lang}
      title="Show names on the canvas in this language (from Label / Preferred label annotations)"
      searchPlaceholder="Search languages…"
      onChange={(v) => setMeta({ displayLang: v || undefined })}
      options={[
        { value: '', label: 'Names: model', description: 'The names as typed in the model' },
        ...languages.map((l) => ({ value: l, label: `Names: ${l}`, description: 'Preferred label / label in this language' })),
      ]}
    />
  )
}
