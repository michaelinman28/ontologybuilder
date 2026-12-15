# Ontology Modeler compared with industry tools

*Written December 2026. This replaces the earlier research note (annotations, business layer, suggested order),
which described a version that still had business modeling and OpenAPI and had no restrictions or individuals.*

## 1. What the tool is now

A browser-based, visual-first OWL 2 editor: the diagram *is* the ontology. Everything below is drawn or edited on the
canvas or in the side panel, exported as OWL 2 Turtle, imported back from Turtle, N-Triples or RDF/XML, and covered
by automated round-trip tests (`npm test`: 20 tests).

| Area | What it covers |
|---|---|
| Classes | hierarchy, disjoint classes, disjoint / complete subclasses (`owl:disjointUnionOf`), keys (`owl:hasKey`), closed classes (`owl:oneOf`) |
| Restrictions | some / only / value / min / max / exactly, qualified; necessary conditions and **defined classes** (≡) |
| Class expressions | as restriction fillers: *not C*, *C or D*, *C and D*, one nested restriction (*departmentOf some Hospital*) |
| Object properties | cardinality, inverse, all 7 characteristics, sub-properties, equivalent properties, **property chains**, declared domain / range |
| Data properties | XSD types, enumerations (`rdfs:Datatype` + `owl:oneOf`), required / many, sub- and equivalent properties |
| Individuals | types (named or a restriction), data values with language tags, facts, negative facts, sameAs, differentFrom, AllDifferent |
| Annotations | labels per language, SKOS definitions / synonyms / examples, provenance, custom annotation properties, annotations on axioms |
| Checks | about 80 checks while you edit: OWL 2 DL limits (non-simple properties, chain regularity), unsatisfiable classes from disjointness, inconsistency from disjoint types, sameAs + differentFrom, a fact also stated as false, functional properties, value types, closed classes |
| Views | box and circle layouts, data properties as a graph, auto-organize (ELK), language switch, search (Ctrl+K), minimap, undo / redo |
| Files | JSON save / open, browser autosave, Turtle export, OWL import, command-line export (`npm run export:owl`) |

## 2. The tools it is compared with

