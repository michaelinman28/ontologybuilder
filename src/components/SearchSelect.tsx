import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export type SelectOption = {
  value: string
  label: string
  /** heading shown above the option when not searching */
  group?: string
  /** short right-aligned hint, e.g. a CURIE */
  hint?: string
  /** second line in the list */
  description?: string
  disabled?: boolean
}

/**
 * A dropdown with a search box: filters by label, then hint, then description/group;
 * keyboard navigable (↑ ↓ Enter Esc); opens upwards when there's no room below.
 * Replaces native <select> everywhere in the app.
 */
export function SearchSelect({
  options,
  value,
  onChange,
  placeholder = 'Select…',
  trigger,
  triggerClassName = 'picker-trigger',
  title,
  className = '',
  searchPlaceholder = 'Search…',
}: {
  options: SelectOption[]
  value?: string
  onChange: (value: string) => void
  /** trigger text when nothing is selected */
  placeholder?: string
  /** custom trigger content (e.g. "+ Add …" buttons); defaults to the selected label */
  trigger?: ReactNode
  triggerClassName?: string
  title?: string
  className?: string
  searchPlaceholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  /** fixed position of the list, computed from the trigger when opening */
  const [pos, setPos] = useState<CSSProperties>({})
  const root = useRef<HTMLDivElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)

  const selected = options.find((o) => o.value === value)

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase()
    if (!needle) return options
    const score = (o: SelectOption) => {
      const label = o.label.toLowerCase()
      if (label.startsWith(needle)) return 0
      if (label.includes(needle)) return 1
      if (o.hint?.toLowerCase().includes(needle)) return 2
      if (o.description?.toLowerCase().includes(needle) || o.group?.toLowerCase().includes(needle)) return 3
      return -1
    }
    return options
      .map((o) => ({ o, s: score(o) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map((x) => x.o)
  }, [q, options])

  useEffect(() => {
    if (!open) return
    const inside = (t: EventTarget | null) => root.current?.contains(t as Node) || pop.current?.contains(t as Node)
    const onDown = (e: MouseEvent) => {
      if (!inside(e.target)) setOpen(false)
    }
    // the list is drawn above the page, so close it when what's under it moves
    const onScroll = (e: Event) => {
      if (!inside(e.target)) setOpen(false)
    }
    const onResize = () => setOpen(false)
    document.addEventListener('mousedown', onDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [open])

  useEffect(() => setActive(firstEnabled(matches, 0, 1)), [q]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const pick = (o: SelectOption) => {
    if (o.disabled) return
    onChange(o.value)
    setOpen(false)
    setQ('')
  }

  const grouped = !q.trim() && options.some((o) => o.group)
  let lastGroup: string | undefined

  return (
    <div className={`picker ${className}`} ref={root}>
      <button
        type="button"
        className={triggerClassName}
        title={title}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const width = Math.max(r.width, 260)
          const up = window.innerHeight - r.bottom < 330 && r.top > window.innerHeight - r.bottom
          setPos({
            width,
            // keep it on screen horizontally
            left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
            ...(up ? { bottom: window.innerHeight - r.top + 3 } : { top: r.bottom + 3 }),
          })
          setOpen((o) => !o)
          setQ('')
          const i = options.findIndex((o) => o.value === value)
          setActive(i >= 0 ? i : firstEnabled(options, 0, 1))
        }}
      >
        {trigger ?? <span className={`picker-value ${selected ? '' : 'placeholder'}`}>{selected?.label ?? placeholder}</span>}
      </button>
      {open &&
        createPortal(
        // portal: drawn on top of everything so scrolling panels can't clip it; preventDefault stops a
        // surrounding <label> from re-clicking the trigger
        <div className="picker-pop" ref={pop} style={pos} onClick={(e) => e.preventDefault()}>
          <input
            autoFocus
            className="picker-search"
            placeholder={searchPlaceholder}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((i) => firstEnabled(matches, Math.min(i + 1, matches.length - 1), 1, i))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((i) => firstEnabled(matches, Math.max(i - 1, 0), -1, i))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                if (matches[active]) pick(matches[active])
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                setOpen(false)
              }
            }}
          />
          <div className="picker-list" ref={list}>
            {matches.length === 0 && <div className="picker-empty">No matches</div>}
            {matches.map((o, i) => {
              const heading = grouped && o.group !== lastGroup ? o.group : undefined
              lastGroup = o.group
              return (
                <div key={o.value}>
                  {heading && <div className="picker-group">{heading}</div>}
                  <button
                    type="button"
                    data-i={i}
                    disabled={o.disabled}
                    className={`picker-item ${i === active ? 'active' : ''} ${o.value === value ? 'current' : ''}`}
                    onMouseEnter={() => !o.disabled && setActive(i)}
                    onClick={() => pick(o)}
                  >
                    <span className="picker-label">{o.label}</span>
                    {o.hint && <span className="picker-curie">{o.hint}</span>}
                    {o.description && <span className="picker-desc">{o.description}</span>}
                  </button>
                </div>
              )
            })}
          </div>
        </div>,
          document.body,
        )}
    </div>
  )
}

/** Index of the nearest enabled option from `from` in direction `dir`, or `fallback`. */
function firstEnabled(opts: SelectOption[], from: number, dir: 1 | -1, fallback = 0): number {
  for (let i = from; i >= 0 && i < opts.length; i += dir) if (!opts[i].disabled) return i
  return fallback
}
