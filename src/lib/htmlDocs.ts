import type { Annotation, AppEdge, AppNode, Characteristic, ClassNodeT, EnumNodeT, IndividualNodeT, OntologyMeta, Range } from '../types'
import { CHARACTERISTICS } from '../types'
import { annotationProperties, displayLabel, isDeprecated, propertyInfo, usable } from './annotations'
import { CHARACTERISTIC_INFO } from './characteristics'
import { disjointPairs, subclassesOf } from './disjoint'
import { enumIdOf, individualLocalName, isClass, isEnum, isEnumRange, isIndividual, membersOf, superclassesOf, typesOf } from './model'
import { toLocalName } from './names'
import { definitionText, propKey, restrictionText } from './properties'
import { facetText } from './facets'
import { importsOf, outsideTerm, ownNamespace, ownPrefix, termIri, termRef } from './terms'

/**
 * The model as one self-contained HTML page, for people who don't use the tool: what each class, property,
 * enumeration and individual means, how they connect, and a diagram. No scripts, no external requests: it can be
 * mailed, put on an intranet or printed.
 */

export type HtmlDocsOptions = {
  /** names in this language (skos:prefLabel / rdfs:label), else the model's display language */
  lang?: string
  /** include the overview diagram (default true) */
  diagram?: boolean
  /** the date shown in the footer (default: today) */
  generatedOn?: string
}