| Tool | Kind | Current state (as far as could be checked) |
|---|---|---|
| **Protégé** (desktop) | the reference OWL editor; tree and form based, plugins, reasoners | 5.6.4: updated OWL API, a setting for explanation services, ELK 0.6.0 bundled ([releases](https://github.com/protegeproject/protege-distribution/releases)) |
| **WebProtégé** | Protégé in the browser, collaborative | 4.0.x; no 2026 release found ([releases](https://www.github.com/protegeproject/webprotege/releases)) |
| **TopBraid EDG** | enterprise data governance on RDF / SHACL | 8.5 added OWL import and OWL class definitions ([8.5](https://www.topquadrant.com/?p=21009)); 9.2 moved to RDF 1.2 / SHACL 1.2 ([9.2](https://www.topquadrant.com/?p=23925)); 9.3 adds a visual ontology editor for non-experts ([9.3](https://www.topquadrant.com/?p=24889)) |
| **metaphactory** | knowledge-graph platform with a visual ontology editor (OWL + SHACL) | visual modeling since 4.0 ([4.0](https://metaphacts.com/metaphactory-4-0)); 6.0 adds shared modeling sessions and AI-assisted modeling ([6.0](https://metaphacts.com/metaphactory-6-0)) |
| **PoolParty / Graphwise** | taxonomy-first (SKOS) with ontology modeling | OWL, SHACL, SKOS, DCAT support per reviews ([overview](https://www.puppygraph.com/blog/best-ontology-software)) |
| **Stardog** | knowledge-graph platform; Designer for visual models | reviews describe a data / AI platform focus; the state of Designer could not be confirmed |
| **OWLGrEd, VOWL / WebVOWL, Chowlk** | UML-style or graph notations for OWL; mostly visualization or diagram-to-OWL | OWLGrEd is web-based; a 2026 paper adds individuals and value sets ([CEUR](https://ceur-ws.org/Vol-4348/paper82.pdf)) |

## 3. Feature-by-feature

✅ has it ◐ partly ✗ no — for the other tools this is from their documentation and reviews, not hands-on testing.

| Capability | This tool | Protégé | WebProtégé | TopBraid EDG | metaphactory | OWLGrEd / VOWL / Chowlk |
|---|---|---|---|---|---|---|
| Edit as a diagram | ✅ the main way | ◐ view plugins (OntoGraf) | ✗ | ✅ (9.3) | ✅ | ✅ (Chowlk via draw.io; VOWL views only) |
| Classes, hierarchy, disjointness, keys | ✅ | ✅ | ✅ | ✅ | ✅ | ◐ |
| Restrictions and defined classes | ✅ | ✅ | ✅ | ✅ (8.5+) | ◐ OWL + SHACL mix | ◐ |
| Arbitrary nested class expressions | ◐ one level | ✅ Manchester editor | ✅ | ◐ | ◐ | ◐ |
| Property chains, equivalent / sub-properties | ✅ | ✅ | ✅ | ◐ | ◐ | ◐ |
| Datatype facets (`xsd:int[>= 18]`), data ranges | ✗ | ✅ | ✅ | ✅ via SHACL | ✅ via SHACL | ✗ |
| Disjoint properties, `hasSelf`, GCIs | ✗ | ✅ | ✅ | ◐ | ✗ | ✗ |
| Individuals and all assertion kinds | ✅ | ✅ | ✅ | ✅ (instance data) | ✅ | ◐ |
| SWRL rules | ✗ | ✅ (plugin) | ✗ | ◐ SHACL rules | ◐ | ✗ |
| **Reasoner** (classification, consistency, explanations) | ◐ built-in checks only | ✅ HermiT, ELK, Pellet… | ◐ | ◐ | ◐ | ✗ |
| **SHACL** shapes | ✗ | ◐ plugin | ✗ | ✅ core | ✅ | ✗ |
| SKOS taxonomies | ◐ SKOS annotations only | ◐ | ◐ | ✅ | ✅ | ✗ |
| Several ontologies, `owl:imports` | ✗ | ✅ | ✅ | ✅ | ✅ | ◐ |
| Import formats | Turtle, N-Triples, RDF/XML | all OWL formats | most | most | most | some |
| Export formats | Turtle (+ JSON model) | all OWL formats | most | most | most | some |
| Querying (SPARQL, DL query) | ✗ | ✅ | ◐ | ✅ | ✅ | ✗ |
| Multi-user, comments, history, permissions | ✗ single user | ✗ | ✅ | ✅ | ✅ | ✗ |
| Versioning and diff | ◐ undo, JSON files | ◐ diff plugin | ✅ history | ✅ workflows | ✅ | ✗ |
| Large ontologies (10k+ classes) | ✗ canvas is for hundreds | ✅ | ✅ | ✅ | ◐ | ✗ |
| Documentation output (HTML) | ✗ | ◐ via Widoco etc. | ✗ | ✅ | ✅ | ◐ |
| AI-assisted modeling | ✗ | ✗ | ✗ | ◐ | ✅ (6.0) | ✗ |
| Plain-language explanations while editing | ✅ (characteristics, quantifiers, checks) | ✗ | ✗ | ◐ | ◐ | ✗ |
| Install and price | none, free, runs in a browser | free desktop | free / hosted | commercial | commercial | free |

## 4. Where it stands

**Strengths.** For the OWL that people actually draw — classes, properties, cardinalities, restrictions, defined
classes, individuals — it covers what Protégé covers, but on a diagram, with every OWL construct explained in plain
words and checked as you type. Of the visual tools, it is the one closest to complete OWL 2 DL: the diagram tools
(OWLGrEd, Chowlk, VOWL) stop well short of defined classes, chains, negative facts or a check for DL limits. Export
and import give back the same OWL, and tests keep it that way. There is nothing to install.

**Gaps that matter most**, in order of impact:

1. **No real reasoner.** The checks catch common mistakes and some inconsistencies, but nothing classifies (it can't
   show that MariaOkafor *is* a HighRiskPatient) or explains why. Protégé's main value is here.
2. **No SHACL.** The enterprise tools (EDG, metaphactory, PoolParty) validate data with SHACL. Much of what this tool
   already holds (cardinalities, types, enumerations, keys) maps directly onto shapes.
3. **One ontology, one user.** No `owl:imports` (so no reuse of FHIR, schema.org, BFO …), no shared editing,
   comments, review workflow or history beyond undo.
4. **Turtle-only export.** RDF/XML (Protégé's default), OWL/XML, JSON-LD and Manchester are expected.
5. **Expressivity at the edges:** nested class expressions beyond one level, datatype facets, disjoint properties,
   `hasSelf`, general class axioms, SWRL, inverse properties inside chains.
6. **Scale:** a canvas works for tens to a few hundred classes; large ontologies need a tree view, filtering and
   focus views.
7. **No documentation output and no AI assistance.** metaphactory 6.0 now offers AI-assisted modeling; generated
   HTML documentation is common in the enterprise tools.

## 5. Suggested next steps

| # | Step | Why | Size |
|---|---|---|---|
| 1 | **Reasoning**: run a reasoner (a small server with HermiT / ELK through the OWL API, or owlready2) and show inferred classes, inferred types of individuals, unsatisfiable classes and explanations on the canvas | closes the largest gap with Protégé | large |
| 2 | **SHACL export** generated from the model (node shapes per class, property shapes from cardinality, type, enumeration, key) | the enterprise tools' validation language; mostly a mapping of what exists | medium |
| 3 | **More export formats**: RDF/XML, JSON-LD, Manchester syntax | interchange with Protégé and others | small–medium |
| 4 | **`owl:imports` and external terms**: reference classes and properties from another ontology, shown greyed | reuse of standard vocabularies | medium–large |
| 5 | **HTML documentation** of the ontology (classes, properties, diagrams, annotations) | sharing with people who don't use the tool | medium |
| 6 | **Expressivity**: datatype facets, disjoint properties, deeper class expressions (a Manchester-syntax field) | the remaining OWL 2 DL constructs | medium |
| 7 | **Collaboration**: Git-friendly file format and a visual diff first; live multi-user later | teams | medium → large |
| 8 | **Large-model views**: a class tree beside the canvas, focus on a class and its neighbours | ontologies beyond a few hundred classes | medium |
| 9 | **AI assistance**: draft classes and properties from text, suggest definitions and labels | matches metaphactory 6.0 | medium |

## Sources

- [Protégé desktop releases](https://github.com/protegeproject/protege-distribution/releases)
- [WebProtégé releases](https://www.github.com/protegeproject/webprotege/releases)
- [TopBraid EDG 8.5](https://www.topquadrant.com/?p=21009), [9.2 release notes](https://www.topquadrant.com/?p=23925), [9.3 release notes](https://www.topquadrant.com/?p=24889)
- [metaphactory 4.0 visual ontology modeling](https://metaphacts.com/metaphactory-4-0), [metaphactory 6.0](https://metaphacts.com/metaphactory-6-0)
- [5 Best Ontology Software & Tools in 2026 (PuppyGraph)](https://www.puppygraph.com/blog/best-ontology-software)
- [OWLGrEd extensions, CEUR Vol-4348](https://ceur-ws.org/Vol-4348/paper82.pdf)
- [Visualizing ontologies with VOWL](https://journals.sagepub.com/doi/full/10.3233/SW-150200)
