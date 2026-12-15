import type { AppEdge, AppNode, ClassNodeT, DataProperty, Range } from '../types'
import { selfAndAncestors } from './disjoint'
import { enumIdOf, isClass, isEnumRange, isIndividual, typesOf } from './model'
import { propKey } from './properties'
import type { DataProblem, Question, Statement } from './reasoner'

/**
 * Help for fixing what the checks find: for a SHACL problem, what it means, what usually fixes it and, where the
 * right change is clear, a one-click fix; for the reasoner, what the statements in an explanation do and which to
 * change.
 */

/** A one-click fix, carried out by the panel (kept as data so it can be tested). */
export type Fix =
  | { kind: 'addValue'; individual: string; property: string; label: string }
  | { kind: 'makeOptional'; cls: string; propId: string; label: string }
  | { kind: 'allowMany'; cls: string; propId: string; label: string }
  | { kind: 'addEnumValue'; enumId: string; value: string; label: string }
  | { kind: 'select'; id: string; label: string }

export type Tip = { text: string; fixes: Fix[] }

type Model = { nodes: AppNode[]; edges: AppEdge[] }

/** An individual's classes and all their superclasses, nearest first. */
function classesOf(id: string, { nodes, edges }: Model): ClassNodeT[] {
  const ids = new Set<string>()
  for (const c of typesOf(id, nodes, edges)) for (const a of selfAndAncestors(c.id, edges)) ids.add(a)
  return [...ids].map((x) => nodes.find((n) => n.id === x)).filter((n): n is ClassNodeT => !!n && isClass(n))
}

/** Classes given by id, and all their superclasses, nearest first. */
function withAncestors(ids: string[], { nodes, edges }: Model): ClassNodeT[] {
  const all = new Set<string>()
  for (const c of ids) for (const a of selfAndAncestors(c, edges)) all.add(a)
  return [...all].map((x) => nodes.find((n) => n.id === x)).filter((n): n is ClassNodeT => !!n && isClass(n))
}

/** The class (among the individual's) that declares a data property, and the declaration. */
function dataPropertyOf(individual: string | ClassNodeT[], name: string, m: Model): { cls: ClassNodeT; dp: DataProperty } | undefined {
  for (const cls of typeof individual === 'string' ? classesOf(individual, m) : individual) {
    const dp = cls.data.dataProperties.find((p) => propKey(p.name) === propKey(name))
    if (dp) return { cls, dp }
  }
  return undefined
}

/** The link (among the individual's classes) with this name, or whose inverse has it. */
function linkOf(individual: string | ClassNodeT[], name: string, m: Model): AppEdge | undefined {
  const classes = new Set((typeof individual === 'string' ? classesOf(individual, m) : individual).map((c) => c.id))
  return m.edges.find(
    (e) =>
      e.data?.kind === 'objectProperty' &&
      ((classes.has(e.source) && propKey(e.data.label) === propKey(name)) || (classes.has(e.target) && propKey(e.data.inverse) === propKey(name))),
  )
}

/** The class (among the individual's) with a restriction on this property. */
function restrictionOwner(individual: string | ClassNodeT[], name: string, m: Model): ClassNodeT | undefined {
  return (typeof individual === 'string' ? classesOf(individual, m) : individual).find((c) => (c.data.restrictions ?? []).some((r) => propKey(r.property) === propKey(name)))
}

/** "a Ward", "an Organization" */
const a = (w: string | undefined) => `${/^[aeiou]/i.test(w ?? '') ? 'an' : 'a'} ${w ?? ''}`

const label = (id: string | undefined, m: Model) => (id ? (m.nodes.find((n) => n.id === id)?.data.label ?? '?') : '?')

const EXAMPLES: Partial<Record<Range, string>> = {
  integer: 'a whole number, like 42',
  decimal: 'a number, like 3.5',
  boolean: 'true or false',
  date: 'a date, like 2024-05-01',
  dateTime: 'a date and time, like 2024-05-01T08:30:00Z',
  anyURI: 'a web address, like https://example.org/x',
}

