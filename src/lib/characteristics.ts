import type { Cardinality, Characteristic } from '../types'

type Info = {
  label: string
  short: string
  owl: string
  /** plain-language meaning, using the link's own words */
  explain: (src: string, prop: string, tgt: string) => string
}

export const CHARACTERISTIC_INFO: Record<Characteristic, Info> = {
  functional: {
    label: 'Functional',
    short: 'F',
    owl: 'owl:FunctionalProperty',
    explain: (s, p, t) => `Each ${s} ${p} at most one ${t}.`,
  },
  inverseFunctional: {
    label: 'Inverse functional',
    short: 'IF',
    owl: 'owl:InverseFunctionalProperty',
    explain: (s, p, t) => `Each ${t} is ${p}-linked from at most one ${s}, so it identifies its ${s}.`,
  },
  transitive: {
    label: 'Transitive',
    short: 'T',
    owl: 'owl:TransitiveProperty',
    explain: (s, p) => `If A ${p} B and B ${p} C, then A ${p} C (e.g. part-of, ancestor-of between ${s}s).`,
  },
  symmetric: {
    label: 'Symmetric',
    short: 'S',
    owl: 'owl:SymmetricProperty',
    explain: (_s, p) => `If A ${p} B, then B ${p} A (e.g. sibling-of, compatible-with).`,
  },
  asymmetric: {
    label: 'Asymmetric',
    short: 'AS',
    owl: 'owl:AsymmetricProperty',
    explain: (_s, p) => `If A ${p} B, then B never ${p} A (e.g. parent-of).`,
  },
  reflexive: {
    label: 'Reflexive',
    short: 'R',
    owl: 'owl:ReflexiveProperty',
    explain: (_s, p) => `Everything ${p} itself. In OWL this applies to every individual, not only these classes.`,
  },
  irreflexive: {
    label: 'Irreflexive',
    short: 'IR',
    owl: 'owl:IrreflexiveProperty',
    explain: (_s, p) => `Nothing ${p} itself.`,
  },
}

export type CharacteristicProblem = { level: 'error' | 'warning'; message: string }

const MANY: Cardinality[] = ['0..*', '1..*']

/**
 * Problems with a link's characteristics: contradictions, OWL 2 DL restrictions,
 * and combinations that rarely mean what the modeler intends.
 */
export function characteristicProblems(
  chars: Characteristic[] | undefined,
  opts: { selfLink: boolean; cardinality: Cardinality; inverse: string; label: string },
): CharacteristicProblem[] {
  const c = new Set(chars ?? [])
  const out: CharacteristicProblem[] = []
  const has = (x: Characteristic) => c.has(x)

  if (has('symmetric') && has('asymmetric')) out.push({ level: 'error', message: 'Symmetric and asymmetric contradict each other.' })
  if (has('reflexive') && has('irreflexive')) out.push({ level: 'error', message: 'Reflexive and irreflexive contradict each other.' })
  if (has('reflexive') && has('asymmetric')) {
    out.push({ level: 'error', message: 'Reflexive and asymmetric contradict each other (A relates to A both must and must not hold).' })
  }

  // OWL 2 DL: a transitive property is "non-simple" and can't be used with these
  if (has('transitive')) {
    const clash = (['functional', 'inverseFunctional', 'asymmetric', 'irreflexive'] as Characteristic[]).filter(has)
    if (clash.length) {
      out.push({
        level: 'error',
        message: `OWL 2 DL doesn't allow transitive together with ${clash.map((x) => CHARACTERISTIC_INFO[x].label.toLowerCase()).join(' or ')}.`,
      })
    }
    if (opts.cardinality !== '0..*') {
      out.push({
        level: 'warning',
        message: `OWL 2 DL doesn't allow cardinality limits on a transitive property; the ${opts.cardinality} limit is left out of the OWL export.`,
      })
    }
  }

  if (has('functional') && MANY.includes(opts.cardinality)) {
    out.push({ level: 'error', message: `Functional means at most one target, but the cardinality is ${opts.cardinality}.` })
  }
  if (!opts.selfLink && (['symmetric', 'transitive', 'reflexive'] as Characteristic[]).some(has)) {
    out.push({
      level: 'warning',
      message: 'Symmetric, transitive and reflexive usually need the same class at both ends (a link from a class to itself).',
    })
  }
  if (has('symmetric') && opts.inverse.trim() && opts.inverse.trim() !== opts.label.trim()) {
    out.push({ level: 'warning', message: 'A symmetric property is its own inverse; the separate inverse name is redundant.' })
  }
  if (has('reflexive')) {
    out.push({ level: 'warning', message: 'Reflexive is global in OWL: every individual (of any class) relates to itself. Usually not intended.' })
  }
  return out
}
