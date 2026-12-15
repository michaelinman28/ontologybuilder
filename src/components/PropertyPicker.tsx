import type { ReactNode } from 'react'
import type { AnnotationPropertyInfo } from '../lib/annotations'
import { SearchSelect } from './SearchSelect'

/** Searchable picker for annotation properties, grouped by vocabulary, showing each CURIE. */
export function PropertyPicker({
  options,
  value,
  onPick,
  trigger,
  triggerClassName,
  title,
}: {
  options: AnnotationPropertyInfo[]
  value?: string
  onPick: (key: string) => void
  trigger: ReactNode
  triggerClassName?: string
  title?: string
}) {
  return (
    <SearchSelect
      options={options.map((p) => ({ value: p.key, label: p.label, group: p.group, hint: p.curie, description: p.description }))}
      value={value}
      onChange={onPick}
      trigger={trigger}
      triggerClassName={triggerClassName}
      title={title}
      searchPlaceholder="Search properties…"
    />
  )
}
