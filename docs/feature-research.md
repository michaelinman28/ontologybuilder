# Ontology Modeler compared with industry tools

*Updated 15 December 2026, after the reasoner, SHACL export, the live data check and the fix tips were added. The
earlier version of this note (early December 2026) ranked "no reasoner" and "no SHACL" as the two largest gaps; both
are now closed. Facts about the other tools come from their release pages and documentation, not hands-on use.*

## 1. What the tool is now

A browser-based, visual-first OWL 2 editor: the diagram *is* the ontology. A small optional local service adds a
real OWL 2 DL reasoner. Tests: 45 app tests (`npm test`) and 14 tests in the service (`reasoner/`).

| Area | What it covers |
|---|---|
| Classes | hierarchy, disjoint classes, disjoint / complete subclasses (`owl:disjointUnionOf`), keys (`owl:hasKey`), closed classes (`owl:oneOf`) |
| Restrictions | some / only / value / min / max / exactly, qualified; necessary conditions and **defined classes** (≡) |
| Class expressions | as restriction fillers: *not C*, *C or D*, *C and D*, one nested restriction (*departmentOf some Hospital*) |
| Object properties | cardinality, inverse, all 7 characteristics, sub-properties, equivalent properties, property chains, declared domain / range |
| Data properties | XSD types, enumerations (`rdfs:Datatype` + `owl:oneOf`), required / many, sub- and equivalent properties |
| Individuals | types (named or a restriction), data values with language tags, facts, negative facts, sameAs, differentFrom, AllDifferent |
| Annotations | labels per language, SKOS definitions / synonyms / examples, provenance, custom annotation properties, annotations on axioms |
| Checks while editing | about 75 checks: OWL 2 DL limits, unsatisfiable classes from disjointness, inconsistent types, sameAs + differentFrom, a fact also stated as false, sub-properties used outside their parent's domain, value types, closed classes |
| **Reasoner** (new) | HermiT 1.4.5 through the OWL API, in a local Java service: consistency, classes with no possible members, inferred subclasses and equivalences, individuals' inferred classes, facts from chains / inverses / sub-properties; inferred links drawn dashed on the canvas; **Why?** gives justifications in Manchester syntax with clickable names |
| **SHACL** (new) | export of shapes generated from the model (types, enumerations, counts, links, restrictions, disjointness, closed classes, keys, functional properties, domains, ranges; optional closed shapes), each rule with a plain-language message |
| **Live data check** (new) | the model's individuals validated with SHACL in the browser half a second after each edit (shacl-engine); problems listed per individual and marked ⚠ on the canvas |
| **Fix help** (new) | *How to fix?* on each data problem, with one-click fixes (add the value, make it optional, allow many, add to the enumeration…); tips under each reasoner explanation on which kind of statement to loosen |
| Views | box and circle layouts, data properties as a graph, auto-organize (ELK), language switch, search (Ctrl+K), minimap, undo / redo |
| Files | JSON save / open, browser autosave, Turtle export, SHACL export, OWL import (Turtle, N-Triples, RDF/XML), command-line export |

## 2. The tools it is compared with