/** What a data check problem means and how to fix it. */
export function dataProblemTip(p: DataProblem, m: Model): Tip {
  const who = p.node ? label(p.node, m) : p.focus
  const prop = p.property
  const fixes: Fix[] = []
  const selectFix = (id: string | undefined, text: string) => {
    if (id && !fixes.some((f) => f.kind === 'select' && f.id === id)) fixes.push({ kind: 'select', id, label: text })
  }
  const value = p.valueNode ? label(p.valueNode, m) : p.value

  const dpDef = p.node && prop ? dataPropertyOf(p.node, prop, m) : undefined
  const link = p.node && prop && !dpDef ? linkOf(p.node, prop, m) : undefined
  const restricted = p.node && prop ? restrictionOwner(p.node, prop, m) : undefined

  switch (p.constraint) {
    case 'MinCount': {
      if (dpDef) {
        fixes.push({ kind: 'addValue', individual: p.node!, property: dpDef.dp.name, label: `Add a ${dpDef.dp.name}` })
        fixes.push({ kind: 'makeOptional', cls: dpDef.cls.id, propId: dpDef.dp.id, label: `Make it optional on ${dpDef.cls.data.label}` })
        return {
          text: `${who} has no ${prop}, which every ${dpDef.cls.data.label} must have. Add the value — or, if some ${dpDef.cls.data.label}s really have none, make ${prop} optional on the class.`,
          fixes,
        }
      }
      if (link) {
        selectFix(link.id, `Edit the ${prop} link`)
        const target = label(link.data?.inverse && propKey(link.data.inverse) === propKey(prop!) ? link.source : link.target, m)
        return {
          text: `${who} needs a ${prop} link to ${a(target)}. Drag from ${who}'s dot onto ${a(target)} individual, or use Relate to individual… on its panel. If it isn't always known, change the link's cardinality to optional (0..1 or 0..*).`,
          fixes,
        }
      }
      break
    }
    case 'MaxCount': {
      if (dpDef) {
        fixes.push({ kind: 'allowMany', cls: dpDef.cls.id, propId: dpDef.dp.id, label: `Allow many on ${dpDef.cls.data.label}` })
        return {
          text: `${who} has more than one ${prop}, but ${a(dpDef.cls.data.label)} has at most one. Remove the extra values on ${who}'s panel — or, if several are normal, allow many values on the class.`,
          fixes,
        }
      }
      if (link) {
        selectFix(link.id, `Edit the ${prop} link`)
        return {
          text: `${who} has too many ${prop} links. Remove the extra ones (select a link and press Delete), or raise the link's cardinality.`,
          fixes,
        }
      }
      if (prop) {
        return {
          text: `${prop} allows only one value (it is functional, or inverse functional), and ${who} has several. Remove the extras — or, if the values name the same thing, mark them Same as each other.`,
          fixes,
        }
      }
      break
    }
    case 'In': {
      if (dpDef && isEnumRange(dpDef.dp.range)) {
        const en = m.nodes.find((n) => n.id === enumIdOf(dpDef.dp.range as `enum:${string}`))
        if (en?.type === 'enum') {
          if (value) fixes.push({ kind: 'addEnumValue', enumId: en.id, value, label: `Add “${value}” to ${en.data.label}` })
          selectFix(en.id, `Open ${en.data.label}`)
          return {
            text: `“${value ?? ''}” isn't one of ${en.data.label}'s values (${en.data.values.join(', ')}). Pick one of them on ${who}'s panel — or, if it's a real value that's missing, add it to ${en.data.label}.`,
            fixes,
          }
        }
      }
      if (!prop) {
        const closed = p.node ? classesOf(p.node, m).find((c) => c.data.enumerated) : undefined
        selectFix(closed?.id, closed ? `Open ${closed.data.label}` : '')
        return {
          text: `${closed?.data.label ?? 'Its class'} lists all of its members, and ${who} isn't one of them. Remove ${who} from the class, or turn off “only these members” on the class.`,
          fixes,
        }
      }
      break
    }
    case 'Datatype':
    case 'Or': {
      const range = dpDef?.dp.range
      if (range && EXAMPLES[range]) {
        return { text: `“${value ?? ''}” isn't ${EXAMPLES[range]}, which ${prop} needs. Correct the value on ${who}'s panel.`, fixes }
      }
      if (range === 'string' || p.constraint === 'Or') {
        return { text: `${prop} takes text; this value has another type. Re-enter it as plain text.`, fixes }
      }
      break
    }
    case 'Class': {
      if (prop) {
        const target = link ? label(link.data?.inverse && propKey(link.data.inverse) === propKey(prop) ? link.source : link.target, m) : undefined
        selectFix(p.valueNode, `Open ${value}`)
        return {
          text: `${value} isn't ${target ? a(target) : 'a member of the required class'}, and ${who}'s ${prop} must be one. Link ${who} to ${target ? a(target) : 'a suitable individual'} instead — or, if ${value} really is one, make it an instance of ${target ?? 'that class'} (drag from its dot onto the class).`,
          fixes,
        }
      }
      // a declared domain or range
      selectFix(p.node, `Open ${who}`)
      return {
        text: `${p.message} — ${who} isn't. Make ${who} an instance of that class, or remove the statement that uses the property.`,
        fixes,
      }
    }
    case 'QualifiedMinCount':
    case 'QualifiedMaxCount':
    case 'HasValue': {
      selectFix(restricted?.id, `Open ${restricted?.data.label ?? ''}'s restrictions`)
      const how =
        p.constraint === 'QualifiedMaxCount'
          ? `Remove ${prop} links until it fits`
          : p.constraint === 'HasValue'
            ? `Give ${who} that ${prop} value`
            : `Add a ${prop} link from ${who} to an individual of the class the rule names`
      return {
        text: `This is a restriction on ${restricted?.data.label ?? 'one of its classes'}: ${p.message?.replace(/^Every [^:]+: /, '')}. ${how} — or, if the rule is too strict, change the restriction on the class.`,
        fixes,
      }
    }
    case 'Not': {
      const classes = p.node ? typesOf(p.node, m.nodes, m.edges).map((c) => c.data.label) : []
      return {
        text: `${p.message}, but ${who} is ${classes.length ? classes.map(a).join(' and ') : 'both'}. Remove one of its classes (Instance of, on its panel) — or, if the two really can overlap, remove the disjointness on the classes.`,
        fixes,
      }
    }
    case 'Key': {
      const others = m.nodes.filter(
        (n) => isIndividual(n) && n.id !== p.node && prop && n.data.values.some((v) => propKey(v.property) === propKey(prop) && v.value.trim() === p.value),
      )
      for (const o of others) selectFix(o.id, `Open ${o.data.label}`)
      return {
        text: `A key identifies each individual, so no two may share it. Change ${who}'s ${prop ?? 'key'} — or, if both names are the same thing, keep one of them and remove the other.`,
        fixes,
      }
    }
    case 'Closed':
      return {
        text: `${who} uses ${prop}, which none of its classes name, and the shapes are closed. Add ${prop} to one of its classes, or remove the value.`,
        fixes,
      }
  }
  return { text: `${p.message}. Change ${who}'s data to meet the rule, or change the rule on the class.`, fixes }
}

