import { useStore } from '../store'
import type { Annotation, ElementType } from '../types'
import { annotationProperties, propertyInfo, templateFor, type AnnotationPropertyInfo } from '../lib/annotations'
import { uid } from '../lib/names'
import { PropertyPicker } from './PropertyPicker'
import { SearchSelect } from './SearchSelect'

/**
 * Edits the annotations on one element. Properties in the model's annotation template for this element type
 * always appear (as empty rows until filled in), like Protégé's annotation template view.
 */
export function AnnotationsEditor({
  annotations,
  onChange,
  elementType,
  title = 'Annotations',
}: {
  annotations: Annotation[] | undefined
  onChange: (anns: Annotation[]) => void
  elementType: ElementType
  title?: string
}) {
  const meta = useStore((s) => s.meta)
  const anns = annotations ?? []
  const props = annotationProperties(meta)
  const template = templateFor(meta, elementType).filter((k) => propertyInfo(meta, k))
  const missing = template.filter((k) => !anns.some((a) => a.property === k))

  const set = (id: string, patch: Partial<Annotation>) => onChange(anns.map((a) => (a.id === id ? { ...a, ...patch } : a)))

  return (
    <div className="ann">
      <h3>{title}</h3>
      {anns.length === 0 && missing.length === 0 && <p className="muted">None yet.</p>}
      {anns.map((a) => {
        const info = propertyInfo(meta, a.property)
        return (
          <div className="ann-row" key={a.id}>
            <PropertyPicker
              options={props}
              value={a.property}
              title={info ? `${info.curie}: ${info.description}` : 'Unknown property'}
              trigger={<span className="picker-value">{info?.label ?? '(deleted property)'}</span>}
              onPick={(key) => {
                const next = propertyInfo(meta, key)
                // a language only makes sense for text values
                set(a.id, { property: key, lang: next?.kind === 'text' ? a.lang : undefined })
              }}
            />
            <ValueInput info={info} value={a.value} onChange={(value) => set(a.id, { value })} />
            {info?.kind === 'text' ? (
              <input
                className="lang"
                value={a.lang ?? ''}
                placeholder="lang"
                title="Language tag, e.g. en, fr, de"
                onChange={(e) => set(a.id, { lang: e.target.value.trim() || undefined })}
              />
            ) : (
              <span />
            )}
            <button className="icon" title="Remove" onClick={() => onChange(anns.filter((x) => x.id !== a.id))}>
              ×
            </button>
          </div>
        )
      })}
      {missing.map((k) => {
        const info = propertyInfo(meta, k)!
        return (
          <div className="ann-row ghost" key={`tpl-${k}`} title={`From the annotation template. ${info.description}`}>
            <span className="ann-tpl-label">{info.label}</span>
            <ValueInput
              info={info}
              value=""
              onChange={(value) => value && onChange([...anns, { id: uid('an'), property: k, value }])}
            />
            <span />
            <span />
          </div>
        )
      })}
      <PropertyPicker
        options={props}
        triggerClassName="secondary small"
        trigger="+ Add annotation"
        onPick={(property) => onChange([...anns, { id: uid('an'), property, value: '' }])}
      />
    </div>
  )
}

function ValueInput({
  info,
  value,
  onChange,
}: {
  info: AnnotationPropertyInfo | undefined
  value: string
  onChange: (v: string) => void
}) {
  if (info?.kind === 'typed' && info.datatype === 'xsd:boolean') {
    return (
      <SearchSelect
        value={value}
        onChange={onChange}
        placeholder="—"
        options={[
          { value: '', label: '—' },
          { value: 'true', label: 'true' },
          { value: 'false', label: 'false' },
        ]}
      />
    )
  }
  if (info?.kind === 'typed' && info.datatype === 'xsd:date') {
    return <input type="date" value={value} onChange={(e) => onChange(e.target.value)} />
  }
  return (
    <input
      value={value}
      placeholder={info?.kind === 'iri' ? 'https://… or prefix:name' : 'value'}
      onChange={(e) => onChange(e.target.value)}
    />
  )
}
