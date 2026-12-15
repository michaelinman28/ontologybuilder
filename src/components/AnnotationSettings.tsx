import { useState } from 'react'
import { SearchSelect } from './SearchSelect'
import { PropertyPicker } from './PropertyPicker'
import { useStore } from '../store'
import { ELEMENT_TYPES, type AnnotationKind, type CustomAnnotationProperty, type ElementType } from '../types'
import {
  DEFAULT_TEMPLATE,
  ELEMENT_TYPE_LABELS,
  annotationProperties,
  propertyInfo,
  templateFor,
} from '../lib/annotations'
import { toLocalName, uid } from '../lib/names'

const TYPED_DATATYPES = ['xsd:string', 'xsd:date', 'xsd:dateTime', 'xsd:integer', 'xsd:decimal', 'xsd:boolean']

/** Model-level settings: custom annotation properties and the annotation template. */
export function AnnotationSettings() {
  const meta = useStore((s) => s.meta)
  const setMeta = useStore((s) => s.setMeta)
  const [open, setOpen] = useState(false)
  const customs = meta.customAnnotationProperties ?? []
  const props = annotationProperties(meta)

  const setCustom = (id: string, patch: Partial<CustomAnnotationProperty>) =>
    setMeta({ customAnnotationProperties: customs.map((c) => (c.id === id ? { ...c, ...patch } : c)) })

  const setTemplate = (type: ElementType, keys: string[]) =>
    setMeta({ annotationTemplate: { ...(meta.annotationTemplate ?? DEFAULT_TEMPLATE), [type]: keys } })

  return (
    <div className="ann-settings">
      <button className="section-toggle" onClick={() => setOpen(!open)}>
        {open ? '▾' : '▸'} Annotation settings
        <span className="muted"> · {customs.length} custom propert{customs.length === 1 ? 'y' : 'ies'}</span>
      </button>
      {open && (
        <>
          <h4>Custom annotation properties</h4>
          <p className="muted">Your own metadata fields, e.g. data steward, PII classification, source system.</p>
          {customs.map((c) => (
            <div className="custom-prop" key={c.id}>
              <div className="custom-prop-row">
                <input
                  value={c.label}
                  placeholder="Label, e.g. Data steward"
                  onChange={(e) => {
                    // keep the local name in step with the label until the user edits it separately
                    const auto = c.localName === toLocalName(c.label, false) || !c.localName
                    setCustom(c.id, { label: e.target.value, ...(auto ? { localName: toLocalName(e.target.value, false) } : {}) })
                  }}
                />
                <SearchSelect
                  value={c.kind}
                  onChange={(v) => setCustom(c.id, { kind: v as AnnotationKind })}
                  options={[
                    { value: 'text', label: 'text', description: 'Words, optionally with a language' },
                    { value: 'iri', label: 'link (IRI)', description: 'A web address or prefix:name' },
                    { value: 'typed', label: 'typed value', description: 'A date, number or true/false' },
                  ]}
                />
                <button
                  className="icon"
                  title="Delete property"
                  onClick={() => setMeta({ customAnnotationProperties: customs.filter((x) => x.id !== c.id) })}
                >
                  ×
                </button>
              </div>
              <div className="custom-prop-row">
                <span className="iri">{meta.prefix}:</span>
                <input value={c.localName} placeholder="localName" onChange={(e) => setCustom(c.id, { localName: e.target.value })} />
                {c.kind === 'typed' ? (
                  <SearchSelect
                    value={c.datatype ?? 'xsd:string'}
                    onChange={(v) => setCustom(c.id, { datatype: v })}
                    options={TYPED_DATATYPES.map((d) => ({ value: d, label: d }))}
                  />
                ) : (
                  <span />
                )}
              </div>
              <input
                className="full"
                value={c.description}
                placeholder="What it's for (optional)"
                onChange={(e) => setCustom(c.id, { description: e.target.value })}
              />
            </div>
          ))}
          <button
            className="secondary small"
            onClick={() =>
              setMeta({
                customAnnotationProperties: [
                  ...customs,
                  { id: uid('ap'), localName: '', label: '', description: '', kind: 'text' },
                ],
              })
            }
          >
            + Add custom property
          </button>

          <h4>Annotation template</h4>
          <p className="muted">Fields that appear on every element of a type, ready to fill in.</p>
          {ELEMENT_TYPES.map((type) => {
            const keys = templateFor(meta, type)
            return (
              <div className="tpl-row" key={type}>
                <span className="tpl-type">{ELEMENT_TYPE_LABELS[type]}</span>
                <div className="chips">
                  {keys.map((k) => (
                    <span className="chip" key={k}>
                      {propertyInfo(meta, k)?.label ?? '(deleted)'}
                      <button className="icon" title="Remove from template" onClick={() => setTemplate(type, keys.filter((x) => x !== k))}>
                        ×
                      </button>
                    </span>
                  ))}
                  <PropertyPicker
                    options={props.filter((p) => !keys.includes(p.key))}
                    triggerClassName="add-trigger tiny"
                    trigger="+"
                    title="Add a property to this template"
                    onPick={(k) => setTemplate(type, [...keys, k])}
                  />
                </div>
              </div>
            )
          })}
          <button className="link" onClick={() => setMeta({ annotationTemplate: undefined })}>
            Reset template to default
          </button>
        </>
      )}
    </div>
  )
}