/**
 * The same for a problem in a data file: the fix is in the file, or — when the rule is wrong — in the model, so the
 * one-click fixes change the model only. `classIds` are the classes the file puts the individual in.
 */
export function fileProblemTip(p: DataProblem & { classIds: string[] }, m: Model): Tip {
  const who = p.focus
  const prop = p.property
  const classes = withAncestors(p.classIds, m)
  const fixes: Fix[] = []
  const selectFix = (id: string | undefined, text: string) => {
    if (id && !fixes.some((f) => f.kind === 'select' && f.id === id)) fixes.push({ kind: 'select', id, label: text })
  }
  const value = p.valueNode ? label(p.valueNode, m) : p.value
  const dpDef = prop ? dataPropertyOf(classes, prop, m) : undefined
  const link = prop && !dpDef ? linkOf(classes, prop, m) : undefined
  const linkTarget = link && prop ? label(link.data?.inverse && propKey(link.data.inverse) === propKey(prop) ? link.source : link.target, m) : undefined

  switch (p.constraint) {
    case 'MinCount':
      if (dpDef) {
        fixes.push({ kind: 'makeOptional', cls: dpDef.cls.id, propId: dpDef.dp.id, label: `Make it optional on ${dpDef.cls.data.label}` })
        return { text: `${who} has no ${prop}, which every ${dpDef.cls.data.label} must have. Fill it in, in the file — or, if some ${dpDef.cls.data.label}s really have none, make ${prop} optional on the class.`, fixes }
      }
      if (link) {
        selectFix(link.id, `Edit the ${prop} link`)
        return { text: `${who} needs a ${prop} link to ${a(linkTarget)}: give the name of ${a(linkTarget)} in the file. If it isn't always known, make the link optional (0..1 or 0..*).`, fixes }
      }
      break
    case 'MaxCount':
      if (dpDef) {
        fixes.push({ kind: 'allowMany', cls: dpDef.cls.id, propId: dpDef.dp.id, label: `Allow many on ${dpDef.cls.data.label}` })
        return { text: `${who} has more than one ${prop}, but ${a(dpDef.cls.data.label)} has at most one. Remove the extra values from the file (in a CSV, two rows with the same ID are merged) — or, if several are normal, allow many on the class.`, fixes }
      }
      if (link) {
        selectFix(link.id, `Edit the ${prop} link`)
        return { text: `${who} has too many ${prop} links. Remove the extra ones from the file, or raise the link's cardinality.`, fixes }
      }
      if (prop) return { text: `${prop} allows only one value (it is functional, or inverse functional), and ${who} has several. Remove the extras from the file.`, fixes }
      break
    case 'In': {
      if (dpDef && isEnumRange(dpDef.dp.range)) {
        const en = m.nodes.find((n) => n.id === enumIdOf(dpDef.dp.range as `enum:${string}`))
        if (en?.type === 'enum') {
          if (value) fixes.push({ kind: 'addEnumValue', enumId: en.id, value, label: `Add “${value}” to ${en.data.label}` })
          selectFix(en.id, `Open ${en.data.label}`)
          return { text: `“${value ?? ''}” isn't one of ${en.data.label}'s values (${en.data.values.join(', ')}). Correct it in the file — check spelling and capitals — or, if it's a real value that's missing, add it to ${en.data.label}.`, fixes }
        }
      }
      if (!prop) {
        const closed = classes.find((c) => c.data.enumerated)
        selectFix(closed?.id, closed ? `Open ${closed.data.label}` : '')
        return { text: `${closed?.data.label ?? 'Its class'} lists all of its members, and ${who} isn't one of them. Use one of its members in the file, or turn off “only these members” on the class.`, fixes }
      }
      break
    }
    case 'Datatype':
    case 'Or': {
      const range = dpDef?.dp.range
      if (range && EXAMPLES[range]) return { text: `“${value ?? ''}” isn't ${EXAMPLES[range]}, which ${prop} needs. Correct it in the file.`, fixes }
      if (range === 'string' || p.constraint === 'Or') return { text: `${prop} takes text; this value has another type. Write it as plain text in the file.`, fixes }
      break
    }
    case 'Class':
      if (prop) {
        selectFix(p.valueNode, `Open ${value}`)
        return { text: `${value} isn't ${linkTarget ? a(linkTarget) : 'a member of the required class'}, and ${who}'s ${prop} must be one. Point it at ${linkTarget ? a(linkTarget) : 'a suitable individual'} — or, if ${value} is one, say so: give it that class in the data${p.valueNode ? ', or on the canvas' : ''}.`, fixes }
      }
      return { text: `${p.message} — ${who} isn't. Give ${who} that class in the file, or remove the statement that uses the property.`, fixes }
    case 'QualifiedMinCount':
    case 'QualifiedMaxCount':
    case 'HasValue': {
      const owner = prop ? restrictionOwner(classes, prop, m) : undefined
      selectFix(owner?.id, `Open ${owner?.data.label ?? ''}'s restrictions`)
      return { text: `This is a restriction on ${owner?.data.label ?? 'one of its classes'}: ${p.message?.replace(/^Every [^:]+: /, '')}. Add or correct ${who}'s ${prop} in the file — or, if the rule is too strict, change the restriction on the class.`, fixes }
    }
    case 'Not': {
      const names = p.classIds.map((id) => label(id, m))
      return { text: `${p.message}, but the file makes ${who} ${names.length ? names.map(a).join(' and ') : 'both'}. Remove one of its types from the file — or, if the classes really can overlap, remove the disjointness.`, fixes }
    }
    case 'Key':
      return { text: `A key identifies each individual, so no two may share it. Correct ${who}'s ${prop ?? 'key'} in the file — or, if both are the same thing, give them the same name (ID) so they are read as one.`, fixes }
    case 'Closed':
      return { text: `${who} uses ${prop}, which the model doesn't name. Remove it from the file (in a CSV, skip the column), correct its name if it's misspelled, or add ${prop} to one of ${who}'s classes.`, fixes }
  }
  return { text: `${p.message}. Correct the file to meet the rule, or change the rule on the class.`, fixes }
}

