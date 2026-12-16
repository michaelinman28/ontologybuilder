import { useState, useEffect } from 'react'
import { useReactFlow } from '@xyflow/react'
import { useStore, type LinkKind, type PropertyLayout } from '../store'
import { ENUM_COLOR, INDIVIDUAL_COLOR, LINE_STYLES, LINE_STYLE_LABEL } from '../types'
import { ClassTree } from './ClassTree'

export const DND_TYPE = 'application/x-ontology-item'

export function Palette() {
  const { screenToFlowPosition, fitView } = useReactFlow()
  const autoOrganize = useStore((s) => s.autoOrganize)
  const [organizing, setOrganizing] = useState(false)
  const organize = async () => {
    setOrganizing(true)
    try {
      await autoOrganize()
      requestAnimationFrame(() => fitView({ padding: 0.15, duration: 400 }))
    } finally {
      setOrganizing(false)
    }
  }
  const addClass = useStore((s) => s.addClass)
  const propertyLayout = useStore((s) => s.propertyLayout)
  const setPropertyLayout = useStore((s) => s.setPropertyLayout)
  const defaultLineStyle = useStore((s) => s.defaultLineStyle)
  const setDefaultLineStyle = useStore((s) => s.setDefaultLineStyle)
  const addEnum = useStore((s) => s.addEnum)
  const addIndividual = useStore((s) => s.addIndividual)
  const linkKind = useStore((s) => s.newLinkKind)
  const setLinkKind = useStore((s) => s.setNewLinkKind)
  const collapsed = useStore((s) => s.paletteCollapsed)
  const setCollapsed = useStore((s) => s.setPaletteCollapsed)
  // on a phone the open panel covers the canvas: start with it folded away
  useEffect(() => {
    if (window.matchMedia('(max-width: 600px)').matches) setCollapsed(true)
  }, [setCollapsed])
  const tab = useStore((s) => s.leftTab)
  const setTab = useStore((s) => s.setLeftTab)

  const centre = () => {
    const r = document.querySelector('.canvas')!.getBoundingClientRect()
    const jitter = () => (Math.random() - 0.5) * 80
    return screenToFlowPosition({ x: r.left + r.width / 2 + jitter(), y: r.top + r.height / 2 + jitter() })
  }

  const drag = (item: string) => (e: React.DragEvent) => {
    e.dataTransfer.setData(DND_TYPE, item)
    e.dataTransfer.effectAllowed = 'move'
  }

  if (collapsed)
    return (
      <aside className="palette collapsed">
        <button className="collapse-btn" title="Show the left panel" onClick={() => setCollapsed(false)}>
          »
        </button>
        <button className="mini-add" title="Class — click to add, or drag onto the canvas" draggable onDragStart={drag('class')} onClick={() => addClass(centre())}>
          C
        </button>
        <button className="mini-add enum" title="Enumeration — click to add, or drag onto the canvas" draggable onDragStart={drag('enum')} onClick={() => addEnum(centre())}>
          E
        </button>
        <button className="mini-add individual" title="Individual — click to add, or drag onto the canvas" draggable onDragStart={drag('individual')} onClick={() => addIndividual(centre())}>
          I
        </button>
        <button className="mini-add organize" title="Auto-organize the canvas" disabled={organizing} onClick={organize}>
          ✦
        </button>
        <button
          className="mini-add tree"
          title="Class tree: the hierarchy as a list, with a filter"
          onClick={() => {
            setTab('tree')
            setCollapsed(false)
          }}
        >
          ☰
        </button>
      </aside>
    )

  const tabs = (
    <div className="left-tabs" role="tablist">
      <button role="tab" aria-selected={tab === 'build'} className={tab === 'build' ? 'active' : ''} onClick={() => setTab('build')}>
        Build
      </button>
      <button
        role="tab"
        aria-selected={tab === 'tree'}
        className={tab === 'tree' ? 'active' : ''}
        title="The class hierarchy as a list: filter, open and close, show on the canvas, focus"
        onClick={() => setTab('tree')}
      >
        Class tree
      </button>
    </div>
  )

  if (tab === 'tree')
    return (
      <aside className="palette tree-tab">
        <button className="collapse-btn" title="Hide the left panel" onClick={() => setCollapsed(true)}>
          «
        </button>
        {tabs}
        <ClassTree />
      </aside>
    )

  return (
    <aside className="palette">
      <button className="collapse-btn" title="Hide the left panel" onClick={() => setCollapsed(true)}>
        «
      </button>
      {tabs}
      <h3>Ontology</h3>
      <button className="pal-item pal-class" draggable onDragStart={drag('class')} onClick={() => addClass(centre())}>
        <span className="badge">C</span> Class
      </button>
      <button
        className="pal-item"
        style={{ borderLeftColor: ENUM_COLOR }}
        draggable
        onDragStart={drag('enum')}
        onClick={() => addEnum(centre())}
      >
        <span className="badge badge-enum">E</span> Enumeration
      </button>
      <button
        className="pal-item"
        style={{ borderLeftColor: INDIVIDUAL_COLOR }}
        draggable
        onDragStart={drag('individual')}
        onClick={() => addIndividual(centre())}
        title="A particular thing, e.g. St Mary's Hospital: drag from its dots onto a class (instance of) or another individual (a fact)"
      >
        <span className="badge badge-individual">I</span> Individual
      </button>

      <div className="link-kind">
        <div className="hint">Class → class links create:</div>
        {(['objectProperty', 'subClassOf'] as LinkKind[]).map((k) => (
          <label key={k}>
            <input type="radio" checked={linkKind === k} onChange={() => setLinkKind(k)} />
            {k === 'objectProperty' ? 'Object property' : 'Subclass (is-a)'}
          </label>
        ))}
      </div>

      <div className="link-kind">
        <div className="hint">Show data properties:</div>
        {(['graph', 'attached', 'inside'] as PropertyLayout[]).map((l) => (
          <label key={l} title={l === 'graph' ? 'Classes as circles; each data property is its own rectangle linked to its class' : undefined}>
            <input type="radio" checked={propertyLayout === l} onChange={() => setPropertyLayout(l)} />
            {l === 'attached' ? 'In their own box' : l === 'inside' ? 'Inside the class box' : 'As a graph'}
          </label>
        ))}
      </div>

      <div className="link-kind">
        <div className="hint">Link lines:</div>
        {LINE_STYLES.map((l) => (
          <label key={l}>
            <input type="radio" checked={defaultLineStyle === l} onChange={() => setDefaultLineStyle(l)} />
            {LINE_STYLE_LABEL[l]}
          </label>
        ))}
      </div>

      <button
        className="organize-btn"
        disabled={organizing}
        title="Move classes and enumerations to reduce overlaps and crossing lines (Ctrl+Z to undo)"
        onClick={organize}
      >
        {organizing ? 'Organizing…' : '✦ Auto-organize'}
      </button>

      <div className="help">
        <p><b>Right-click</b> the canvas to add anything; right-click a class for <i>New subclass</i> and more.</p>
        <p><b>Link:</b> drag from a dot on a class's edge onto another class, or use the class panel on the right.</p>
        <p><b>Individuals:</b> drag from an individual's dot onto a class to make it an instance, or onto another individual to state a fact.</p>
        <p>Select and press Delete to remove.</p>
      </div>
    </aside>
  )
}