| Tool | Kind | Current state |
|---|---|---|
| **Protégé** (desktop) | the reference OWL editor; tree and form based, plugins, reasoners | 5.6.9 (7 March 2026) is the current release; 6.0.0-alpha-1 is a preview (28 September 2026) ([releases](https://github.com/protegeproject/protege-distribution/releases)) |
| **WebProtégé** | Protégé in the browser, collaborative | still 4.0.2 (July 2020) ([releases](https://www.github.com/protegeproject/webprotege/releases)) |
| **TopBraid EDG / TopQuadrant** | enterprise data governance on RDF and SHACL | 9.3 added a visual ontology editor; 9.4 puts an AI copilot across the product, a production MCP server, and keeps up with SHACL 1.2 ([release notes](https://www.topquadrant.com/release-notes)) |
| **metaphactory** | knowledge-graph platform with a visual, collaborative ontology editor | 6.0 (July 2026): AI-assisted modeling inside the visual editor, real-time collaboration ([6.0](https://metaphactory.com/metaphactory-6-0-helps-organizations-connect-trusted-enterprise-knowledge-to-ai-applications)); 6.1 (September 2026): versioning of sources, schemas and mappings, a governance agent ([6.1](https://metaphactory.com/metaphactory-6-1)); 6.2 announced 15 December 2026 ([news](https://metaphactory.com/about/about-us/news-events)) |
| **Graphwise** (formerly PoolParty) | taxonomy-first (SKOS) platform; *Graph Modeling* is the renamed PoolParty | Graph Modeling 10.3 / 10.4 ([release notes](https://help.graphwise.ai/en/graph-modeling/graph-modeling-release-notes.html)); platform release 26/2 previews an *Ontology Manager* that is SHACL-first and imports OWL schemas such as FIBO and schema.org as shapes ([26/2 highlights](https://help.graphwise.ai/en/graphwise-platform-overview/gwp-26-2-release-highlights.html); details not confirmed in full) |
| **Stardog Designer** | no-code visual modeling and data mapping | classes, relationships and attributes on a canvas, saved as OWL / RDFS; *if… then* inference rules; CSV and database mapping; AI modeling through Voicebox; no restrictions or SHACL described ([docs](https://docs.stardog.com/stardog-applications/designer/)) |
| **OWLGrEd, VOWL / WebVOWL, Chowlk** | UML-style or graph notations for OWL; mostly visualization or diagram-to-OWL | OWLGrEd gained individuals and value sets in a 2026 paper ([CEUR](https://ceur-ws.org/Vol-4348/paper82.pdf)) |

**Trends since the last note.** Every commercial tool now ships AI assistance (TopBraid's copilot, metaphactory's
metis, Graphwise's in-context enrichment, Stardog's Voicebox). Visual editing has become standard in the enterprise
tools (TopBraid 9.3, metaphactory, Stardog). And the enterprise side is moving towards SHACL as the modeling
language, with OWL imported into it (Graphwise's Ontology Manager, TopBraid's SHACL 1.2 work).

## 3. Feature-by-feature

✅ has it ◐ partly ✗ no ? not found in their documentation. Other tools: from documentation and release notes.

| Capability | This tool | Protégé | WebProtégé | TopBraid EDG | metaphactory | Stardog Designer | OWLGrEd / VOWL / Chowlk |
|---|---|---|---|---|---|---|---|
| Edit as a diagram | ✅ the main way | ◐ view plugins | ✗ | ✅ (9.3) | ✅ | ✅ | ✅ (Chowlk via draw.io; VOWL views only) |
| Classes, hierarchy, disjointness, keys | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ | ◐ |
| Restrictions and defined classes | ✅ | ✅ | ✅ | ✅ | ◐ | ? | ◐ |
| Nested class expressions | ✅ Manchester field, any depth | ✅ Manchester editor | ✅ | ◐ | ◐ | ? | ◐ |
| Property chains, equivalent / sub-properties | ✅ | ✅ | ✅ | ◐ | ◐ | ? | ◐ |
| Datatype facets, disjoint properties, `hasSelf`, GCIs | ◐ facets and disjoint properties; no `hasSelf` or GCIs | ✅ | ✅ | ◐ | ◐ | ? | ✗ |
| Individuals and all assertion kinds | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ mapped data | ◐ |
| Rules | ✗ | ✅ SWRL plugin | ✗ | ◐ SHACL rules | ◐ | ✅ if… then | ✗ |
| **OWL DL reasoner** | ✅ HermiT, via a local service | ✅ HermiT, ELK, Pellet… | ◐ | ◐ | ◐ | ◐ Stardog's own inference | ✗ |
| **Explanations of inferences** | ✅ with fix tips | ✅ | ✗ | ? | ? | ? | ✗ |
| **SHACL shapes** | ✅ generated from the model | ◐ plugin | ✗ | ✅ authored | ✅ | ? | ✗ |
| **Validate data with SHACL** | ✅ the model's individuals live; Turtle, RDF/XML, JSON-LD and CSV files | ◐ plugin | ✗ | ✅ | ✅ | ◐ data quality constraints | ✗ |
| Fix guidance for problems | ✅ tips and one-click fixes | ✗ | ✗ | ? | ◐ AI suggestions | ? | ✗ |
| SKOS taxonomies | ◐ SKOS annotations only | ◐ | ◐ | ✅ | ✅ | ✗ | ✗ |
| Several ontologies, `owl:imports` | ◐ outside terms and imports (imported ontologies not loaded) | ✅ | ✅ | ✅ | ✅ | ◐ imported ontologies | ◐ |
| Import formats | Turtle, N-Triples, RDF/XML | all OWL formats | most | most | most | OWL / RDF | some |
| Export formats | Turtle, RDF/XML, Manchester, JSON-LD, N-Triples, SHACL (+ JSON model) | all OWL formats | most | most | most | OWL files | some |
| Mapping data sources (CSV, databases) | ◐ CSV columns, for checking | ◐ plugins | ✗ | ✅ | ✅ | ✅ | ✗ |
| Querying (SPARQL, DL query) | ✗ | ✅ | ◐ | ✅ | ✅ | ✅ | ✗ |
| Multi-user, comments, permissions | ◐ comment threads; no live editing or permissions | ✗ | ✅ | ✅ | ✅ real time | ◐ via Stardog Cloud | ✗ |
| Versioning and diff | ✅ Git-friendly files, visual compare, 3-way merge and a Git merge driver, named versions | ◐ diff plugin | ✅ history | ✅ workflows | ✅ (6.1) | ◐ files in version control | ✗ |
| Large ontologies (10k+ classes) | ◐ class tree and focus view; the canvas itself is for hundreds | ✅ | ✅ | ✅ | ◐ | ◐ | ✗ |
| Documentation output (HTML) | ✅ one self-contained page with a diagram | ◐ via Widoco etc. | ✗ | ✅ | ✅ | ? | ◐ |
| AI-assisted modeling | ✗ | ✗ | ✗ | ✅ copilot (9.4) | ✅ metis (6.0+) | ✅ Voicebox | ✗ |
| Plain-language explanations while editing | ✅ | ✗ | ✗ | ◐ | ◐ | ◐ AI hints | ✗ |
| Install and price | browser; Java only for the reasoner; free | free desktop | free, self-hosted | commercial | commercial | commercial | free |

## 4. Where it stands

**Strengths.**
- **The broadest OWL of any visual tool.** For the OWL people actually draw (classes, properties, cardinalities,
  restrictions, defined classes, individuals) it covers what Protégé covers, but on a diagram. It goes beyond the
  other visual tools: Stardog Designer and the diagram notations stop well short of restrictions, defined classes,
  chains or negative facts.
- **Reasoning that explains itself.** It has a real OWL 2 DL reasoner with justifications, as Protégé does. The
  inferences are drawn on the canvas, the justifications have clickable names, and tips say which statement to
  change. The documentation of the other tools describes nothing like these tips.
- **OWL and SHACL from one model.** The rules are drawn once; OWL says what follows, SHACL checks the data. The
  enterprise tools are moving to SHACL-first modeling, and Protégé needs a plugin for SHACL.
- **Live help with fixes.** The individuals are checked as you type, and each problem says what to do, often as a
  single click.
- **Light to run.** Nothing to install for modeling, and it's free. Export and import give back the same OWL, and
  tests keep it that way.

**Gaps that matter most**, in order of impact:

1. **One ontology, one user.** Outside vocabularies' terms can be used and imported, but imported ontologies aren't
   loaded or shown, so their own axioms don't take part in checks and reasoning. Collaboration through files is done
   since: Git-friendly saves, a visual compare, three-way merging (also as a Git merge driver), comment threads and
   named versions. Live multi-user editing and permissions are still missing; metaphactory has real-time
   collaboration, and WebProtégé has had it for years.
2. **No AI assistance.** In December 2026 it is in every commercial tool compared here: drafting classes from text,
   suggesting labels and definitions, explaining changes.
3. **Data files are checked, not loaded.** Since this note was written, *Check data…* validates Turtle, RDF/XML,
   JSON-LD and CSV files (with a column mapping) against the model. Databases, and bringing checked data onto the
   canvas, are still missing; TopBraid, metaphactory and Stardog map and manage the data itself.
4. **Export formats: done since.** It now writes RDF/XML, Manchester, JSON-LD and N-Triples as well as Turtle, each
   checked against the Turtle with the OWL API. OWL/XML and functional syntax are still missing.
5. **The reasoner needs Java.** It runs in a separate local service. The SHACL check moved into the browser; the
   reasoner can't, so far. Classes the reasoner infers also don't feed the data check yet.
6. **Scale: partly done since.** A class tree with filtering and a focus view (a class and its neighbours) make
   models of a few thousand classes workable. The full canvas still slows down past about a thousand classes.
7. **Expressivity at the edges: mostly done since.** Datatype facets, disjoint properties and nested class expressions
   (a Manchester-syntax field) are in. Still missing: `hasSelf`, general class axioms, rules.
8. **No querying.** It has no SPARQL or DL query. (HTML documentation output is done since.)

## 5. Suggested next steps

| # | Step | Why | Size |
|---|---|---|---|
| 1 | ~~**Check data files**~~: done (Turtle, RDF/XML, JSON-LD, CSV with a column mapping; tips; downloadable report) | brings SHACL to real data, the way the enterprise tools use it | medium |
| 2 | ~~**More export formats**~~: done (RDF/XML, Manchester, JSON-LD, N-Triples; OWL/XML and functional syntax not yet) | interchange with Protégé and others | small–medium |
| 3 | ~~**Reasoner follow-ups**~~: done (*Accept* inferences, reasoning after edits, inferred classes and facts in the data check) | finishes the reasoner work | small–medium |
| 4 | ~~**`owl:imports` and external terms**~~: done (outside vocabularies: a catalog, files or by hand; `prefix:Name` terms greyed; imports kept on export and import; the reasoner doesn't fetch imports) | reuse of standard vocabularies | medium–large |
| 5 | **AI assistance**: draft classes and properties from text, suggest definitions and labels, explain a model in prose (planned: [ai-assist-plan.md](ai-assist-plan.md)) | now standard in the commercial tools | medium |
| 6 | ~~**Collaboration**~~: done through files (Git-friendly format, Compare…, Merge… and a Git merge driver, comments, History…); live multi-user editing later | teams; matches metaphactory 6.1's versioning | medium → large |
| 7 | ~~**HTML documentation**~~: done (Export… → HTML documentation, and `.html` from the command line: every element, an overview diagram, no scripts) | sharing with people who don't use the tool | medium |
| 8 | ~~**Large-model views**~~: done (a class tree with filter and keys beside the canvas; focus on a class and its neighbours at depth 1–3) | ontologies beyond a few hundred classes | medium |
| 9 | ~~**Expressivity**~~: done (limits on values, disjoint properties, a Manchester class-expression field; not `hasSelf` or GCIs) | the remaining OWL 2 DL constructs | medium |

## Sources

- [Protégé desktop releases](https://github.com/protegeproject/protege-distribution/releases)
- [WebProtégé releases](https://www.github.com/protegeproject/webprotege/releases)
- [TopQuadrant release notes](https://www.topquadrant.com/release-notes)
- [metaphactory 6.0](https://metaphactory.com/metaphactory-6-0-helps-organizations-connect-trusted-enterprise-knowledge-to-ai-applications), [metaphactory 6.1](https://metaphactory.com/metaphactory-6-1), [news and events](https://metaphactory.com/about/about-us/news-events)
- [Graphwise Graph Modeling release notes](https://help.graphwise.ai/en/graph-modeling/graph-modeling-release-notes.html), [Graphwise Platform 26/2 highlights](https://help.graphwise.ai/en/graphwise-platform-overview/gwp-26-2-release-highlights.html)
- [Stardog Designer documentation](https://docs.stardog.com/stardog-applications/designer/)
- [OWLGrEd extensions, CEUR Vol-4348](https://ceur-ws.org/Vol-4348/paper82.pdf)
- [Visualizing ontologies with VOWL](https://journals.sagepub.com/doi/full/10.3233/SW-150200)