// ---------- reasoner ----------

/** What one kind of statement does, and how to loosen it — by its Manchester keyword. */
const STATEMENT_HELP: { test: RegExp; tip: string }[] = [
  { test: /\sType\s/, tip: 'A “Type” statement puts an individual in a class: if one is wrong, remove it on the individual’s panel (Instance of, or a class expression).' },
  { test: /DisjointWith|DisjointClasses|DisjointUnion/, tip: 'Disjoint classes can share no members. If something really is both, remove the disjointness (class panel → Disjoint with, or “subclasses don’t overlap” on the parent).' },
  { test: /\sDomain\s/, tip: 'A domain means anything that uses the property is a member of the domain class. If other things use it too, add those classes to its domain (link the property from them as well) or remove the declared domain.' },
  { test: /\sRange\s/, tip: 'A range means every value of the property is a member of the range class. If other values are allowed, widen it or remove the declared range.' },
  { test: /SubPropertyOf|SubPropertyChain|\so\s/, tip: 'Values of a sub-property (or of a property chain) are also values of the parent property, so the parent’s domain, range and limits apply to them too.' },
  { test: /SubClassOf\s.*\b(some|only|min|max|exactly|value)\b/, tip: 'A restriction (some / only / min / max / exactly / value) holds for every member of the class. If it’s too strict, change or remove it on the class panel (Restrictions).' },
  { test: /EquivalentTo/, tip: 'A definition (EquivalentTo) works both ways: anything that meets it is classified into the class. If that pulls in the wrong things, tighten the definition, or make it a plain restriction (necessary but not sufficient).' },
  { test: /SubClassOf/, tip: 'Every member of a subclass is a member of its superclass, so it gets all of the superclass’s rules.' },
  { test: /Functional|InverseFunctional/, tip: 'A functional property allows one value. Two different values break it — unless they name the same thing (mark them Same as).' },
  { test: /DifferentFrom|DifferentIndividuals|AllDifferent/, tip: 'Different individuals are known to be distinct things, so they count separately against limits like “max 1”.' },
  { test: /InverseOf/, tip: 'An inverse reads the same link backwards, so a fact in one direction is also a fact in the other.' },
  { test: /\bnot\b/, tip: '“not X” excludes every member of X.' },
  { test: /Transitive/, tip: 'A transitive property chains: a→b and b→c give a→c.' },
  { test: /Symmetric/, tip: 'A symmetric property works both ways: a→b gives b→a.' },
]