/** Text for HTML: every model string goes through this. */
export const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/** A link that's safe to put in href: only web and mail addresses. */
const safeUrl = (s: string) => (/^(https?:\/\/|mailto:)[^\s"'<>]+$/i.test(s.trim()) ? s.trim() : null)

type ObjProp = {
  key: string
  name: string
  links: { source: string; target: string; cardinality: string }[]
  inverse?: string
  characteristics: Set<Characteristic>
  superProperty?: string
  equivalentProperty?: string
  chains: string[][]
  disjointWith: Set<string>
  declaredDomain?: string
  declaredRange?: string
  description: string
  annotations: Annotation[]
}

type DataProp = {
  key: string
  name: string
  range: Range
  uses: { classId: string; required: boolean; multiple: boolean; key: boolean }[]
  superProperty?: string
  equivalentProperty?: string
  disjointWith: Set<string>
  description: string
  annotations: Annotation[]
}

export function toHtmlDocs(meta: OntologyMeta, nodes: AppNode[], edges: AppEdge[], opts: HtmlDocsOptions = {}): string {
  const lang = opts.lang ?? meta.displayLang
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const byLabel = (a: AppNode, b: AppNode) => a.data.label.localeCompare(b.data.label, undefined, { sensitivity: 'base' })
  const classes = nodes.filter(isClass).filter((c) => c.data.label.trim()).sort(byLabel)
  const enums = nodes.filter(isEnum).filter((e) => e.data.label.trim()).sort(byLabel)
  const individuals = nodes.filter(isIndividual).filter((i) => i.data.label.trim()).sort(byLabel)

  // ---------- anchors: stable, from the names' IRIs, unique ----------
  const used = new Set<string>()
  const makeId = (kind: string, local: string) => {
    const base = `${kind}-${local.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'x'}`
    let id = base
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`
    used.add(id)
    return id
  }
  const localPart = (name: string, upper: boolean) => {
    const o = outsideTerm(meta, name)
    return o ? `${o.prefix}-${o.local}` : toLocalName(name, upper)
  }
  const anchor = new Map<string, string>()
  for (const c of classes) anchor.set(c.id, makeId('class', localPart(c.data.label, true)))
  for (const e of enums) anchor.set(e.id, makeId('enum', localPart(e.data.label, true)))
  for (const i of individuals) anchor.set(i.id, makeId('ind', individualLocalName(i.data.label)))

  // ---------- properties, grouped by name ----------
  const objProps = new Map<string, ObjProp>()
  for (const e of edges) {
    const s = byId.get(e.source)
    const t = byId.get(e.target)
    if (e.data?.kind !== 'objectProperty' || !e.data.label.trim() || s?.type !== 'class' || t?.type !== 'class') continue
    const key = propKey(e.data.label)
    const p = objProps.get(key) ?? {
      key, name: e.data.label.trim(), links: [], characteristics: new Set<Characteristic>(), chains: [], disjointWith: new Set<string>(), description: '', annotations: [],
    }
    p.links.push({ source: e.source, target: e.target, cardinality: e.data.cardinality })
    if (e.data.inverse.trim()) p.inverse ??= e.data.inverse.trim()
    for (const c of e.data.characteristics ?? []) p.characteristics.add(c)
    if (e.data.superProperty?.trim()) p.superProperty ??= e.data.superProperty.trim()
    if (e.data.equivalentProperty?.trim()) p.equivalentProperty ??= e.data.equivalentProperty.trim()
    for (const ch of e.data.chains ?? []) if (ch.filter((x) => x.trim()).length > 1) p.chains.push(ch.filter((x) => x.trim()))
    for (const d of e.data.disjointWith ?? []) if (d.trim()) p.disjointWith.add(d.trim())
    p.declaredDomain ??= e.data.declaredDomain
    p.declaredRange ??= e.data.declaredRange
    if (!p.description && e.data.description.trim()) p.description = e.data.description.trim()
    if (!p.annotations.length && e.data.annotations?.length) p.annotations = e.data.annotations
    objProps.set(key, p)
  }
  const dataProps = new Map<string, DataProp>()
  for (const c of classes) {
    for (const dp of c.data.dataProperties) {
      if (!dp.name.trim()) continue
      const key = propKey(dp.name)
      const p = dataProps.get(key) ?? { key, name: dp.name.trim(), range: dp.range, uses: [], disjointWith: new Set<string>(), description: '', annotations: [] }
      p.uses.push({ classId: c.id, required: dp.required, multiple: dp.multiple, key: !!dp.key })
      if (dp.superProperty?.trim()) p.superProperty ??= dp.superProperty.trim()
      if (dp.equivalentProperty?.trim()) p.equivalentProperty ??= dp.equivalentProperty.trim()
      for (const d of dp.disjointWith ?? []) if (d.trim()) p.disjointWith.add(d.trim())
      if (!p.description && dp.description?.trim()) p.description = dp.description.trim()
      if (!p.annotations.length && dp.annotations?.length) p.annotations = dp.annotations
      dataProps.set(key, p)
    }
  }
  const sortedObj = [...objProps.values()].sort((a, b) => a.name.localeCompare(b.name))
  const sortedData = [...dataProps.values()].sort((a, b) => a.name.localeCompare(b.name))
  for (const p of sortedObj) anchor.set(`op:${p.key}`, makeId('op', localPart(p.name, false)))
  // an inverse name gets the forward property's section
  for (const p of sortedObj) if (p.inverse && !anchor.has(`op:${propKey(p.inverse)}`)) anchor.set(`op:${propKey(p.inverse)}`, anchor.get(`op:${p.key}`)!)
  for (const p of sortedData) anchor.set(`dp:${p.key}`, makeId('dp', localPart(p.name, false)))
  const customs = (meta.customAnnotationProperties ?? []).filter((c) => (c.localName || c.label).trim())
  for (const c of customs) anchor.set(`ap:${c.id}`, makeId('ap', toLocalName(c.localName || c.label, false)))

  // ---------- small pieces ----------
  const nameOf = (n: AppNode) => displayLabel(n.data.label, n.data.annotations, lang) || n.data.label
  const link = (id: string | undefined, text?: string) => {
    const n = id ? byId.get(id) : undefined
    if (!n) return '<span class="missing">(deleted)</span>'
    const a = anchor.get(n.id)
    const label = esc(text ?? nameOf(n))
    const cls = outsideTerm(meta, n.data.label) ? ' class="outside-term"' : ''
    return a ? `<a href="#${a}"${cls}>${label}</a>` : label
  }
  const propLink = (name: string) => {
    const k = propKey(name)
    const a = anchor.get(`op:${k}`) ?? anchor.get(`dp:${k}`)
    return a ? `<a href="#${a}"><code>${esc(name)}</code></a>` : `<code>${esc(name)}</code>`
  }
  const rangeText = (r: Range) => (isEnumRange(r) ? link(enumIdOf(r)) : `<code>xsd:${esc(r)}</code>`)
  const list = (items: string[], empty = '') => (items.length ? items.join(', ') : empty)
  const iriLine = (name: string, upper: boolean) =>
    `<div class="iri"><code title="${esc(termIri(meta, name, upper))}">${esc(termRef(meta, name, upper))}</code></div>`
  const iriLineIndividual = (n: IndividualNodeT) => `<div class="iri"><code>${esc(`${ownPrefix(meta)}:${individualLocalName(n.data.label)}`)}</code></div>`
  const badges = (anns: Annotation[] | undefined, name?: string, extra: string[] = []) => {
    const out = [...extra]
    if (isDeprecated(anns)) out.push('<span class="badge deprecated">deprecated</span>')
    const o = name ? outsideTerm(meta, name) : undefined
    if (o) out.push(`<span class="badge outside" title="${esc(o.vocabulary.namespace)}">from ${esc(o.vocabulary.title ?? `${o.prefix}:`)}</span>`)
    return out.length ? ` ${out.join(' ')}` : ''
  }
  const outsideNote = (name: string) => {
    const o = outsideTerm(meta, name)
    return o
      ? `<p class="note">A term of <b>${esc(o.vocabulary.title ?? `${o.prefix}:`)}</b> (<code>${esc(o.vocabulary.namespace)}</code>), used here: its own definition is in that vocabulary.</p>`
      : ''
  }
  const definition = (text: string | undefined) => (text?.trim() ? `<p class="definition">${esc(text.trim())}</p>` : '')
  const annotationRows = (anns: Annotation[] | undefined) => {
    const rows = usable(meta, anns)
      .filter((a) => a.property !== 'owl:deprecated')
      .map((a) => {
        const info = propertyInfo(meta, a.property)!
        const url = info.kind === 'iri' ? safeUrl(a.value) : null
        const value = url ? `<a href="${esc(url)}">${esc(a.value.trim())}</a>` : esc(a.value.trim())
        const custom = anchor.get(`ap:${a.property}`)
        const label = custom ? `<a href="#${custom}">${esc(info.label)}</a>` : esc(info.label)
        return `<tr><th title="${esc(info.curie)}">${label}</th><td>${value}${a.lang ? ` <span class="lang">${esc(a.lang)}</span>` : ''}</td></tr>`
      })
    return rows.length ? `<table class="annotations">${rows.join('')}</table>` : ''
  }
  const field = (label: string, html: string) => (html ? `<dt>${label}</dt><dd>${html}</dd>` : '')
  const fields = (...parts: string[]) => {
    const inner = parts.join('')
    return inner ? `<dl>${inner}</dl>` : ''
  }

  // ---------- classes ----------
  const pairs = disjointPairs(nodes, edges)
  const classSection = (c: ClassNodeT) => {
    const id = anchor.get(c.id)!
    const outside = !!outsideTerm(meta, c.data.label)
    const supers = superclassesOf(c.id, nodes, edges)
    const subs = subclassesOf(c.id, nodes, edges).sort(byLabel)
    const restrictions = (c.data.restrictions ?? []).filter((r) => r.property.trim())
    const defining = restrictions.filter((r) => r.defining)
    const necessary = restrictions.filter((r) => !r.defining)
    const disjoint = pairs.filter((p) => p.a === c.id || p.b === c.id).map((p) => (p.a === c.id ? p.b : p.a))
    const out = edges.filter((e) => e.data?.kind === 'objectProperty' && e.source === c.id && byId.get(e.target)?.type === 'class')
    const into = edges.filter((e) => e.data?.kind === 'objectProperty' && e.target === c.id && e.source !== c.id && byId.get(e.source)?.type === 'class')
    const members = membersOf(c.id, nodes, edges).sort(byLabel)
    const rules = [c.data.disjointSubclasses && 'no member is in two of them (disjoint)', c.data.completeSubclasses && 'every member is in at least one (complete)'].filter(Boolean)
    const props = c.data.dataProperties.filter((p) => p.name.trim())
    const propTable = props.length
      ? `<table class="props"><thead><tr><th>Data property</th><th>Type</th><th>Required</th><th>Many</th><th>Key</th><th>Definition</th></tr></thead><tbody>${props
          .map(
            (p) =>
              `<tr${isDeprecated(p.annotations) ? ' class="deprecated"' : ''}><td>${propLink(p.name)}</td><td>${rangeText(p.range)}${p.facets && facetText(p.facets) ? ` <code>${esc(facetText(p.facets))}</code>` : ''}</td><td>${p.required ? 'yes' : ''}</td><td>${p.multiple ? 'yes' : ''}</td><td>${p.key ? 'key' : ''}</td><td>${esc(p.description?.trim() ?? '')}</td></tr>`,
          )
          .join('')}</tbody></table>`
      : ''
    return `<section class="entity${isDeprecated(c.data.annotations) ? ' is-deprecated' : ''}${outside ? ' is-outside' : ''}" id="${id}">
<h3>${esc(nameOf(c))}${badges(c.data.annotations, c.data.label, defining.length ? ['<span class="badge defined" title="Anything that meets the definition is one">defined</span>'] : [])}</h3>
${iriLine(c.data.label, true)}
${outside ? outsideNote(c.data.label) : definition(c.data.description)}
${outside ? '' : annotationRows(c.data.annotations)}
${fields(
  field('Is a', list(supers.map((s) => link(s.id)))),
  field('Subclasses', list(subs.map((s) => link(s.id))) + (rules.length && subs.length ? ` <span class="muted">— ${rules.join('; ')}</span>` : '')),
  field('Definition', defining.length ? `<code>${esc(definitionText(supers.map((s) => s.data.label), defining, nodes))}</code><div class="muted">Necessary and sufficient: anything that meets it is a ${esc(nameOf(c))}.</div>` : ''),
  field('Conditions', necessary.length ? `<ul>${necessary.map((r) => `<li><code>${esc(restrictionText(r, nodes))}</code></li>`).join('')}</ul>` : ''),
  field('Disjoint with', list(disjoint.map((d) => link(d)))),
  field('Also is', (c.data.axioms ?? []).some((a) => a.kind === 'subClassOf' && a.text.trim()) ? `<ul>${(c.data.axioms ?? []).filter((a) => a.kind === 'subClassOf' && a.text.trim()).map((a) => `<li><code>${esc(a.text.trim())}</code></li>`).join('')}</ul>` : ''),
  field('Is the same as', (c.data.axioms ?? []).some((a) => a.kind === 'equivalentTo' && a.text.trim()) ? `<ul>${(c.data.axioms ?? []).filter((a) => a.kind === 'equivalentTo' && a.text.trim()).map((a) => `<li><code>${esc(a.text.trim())}</code></li>`).join('')}</ul><div class="muted">Necessary and sufficient: anything that fits is a ${esc(nameOf(c))}.</div>` : ''),
  field('Members', c.data.enumerated ? `exactly ${list(members.map((m) => link(m.id)), 'none')}` : list(members.map((m) => link(m.id)))),
)}
${propTable}
${out.length ? `<table class="links"><thead><tr><th>Links to</th><th>Property</th><th>How many</th></tr></thead><tbody>${out.map((e) => `<tr><td>${link(e.target)}</td><td>${propLink(e.data!.label)}</td><td>${esc(e.data!.cardinality)}</td></tr>`).join('')}</tbody></table>` : ''}
${into.length ? `<table class="links"><thead><tr><th>Linked from</th><th>Property</th><th>How many</th></tr></thead><tbody>${into.map((e) => `<tr><td>${link(e.source)}</td><td>${propLink(e.data!.label)}</td><td>${esc(e.data!.cardinality)}</td></tr>`).join('')}</tbody></table>` : ''}
</section>`
  }

  // ---------- object properties ----------
  const objSection = (p: ObjProp) => {
    const id = anchor.get(`op:${p.key}`)!
    const outside = !!outsideTerm(meta, p.name)
    const domain = p.declaredDomain ? [link(p.declaredDomain)] : [...new Set(p.links.map((l) => l.source))].map((x) => link(x))
    const range = p.declaredRange ? [link(p.declaredRange)] : [...new Set(p.links.map((l) => l.target))].map((x) => link(x))
    const first = p.links[0]
    const srcName = first ? nameOf(byId.get(first.source)!) : 'thing'
    const tgtName = first ? nameOf(byId.get(first.target)!) : 'thing'
    const chars = CHARACTERISTICS.filter((c) => p.characteristics.has(c))
    return `<section class="entity${isDeprecated(p.annotations) ? ' is-deprecated' : ''}${outside ? ' is-outside' : ''}" id="${id}">
<h3><code>${esc(p.name)}</code>${badges(p.annotations, p.name)}</h3>
${iriLine(p.name, false)}
${outside ? outsideNote(p.name) : definition(p.description)}
${outside ? '' : annotationRows(p.annotations)}
${fields(
  field(p.declaredDomain ? 'Domain (declared)' : 'From', list(domain)),
  field(p.declaredRange ? 'Range (declared)' : 'To', list(range)),
  field('Links', `<ul>${p.links.map((l) => `<li>${link(l.source)} → ${link(l.target)} <span class="muted">(${esc(l.cardinality)})</span></li>`).join('')}</ul>`),
  field('Inverse', p.inverse ? `<code>${esc(p.inverse)}</code> <span class="muted">— the same link read the other way</span>` : ''),
  field('Characteristics', chars.length && !outside ? `<ul>${chars.map((c) => `<li><b>${esc(CHARACTERISTIC_INFO[c].label)}</b>: ${esc(CHARACTERISTIC_INFO[c].explain(srcName, p.name, tgtName))}</li>`).join('')}</ul>` : ''),
  field('Sub-property of', p.superProperty && !outside ? propLink(p.superProperty) : ''),
  field('Same as', p.equivalentProperty && !outside ? propLink(p.equivalentProperty) : ''),
  field('Implied by', p.chains.length && !outside ? `<ul>${p.chains.map((ch) => `<li>${ch.map(propLink).join(' then ')}</li>`).join('')}</ul>` : ''),
  field('Never links the same things as', p.disjointWith.size && !outside ? list([...p.disjointWith].map(propLink)) : ''),
)}
</section>`
  }

  // ---------- data properties ----------
  const dataSection = (p: DataProp) => {
    const id = anchor.get(`dp:${p.key}`)!
    const outside = !!outsideTerm(meta, p.name)
    return `<section class="entity${isDeprecated(p.annotations) ? ' is-deprecated' : ''}${outside ? ' is-outside' : ''}" id="${id}">
<h3><code>${esc(p.name)}</code>${badges(p.annotations, p.name)}</h3>
${iriLine(p.name, false)}
${outside ? outsideNote(p.name) : definition(p.description)}
${outside ? '' : annotationRows(p.annotations)}
${fields(
  field('Type', rangeText(p.range)),
  field('On', `<ul>${p.uses.map((u) => `<li>${link(u.classId)}${[u.required && 'required', u.multiple && 'many values', u.key && 'key'].filter(Boolean).map((x) => ` <span class="muted">${x}</span>`).join(',')}</li>`).join('')}</ul>`),
  field('Sub-property of', p.superProperty && !outside ? propLink(p.superProperty) : ''),
  field('Same as', p.equivalentProperty && !outside ? propLink(p.equivalentProperty) : ''),
  field('Never has the same value as', p.disjointWith.size && !outside ? list([...p.disjointWith].map(propLink)) : ''),
)}
</section>`
  }

  // ---------- enumerations ----------
  const enumSection = (e: EnumNodeT) => {
    const usedBy = classes.flatMap((c) => c.data.dataProperties.filter((p) => p.range === `enum:${e.id}` && p.name.trim()).map((p) => `${link(c.id)}.${propLink(p.name)}`))
    const values = e.data.values.filter((v) => v.trim())
    return `<section class="entity${isDeprecated(e.data.annotations) ? ' is-deprecated' : ''}" id="${anchor.get(e.id)}">
<h3>${esc(nameOf(e))}${badges(e.data.annotations)}</h3>
${iriLine(e.data.label, true)}
${definition(e.data.description)}
${annotationRows(e.data.annotations)}
${fields(
  field('Values', values.length ? values.map((v) => `<span class="value">${esc(v)}</span>`).join(' ') : '<span class="muted">none yet</span>'),
  field('Used by', list(usedBy)),
)}
</section>`
  }

  // ---------- individuals ----------
  const indSection = (n: IndividualNodeT) => {
    const types = typesOf(n.id, nodes, edges)
    const values = n.data.values.filter((v) => v.property.trim() && v.value.trim())
    const facts = edges.filter((e) => e.data?.kind === 'assertion' && e.source === n.id && e.data.label.trim() && byId.get(e.target)?.type === 'individual')
    const factsIn = edges.filter((e) => e.data?.kind === 'assertion' && e.target === n.id && e.source !== n.id && e.data.label.trim() && byId.get(e.source)?.type === 'individual')
    const negatives = (n.data.negatives ?? []).filter((f) => f.property.trim())
    return `<section class="entity${isDeprecated(n.data.annotations) ? ' is-deprecated' : ''}" id="${anchor.get(n.id)}">
<h3>${esc(nameOf(n))}${badges(n.data.annotations)}</h3>
${iriLineIndividual(n)}
${definition(n.data.description)}
${annotationRows(n.data.annotations)}
${fields(
  field('Is a', list(types.map((t) => link(t.id)))),
  field('Also is', list((n.data.typeRestrictions ?? []).filter((r) => r.property.trim()).map((r) => `<code>${esc(restrictionText(r, nodes))}</code>`))),
  field('Values', values.length ? `<ul>${values.map((v) => `<li>${propLink(v.property)} <span class="value">${esc(v.value.trim())}</span>${v.lang ? ` <span class="lang">${esc(v.lang)}</span>` : ''}</li>`).join('')}</ul>` : ''),
  field('Facts', facts.length ? `<ul>${facts.map((e) => `<li>${propLink(e.data!.label)} ${link(e.target)}</li>`).join('')}</ul>` : ''),
  field('Linked from', factsIn.length ? `<ul>${factsIn.map((e) => `<li>${link(e.source)} ${propLink(e.data!.label)}</li>`).join('')}</ul>` : ''),
  field('Not true', negatives.length ? `<ul>${negatives.map((f) => `<li>not ${propLink(f.property)} ${f.kind === 'object' ? link(f.target) : `<span class="value">${esc(f.value ?? '')}</span>`}</li>`).join('')}</ul>` : ''),
  field('Same as', list((n.data.sameAs ?? []).map((x) => link(x)))),
  field('Different from', list((n.data.differentFrom ?? []).map((x) => link(x)))),
)}
</section>`
  }

  // ---------- annotation properties ----------
  const customSection = customs.length
    ? `<table class="props"><thead><tr><th>Name</th><th>IRI</th><th>Kind</th><th>Meaning</th></tr></thead><tbody>${customs
        .map((c) => {
          const info = annotationProperties(meta).find((x) => x.key === c.id)!
          return `<tr id="${anchor.get(`ap:${c.id}`)}"><td>${esc(c.label || c.localName)}</td><td><code>${esc(info.curie)}</code></td><td>${esc(c.kind === 'typed' ? (c.datatype ?? 'typed') : c.kind)}</td><td>${esc(c.description)}</td></tr>`
        })
        .join('')}</tbody></table>`
    : ''

  // ---------- header ----------
  const ns = ownNamespace(meta)
  const vocabularies = meta.vocabularies ?? []
  const imports = importsOf(meta)
  const counts = [
    [classes.length, 'class', 'classes'],
    [sortedObj.length, 'object property', 'object properties'],
    [sortedData.length, 'data property', 'data properties'],
    [enums.length, 'enumeration', 'enumerations'],
    [individuals.length, 'individual', 'individuals'],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
  const header = `<header id="top">
<h1>${esc(meta.name || 'Ontology')}</h1>
${fields(
  field('IRI', `<code>${esc(meta.baseIri.replace(/[#/]+$/, ''))}</code>`),
  field('Prefix', `<code>${esc(ownPrefix(meta))}:</code> = <code>${esc(ns)}</code>`),
  field('Version', meta.version ? esc(meta.version) : ''),
  field('Contents', esc(counts.join(', ') || 'nothing yet')),
  field('Imports', list(imports.map((i) => `<code>${esc(i)}</code>`))),
  field(
    'Outside vocabularies',
    vocabularies.length
      ? `<ul>${vocabularies.map((v) => `<li><code>${esc(v.prefix)}:</code> ${esc(v.title ?? '')} <code class="muted">${esc(v.namespace)}</code></li>`).join('')}</ul>`
      : '',
  ),
)}
${annotationRows(meta.annotations)}
</header>`

  // ---------- table of contents ----------
  const tocGroup = (title: string, href: string, items: string[]) =>
    items.length ? `<div class="toc-group"><h4><a href="#${href}">${title}</a></h4><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul></div>` : ''
  const toc = `<nav class="toc" aria-label="Contents"><h2>Contents</h2><div class="toc-groups">
${tocGroup('Classes', 'classes', classes.map((c) => link(c.id)))}
${tocGroup('Object properties', 'object-properties', sortedObj.map((p) => `<a href="#${anchor.get(`op:${p.key}`)}">${esc(p.name)}</a>`))}
${tocGroup('Data properties', 'data-properties', sortedData.map((p) => `<a href="#${anchor.get(`dp:${p.key}`)}">${esc(p.name)}</a>`))}
${tocGroup('Enumerations', 'enumerations', enums.map((e) => link(e.id)))}
${tocGroup('Individuals', 'individuals', individuals.map((i) => link(i.id)))}
</div></nav>`

  const part = (id: string, title: string, intro: string, body: string) =>
    body ? `<section class="part" id="${id}"><h2>${title}</h2><p class="intro">${intro}</p>${body}</section>` : ''

  const diagram = opts.diagram === false || !classes.length ? '' : part('overview', 'Overview', 'Classes and how they link. Open arrows are “is a”; labelled arrows are object properties. Select a class to read about it.', overviewSvg(meta, classes, edges, anchor, nameOf))

  const generated = opts.generatedOn ?? new Date().toISOString().slice(0, 10)
  const body = [
    header,
    toc,
    diagram,
    part('classes', 'Classes', 'The kinds of thing the model describes.', classes.map(classSection).join('\n')),
    part('object-properties', 'Object properties', 'Links between things.', sortedObj.map(objSection).join('\n')),
    part('data-properties', 'Data properties', 'Values things have: text, numbers, dates…', sortedData.map(dataSection).join('\n')),
    part('enumerations', 'Enumerations', 'Fixed lists of allowed values.', enums.map(enumSection).join('\n')),
    part('individuals', 'Individuals', 'Particular things the model names.', individuals.map(indSection).join('\n')),
    part('annotation-properties', 'Annotation properties', 'Extra fields this model defines for describing its elements.', customSection),
    `<footer>Generated by Ontology Modeler on ${esc(generated)}. <a href="#top">Back to top</a></footer>`,
  ].filter(Boolean)

  return `<!DOCTYPE html>
<html lang="${esc(lang || 'en')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Ontology Modeler">
<title>${esc(meta.name || 'Ontology')} — documentation</title>
<style>${CSS}</style>
</head>
<body>
<main>
${body.join('\n')}
</main>
</body>
</html>
`
}

// ---------- overview diagram ----------

const BOX_H = 30
const charW = 7

/**
 * Classes as boxes where they are on the canvas (laid out by the hierarchy when the canvas has no positions),
 * “is a” lines with open arrows, and labelled object-property lines. Each box links to its section.
 */
function overviewSvg(
  meta: OntologyMeta,
  classes: ClassNodeT[],
  edges: AppEdge[],
  anchor: Map<string, string>,
  nameOf: (n: AppNode) => string,
): string {
  const ids = new Set(classes.map((c) => c.id))
  const label = (c: ClassNodeT) => {
    const t = nameOf(c)
    return t.length > 28 ? `${t.slice(0, 27)}…` : t
  }
  const width = (c: ClassNodeT) => Math.max(60, label(c).length * charW + 20)

  // centre of each class: the canvas position if they're spread out, else rows by depth in the hierarchy
  const centre = new Map<string, { x: number; y: number }>()
  const distinct = new Set(classes.map((c) => `${Math.round(c.position.x / 20)},${Math.round(c.position.y / 20)}`))
  if (distinct.size >= Math.max(2, classes.length * 0.8)) {
    for (const c of classes) {
      const w = c.measured?.width ?? width(c)
      const h = c.measured?.height ?? BOX_H
      centre.set(c.id, { x: c.position.x + w / 2, y: c.position.y + h / 2 })
    }
  } else {
    const depth = new Map<string, number>()
    const depthOf = (id: string, seen = new Set<string>()): number => {
      if (depth.has(id)) return depth.get(id)!
      if (seen.has(id)) return 0
      seen.add(id)
      const ups = edges.filter((e) => e.data?.kind === 'subClassOf' && e.source === id && ids.has(e.target)).map((e) => e.target)
      const d = ups.length ? 1 + Math.max(...ups.map((u) => depthOf(u, seen))) : 0
      depth.set(id, d)
      return d
    }
    const rows = new Map<number, ClassNodeT[]>()
    for (const c of classes) rows.set(depthOf(c.id), [...(rows.get(depthOf(c.id)) ?? []), c])
    for (const [d, row] of rows) {
      let x = 0
      for (const c of row) {
        const w = width(c)
        centre.set(c.id, { x: x + w / 2, y: d * 110 })
        x += w + 40
      }
    }
  }

  const xs = classes.map((c) => centre.get(c.id)!)
  const pad = 40
  const minX = Math.min(...xs.map((p, i) => p.x - width(classes[i]) / 2)) - pad
  const maxX = Math.max(...xs.map((p, i) => p.x + width(classes[i]) / 2)) + pad
  const minY = Math.min(...xs.map((p) => p.y)) - BOX_H - pad
  const maxY = Math.max(...xs.map((p) => p.y)) + BOX_H + pad
  const W = Math.max(200, maxX - minX)
  const H = Math.max(120, maxY - minY)
  const byId = new Map(classes.map((c) => [c.id, c]))

  /** where the line from a box's centre towards a point leaves the box */
  const border = (id: string, toward: { x: number; y: number }) => {
    const c = centre.get(id)!
    const hw = width(byId.get(id)!) / 2
    const hh = BOX_H / 2
    const dx = toward.x - c.x
    const dy = toward.y - c.y
    if (!dx && !dy) return c
    const s = Math.min(dx ? hw / Math.abs(dx) : Infinity, dy ? hh / Math.abs(dy) : Infinity)
    return { x: c.x + dx * s, y: c.y + dy * s }
  }
  const r = (n: number) => Math.round(n * 10) / 10

  const lines: string[] = []
  const labels: string[] = []
  const pairCount = new Map<string, number>()
  for (const e of edges) {
    if (!e.data || !ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue
    if (e.data.kind !== 'subClassOf' && e.data.kind !== 'objectProperty') continue
    const a = border(e.source, centre.get(e.target)!)
    const b = border(e.target, centre.get(e.source)!)
    if (e.data.kind === 'subClassOf') {
      lines.push(`<line class="isa" x1="${r(a.x)}" y1="${r(a.y)}" x2="${r(b.x)}" y2="${r(b.y)}" marker-end="url(#isa)"/>`)
    } else {
      // several links between the same two classes: bend them apart
      const pk = [e.source, e.target].sort().join('|')
      const k = pairCount.get(pk) ?? 0
      pairCount.set(pk, k + 1)
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1
      const off = k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 26
      const cx = mx - ((b.y - a.y) / len) * off
      const cy = my + ((b.x - a.x) / len) * off
      const outside = outsideTerm(meta, e.data.label) ? ' outside' : ''
      lines.push(`<path class="rel${outside}" d="M${r(a.x)},${r(a.y)} Q${r(cx)},${r(cy)} ${r(b.x)},${r(b.y)}" marker-end="url(#rel)"/>`)
      const lx = (a.x + 2 * cx + b.x) / 4
      const ly = (a.y + 2 * cy + b.y) / 4
      labels.push(`<text class="rel-label${outside}" x="${r(lx)}" y="${r(ly - 3)}">${esc(e.data.label)}</text>`)
    }
  }
  const boxes = classes.map((c) => {
    const p = centre.get(c.id)!
    const w = width(c)
    const outside = outsideTerm(meta, c.data.label) ? ' outside' : ''
    const deprecated = isDeprecated(c.data.annotations) ? ' deprecated' : ''
    return `<a href="#${anchor.get(c.id)}" xlink:href="#${anchor.get(c.id)}"><g class="cls${outside}${deprecated}"><title>${esc(nameOf(c))}</title><rect x="${r(p.x - w / 2)}" y="${r(p.y - BOX_H / 2)}" width="${w}" height="${BOX_H}" rx="6"/><text x="${r(p.x)}" y="${r(p.y + 4)}">${esc(label(c))}</text></g></a>`
  })
  return `<div class="diagram"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${r(minX)} ${r(minY)} ${r(W)} ${r(H)}" width="${Math.round(W)}" role="img" aria-label="Class diagram">
<defs><marker id="isa" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" orient="auto-start-reverse"><path d="M1,1 L11,6 L1,11 Z" fill="#fff" stroke="#475569"/></marker><marker id="rel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M1,1 L9,5 L1,9" fill="none" stroke="#94a3b8"/></marker></defs>
${lines.join('\n')}
${labels.join('\n')}
${boxes.join('\n')}
</svg></div>`
}

const CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; }
main { max-width: 1080px; margin: 0 auto; padding: 32px 24px 64px; }
h1 { font-size: 30px; margin: 0 0 12px; }
h2 { font-size: 22px; margin: 40px 0 6px; padding-bottom: 6px; border-bottom: 2px solid #e0e7ff; }
h3 { font-size: 17px; margin: 0 0 2px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
h4 { margin: 0 0 4px; font-size: 13px; text-transform: uppercase; letter-spacing: .04em; color: #475569; }
a { color: #4338ca; text-decoration: none; }
a:hover { text-decoration: underline; }
code { font: 13px ui-monospace, Consolas, monospace; }
header { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px 24px; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 10px 0; }
dt { color: #64748b; font-size: 13px; padding-top: 1px; }
dd { margin: 0; }
dd ul { margin: 0; padding-left: 18px; }
.intro { color: #64748b; margin: 0 0 16px; }
.toc { margin-top: 24px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 4px 24px 16px; }
.toc h2 { border: none; margin: 12px 0 8px; font-size: 18px; }
.toc-groups { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 16px; }
.toc ul { list-style: none; margin: 0; padding: 0; font-size: 14px; max-height: 360px; overflow: auto; }
.entity { background: #fff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px 20px; margin: 12px 0; scroll-margin-top: 12px; }
.entity:target { border-color: #6366f1; box-shadow: 0 0 0 3px rgb(99 102 241 / .2); }
.entity.is-outside { border-style: dashed; background: #fbfcfe; }
.entity.is-deprecated h3 { text-decoration: line-through; color: #64748b; }
.iri code { color: #6366f1; font-size: 12px; }
.definition { margin: 8px 0; }
.note { margin: 8px 0; color: #475569; background: #f1f5f9; border: 1px dashed #cbd5e1; border-radius: 6px; padding: 6px 10px; font-size: 14px; }
.badge { font-size: 11px; font-weight: 600; border-radius: 999px; padding: 1px 8px; background: #eef2ff; color: #4338ca; }
.badge.deprecated { background: #fef2f2; color: #b91c1c; }
.badge.outside { background: #f1f5f9; color: #475569; border: 1px dashed #94a3b8; }
.badge.defined { background: #ecfdf5; color: #047857; }
.muted { color: #64748b; }
.missing { color: #b91c1c; }
.lang { font-size: 11px; color: #64748b; border: 1px solid #e2e8f0; border-radius: 4px; padding: 0 4px; }
.value { background: #f1f5f9; border-radius: 4px; padding: 0 6px; }
a.outside-term { color: #475569; }
table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 14px; }
th, td { text-align: left; padding: 5px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
thead th { color: #475569; font-size: 12px; font-weight: 600; border-bottom: 1px solid #e2e8f0; }
table.annotations th { width: 180px; color: #64748b; font-weight: normal; font-size: 13px; }
tr.deprecated td:first-child { text-decoration: line-through; }
.diagram { background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 8px; overflow: auto; max-height: 720px; }
.diagram svg { display: block; max-width: none; height: auto; font: 12px system-ui, sans-serif; }
.diagram .cls rect { fill: #eef2ff; stroke: #6366f1; stroke-width: 1.2; }
.diagram .cls text { text-anchor: middle; fill: #1e1b4b; font-weight: 600; }
.diagram .cls.outside rect { fill: #f1f5f9; stroke: #94a3b8; stroke-dasharray: 4 3; }
.diagram .cls.outside text { fill: #475569; }
.diagram .cls.deprecated text { text-decoration: line-through; }
.diagram a:hover rect { stroke-width: 2.5; }
.diagram .isa { stroke: #475569; stroke-width: 1.2; }
.diagram .rel { fill: none; stroke: #94a3b8; stroke-width: 1; }
.diagram .rel.outside { stroke-dasharray: 4 3; }
.diagram .rel-label { font-size: 10px; fill: #64748b; text-anchor: middle; paint-order: stroke; stroke: #fff; stroke-width: 3px; }
footer { margin-top: 48px; color: #64748b; font-size: 13px; }
@media print {
  body { background: #fff; }
  .toc ul { max-height: none; }
  .entity { break-inside: avoid; }
  .diagram { max-height: none; overflow: visible; }
}
`
