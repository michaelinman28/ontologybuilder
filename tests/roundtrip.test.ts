import { describe, expect, it } from 'vitest'
import { Parser } from 'n3'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { importOwl } from '../src/lib/importOwl'
import { validate } from '../src/lib/validate'

/** triples with no blank node in them, as sorted strings: the named part of the graph */
function namedTriples(ttl: string): { all: number; named: string[] } {
  const qs = new Parser().parse(ttl)
  const term = (t: { termType: string; value: string; language?: string; datatype?: { value: string } }) =>
    t.termType === 'Literal' ? `"${t.value}"@${t.language ?? ''}^^${t.datatype?.value ?? ''}` : t.value
  const named = qs
    .filter((q) => q.subject.termType !== 'BlankNode' && q.object.termType !== 'BlankNode')
    .map((q) => `${term(q.subject)} ${term(q.predicate)} ${term(q.object as never)}`)
    .sort()
  return { all: qs.length, named }
}

describe.each(SAMPLES.map((s) => [s.label, s] as const))('sample: %s', (_label, sample) => {
  const { meta, nodes, edges } = sample.model

  it('has no problems', () => {
    expect(validate(nodes, edges, meta)).toEqual([])
  })

  it('exports Turtle that parses', () => {
    expect(namedTriples(toTurtle(meta, nodes, edges)).all).toBeGreaterThan(50)
  })

  it('round-trips through import with no notes and the same OWL', () => {
    const ttl = toTurtle(meta, nodes, edges)
    const { model, report } = importOwl(ttl, 'turtle')
    expect(report.notes).toEqual([])
    expect(validate(model.nodes, model.edges, model.meta)).toEqual([])
    const again = toTurtle(model.meta, model.nodes, model.edges)
    const a = namedTriples(ttl)
    const b = namedTriples(again)
    expect(b.all).toBe(a.all)
    expect(b.named).toEqual(a.named)
  })
})