/** Plain-language guidance for one explanation (a minimal set of statements), most relevant first. */
export function explanationTips(statements: Statement[], kind: Question['kind']): string[] {
  const text = statements.map((s) => s.text)
  const tips: string[] = []
  if (kind === 'inconsistent' || kind === 'unsatisfiable') {
    tips.push(
      kind === 'inconsistent'
        ? 'These statements contradict each other. Changing any one of them removes this contradiction; pick the one that is actually wrong — most often a fact about an individual, or a domain, range or disjointness that is too broad.'
        : 'These statements together leave the class no possible members. Changing any one of them fixes it; most often the class is under two disjoint classes, or its restrictions conflict.',
    )
  } else {
    tips.push('This follows from the statements above. If it shouldn’t, change one of them: the conclusion goes away with it.')
  }
  for (const h of STATEMENT_HELP) if (text.some((t) => h.test.test(` ${t} `))) tips.push(h.tip)
  return tips
}

/** General guidance for each kind of reasoner finding. */
export const REASONER_HELP = {
  inconsistent:
    'An inconsistent ontology has no possible world in which all its statements are true, and a reasoner can then conclude anything. Open the reasons below: each one is a minimal set of statements that clash, so changing any single statement in a reason resolves it.',
  unsatisfiable:
    'Nothing can be a member of this class: its conditions contradict each other. It isn’t an error until an individual is put in it (then the ontology becomes inconsistent), but it is almost always a mistake. Why? shows the conflicting statements.',
  inferred:
    'Inferences aren’t errors: they are what the model already says. A surprising one usually means a definition, domain or range says more than intended — Why? shows which statements to look at.',
}
