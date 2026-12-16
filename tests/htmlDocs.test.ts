import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { toHtmlDocs } from '../src/lib/htmlDocs'
import { importOwl } from '../src/lib/importOwl'
import { SAMPLES } from '../src/lib/samples'
import { CATALOG, fromCatalog } from '../src/lib/vocabularies'
import type { AppEdge, AppNode, EdgeData, OntologyMeta } from '../src/types'

const clinical = SAMPLES.find((s) => s.id === 'clinical')!.model
const features = importOwl(readFileSync(new URL('./fixtures/features.ttl', import.meta.url), 'utf8'), 'turtle').model

/** every id="…" and every in-page href="#…" */
const idsOf = (html: string) => [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1])
const hrefsOf = (html: string) => [...html.matchAll(/\shref="#([^"]*)"/g)].map((m) => m[1])

/** open and close tags balance, for the elements the page writes */
function balanced(html: string) {
  const body = html.replace(/<style>[\s\S]*?<\/style>/, '')
  for (const tag of ['section', 'table', 'ul', 'dl', 'svg', 'a', 'header', 'nav', 'main', 'div', 'g', 'h3']) {
    const open = body.match(new RegExp(`<${tag}[\\s>]`, 'g'))?.length ?? 0
    const close = body.match(new RegExp(`</${tag}>`, 'g'))?.length ?? 0
    if (open !== close) return `${tag}: ${open} open, ${close} closed`
  }
  return 'ok'
}

describe('HTML documentation of the Clinical sample', () => {
  const html = toHtmlDocs(clinical.meta, clinical.nodes, clinical.edges, { generatedOn: '2026-01-01' })

  it('is one standalone page', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('<title>Clinical Care — documentation</title>')
    expect(html).not.toMatch(/<script/i)
    // nothing is loaded from elsewhere (annotation links may point out, but load nothing)
    expect(html).not.toMatch(/\ssrc="/)
    expect(html).not.toMatch(/url\((?!#)/)
    expect(html).not.toMatch(/<link\s/i)
    expect(balanced(html)).toBe('ok')
  })

  it('has a section for every class, property, enumeration and individual, with unique ids', () => {
    const ids = idsOf(html)
    expect(new Set(ids).size).toBe(ids.length)
    const count = (kind: string) => ids.filter((i) => i.startsWith(`${kind}-`)).length
    expect(count('class')).toBe(clinical.nodes.filter((n) => n.type === 'class').length)
    expect(count('enum')).toBe(clinical.nodes.filter((n) => n.type === 'enum').length)
    expect(count('ind')).toBe(clinical.nodes.filter((n) => n.type === 'individual').length)
    expect(count('op')).toBeGreaterThan(10)
    expect(count('dp')).toBeGreaterThan(10)
    expect(ids).toEqual(expect.arrayContaining(['class-Patient', 'op-hasCareProvider', 'dp-birthDate', 'ind-MariaOkafor']))
  })

  it('links only to ids on the page', () => {
    const ids = new Set(idsOf(html))
    const broken = hrefsOf(html).filter((h) => !ids.has(h))
    expect(broken).toEqual([])
  })

  it('describes classes: hierarchy, definition, conditions, properties and members', () => {
    const patient = html.slice(html.indexOf('id="class-Patient"'), html.indexOf('</section>', html.indexOf('id="class-Patient"')))
    expect(patient).toContain('<code title="https://example.org/clinical#Patient">care:Patient</code>')
    expect(patient).toMatch(/<dt>Is a<\/dt><dd><a href="#class-Person">Person<\/a>/)
    expect(patient).toContain('href="#dp-medicalRecordNumber"')
    expect(patient).toContain('href="#ind-MariaOkafor"')
    const highRisk = html.slice(html.indexOf('id="class-HighRiskPatient"'))
    expect(highRisk).toMatch(/badge defined/)
    expect(highRisk).toContain('Necessary and sufficient')
  })

  it('explains characteristics, inverses and chains in words', () => {
    expect(html).toMatch(/<b>Functional<\/b>: Each /)
    expect(html).toMatch(/<dt>Implied by<\/dt><dd><ul><li><a href="#op-encounterFor"><code>hasEncounter<\/code><\/a> then /)
    expect(html).toContain('the same link read the other way')
  })

  it('draws an overview diagram whose classes link to their sections', () => {
    const svg = html.slice(html.indexOf('<svg'), html.indexOf('</svg>'))
    expect(svg).toContain('viewBox=')
    expect(svg).toContain('<a href="#class-Patient"')
    expect(svg).toMatch(/<line class="isa"/)
    expect(svg).toMatch(/<path class="rel"/)
    expect(toHtmlDocs(clinical.meta, clinical.nodes, clinical.edges, { diagram: false })).not.toContain('<svg')
  })
})

describe('the features fixture (imported, no canvas positions)', () => {
  const html = toHtmlDocs(features.meta, features.nodes, features.edges, { generatedOn: '2026-01-01' })
  it('lays the diagram out by the hierarchy and keeps every link working', () => {
    expect(html).toContain('<svg')
    expect(balanced(html)).toBe('ok')
    const ids = new Set(idsOf(html))
    expect(hrefsOf(html).filter((h) => !ids.has(h))).toEqual([])
    expect(html).toContain('<dt>Imports</dt>')
  })
})

describe('text from the model', () => {
  const meta: OntologyMeta = {
    name: 'Shop <b>& co</b>',
    baseIri: 'https://example.org/shop',
    prefix: 'shop',
    vocabularies: [fromCatalog(CATALOG.find((c) => c.prefix === 'foaf')!)],
    annotations: [{ id: 'a1', property: 'dcterms:source', value: 'javascript:alert(1)' }],
  }
  const nodes = [
    { id: 'c1', type: 'class', position: { x: 0, y: 0 }, data: { label: 'Order<script>alert(1)</script>', description: 'Tom & Jerry\'s "orders" <img src=x onerror=alert(1)>', dataProperties: [] } },
    { id: 'c2', type: 'class', position: { x: 300, y: 0 }, data: { label: 'foaf:Person', description: 'should not show', dataProperties: [] } },
  ] as unknown as AppNode[]
  const edges = [
    { id: 'e1', source: 'c1', target: 'c2', type: 'labeled', data: { kind: 'objectProperty', label: 'foaf:knows', cardinality: '0..*', inverse: '', description: '' } as EdgeData },
  ] as AppEdge[]
  const html = toHtmlDocs(meta, nodes, edges)

  it('is escaped, never markup', () => {
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>& co</b>')
    expect(html).toContain('Order&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('Tom &amp; Jerry&#39;s &quot;orders&quot; &lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('<h1>Shop &lt;b&gt;&amp; co&lt;/b&gt;</h1>')
    // only web and mail addresses become links
    expect(html).not.toContain('href="javascript:')
  })

  it('marks outside terms as such, without a definition', () => {
    const person = html.slice(html.indexOf('id="class-foaf-Person"'), html.indexOf('</section>', html.indexOf('id="class-foaf-Person"')))
    expect(person).toContain('from FOAF')
    expect(person).toContain('<code title="http://xmlns.com/foaf/0.1/Person">foaf:Person</code>')
    expect(person).not.toContain('should not show')
    expect(html).toContain('id="op-foaf-knows"')
    expect(html).toMatch(/<g class="cls outside">/)
    expect(html).toContain('<dt>Outside vocabularies</dt>')
  })
})
