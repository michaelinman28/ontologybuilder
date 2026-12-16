# Ontology Modeler

A visual canvas for building an ontology and exporting it as **OWL 2** (Turtle, RDF/XML, Manchester, JSON-LD or N-Triples).

**Try it in your browser: <https://michaelinman28.github.io/ontologybuilder/>.** The hosted copy does everything
except reasoning (HermiT is a Java service, which GitHub Pages can't run); models are kept in your own browser. It's
published from `main` by `.github/workflows/pages.yml`. To reason, run it on your computer:

```
npm install
npm run dev      # http://localhost:5180
```

## What you model

| On the canvas | Meaning | OWL |
|---|---|---|
| **Class** | a kind of thing | `owl:Class` |
| Data property | attribute (type, required, many) | `owl:DatatypeProperty` + cardinality restriction |
| ⚷ Key property | identifies an instance | `owl:hasKey` |
| **Enumeration** | allowed values | `rdfs:Datatype` + `owl:oneOf` |
| Object property | relationship between classes (cardinality, inverse) | `owl:ObjectProperty` |
| Disjoint / complete subclasses, disjoint classes | {disjoint}, {complete}, "never both" | `owl:disjointUnionOf`, `owl:AllDisjointClasses`, `owl:unionOf`, `owl:disjointWith` |
| Property characteristics | functional, transitive, symmetric… | `owl:FunctionalProperty`, `owl:TransitiveProperty`, … |
| Subclass (is-a) | inheritance | `rdfs:subClassOf` |
| Class restriction | "every Ward is *partOf some* Building", "*only*", "*value*", "*min / max / exactly* n" | `rdfs:subClassOf` an `owl:Restriction` (`someValuesFrom`, `allValuesFrom`, `hasValue`, qualified cardinalities) |
| ≡ Defined class | "a HighRiskPatient is any Patient that *hasCondition some* SevereCondition" | `owl:equivalentClass` an `owl:intersectionOf` its superclasses and restrictions |
| Sub-property | "hasPrimaryPhysician ⊑ hasCareProvider", "givenName ⊑ name" | `rdfs:subPropertyOf` |
| Equivalent property | two names with exactly the same meaning | `owl:equivalentProperty` |
| ∘ Property chain | "hasEncounter then providedBy ⇒ receivedCareFrom" | `owl:propertyChainAxiom` |
| Declared domain / range | a broader class than the links' own (*hasCareProvider*'s domain is *Person*) | `rdfs:domain`, `rdfs:range` |
| Class expression filler | "only *not* Ward", "some (Ward *or* Room)", "some (departmentOf some Hospital)" | `owl:complementOf`, `owl:unionOf`, `owl:intersectionOf`, nested `owl:Restriction` |
| **Individual** | a particular thing: *MariaOkafor*, *StMarysHospital* | `owl:NamedIndividual` |
| Instance of (dashed link) | the individual's class | `rdf:type` |
| Fact (link between individuals) / data value | *Admission2024 providedBy StMarysHospital*, *birthDate 1984-03-02* | property assertions |
| Same as / different from / all different | two names for one thing; two that are not; every individual is distinct | `owl:sameAs`, `owl:differentFrom`, `owl:AllDifferent` |
| Membership by expression | "MariaOkafor is a member of *hasAllergy some AllergyIntolerance*" | `rdf:type` an `owl:Restriction` |
| ¬ Negative fact | "MariaOkafor's familyName is *not* Okafor-Smith" | `owl:NegativePropertyAssertion` |
| Closed class | its members are exactly its individuals | `owl:equivalentClass` `owl:oneOf` |
| Definition | what an element means | `skos:definition` |
| Annotations | labels per language, synonyms, examples, notes, provenance, custom fields | annotation assertions; on links, `owl:Axiom` annotations |
| Model | name, base IRI, prefix, version | `owl:Ontology`, `owl:versionInfo` |

## Using it
- **Samples**: *Sample ▾* in the toolbar loads an example (one Ctrl+Z goes back to your model):
  - *Order domain*: 5 classes and 2 enumerations, a quick tour.
  - *Clinical care*: 32 classes, 8 enumerations, 58 data properties, 31 object properties and 8 individuals. Person, organization,
    location, encounter and observation hierarchies (up to Person → Practitioner → Physician → Surgeon); disjoint and
    complete subclasses (`owl:disjointUnionOf`); disjoint classes; keys; every property characteristic (transitive
    `partOf` on locations, symmetric and irreflexive `interactsWith` on medications, asymmetric `supervises`,
    functional and inverse functional links); inverses; labels in English, French, German and Spanish; a custom
    *Code system* annotation; a deprecated property; annotations on subclass links; class restrictions (*Ward partOf
    some Building*, *EmergencyEncounter providedBy only Hospital*); three defined classes (*SevereCondition*,
    *HighRiskPatient*, *PolypharmacyPatient*); and sub-properties (*hasPrimaryPhysician ⊑ hasCareProvider*,
    *givenName* and *familyName ⊑ name*); and one patient's story as individuals (a hospital, a department, a
    physician, the patient, her condition, an admission and two interacting medications). A reasoner would classify
    *MariaOkafor* as a *HighRiskPatient*. Also one of each of the smaller features: a property chain
    (*receivedCareFrom*), a declared domain (*hasCareProvider*: *Person*), class-expression fillers (*Clinic operates
    only not Ward*, *Surgeon worksIn some (departmentOf some Hospital)*), a membership given as a restriction and a
    negative fact (both on *MariaOkafor*). It is auto-organized when it loads. Source: `src/lib/sampleClinical.ts`.
- **Add things**: right-click the canvas, click/drag from the left palette, or double-click empty canvas (class).
- **Subclass**: right-click a class → *New subclass*, or use *Superclasses* / *+ New subclass* in the right panel.
- **Properties**: select a class → *+ Add data property*; ▸ on a row opens key, definition and annotations.
  Pick an enumeration as the type to restrict values.
- **Class restrictions**: select a class → *Restrictions*. *Necessary conditions* hold for every member of the
  class (*+ Add condition*: pick a property — any link name, inverse name or data property — then *some*, *only*,
  *value*, *min*, *max* or *exactly*, and a class, type or enumeration). *Definition* rows (*+ Add to definition*,
  or ⇅ to move a row) make it a **defined class**: anything that is one of its superclasses and meets all of them
  is a member, so a reasoner can classify into it. The panel shows the result in Manchester syntax, as Protégé does;
  on the canvas, boxes list the restrictions and ≡ marks a defined class. Counting the values of a transitive
  property (or one above it) is flagged, as OWL 2 DL forbids it, and left out of the export.
- **Sub-properties**: in a link's panel or a data property's ▸ row, *Sub-property of* picks a more general property
  of the same kind (loops can't be picked). The link label shows *⊑ parent*. Renaming a property keeps its
  sub-properties and restrictions pointing at it. Characteristics that OWL 2 DL forbids on a property above a
  transitive one are flagged. Below it: *Equivalent to* (another property with the same meaning), *Domain* and
  *Range* (by default the classes its links join; pick a broader class to state that instead — the export keeps the
  links as "min 0" restrictions so they come back on import) and *Implied by a chain* (*+ Add chain*, a property
  per step). A property implied by a chain is composite, so OWL 2 DL forbids counting it, as for transitive ones.
  These settings belong to the property, so they apply to every link that carries it.
- **Class expressions**: in a restriction on an object property, the first picker of the filler chooses *a class*,
  *not …*, *… or …*, *… and …* or *a restriction* (nested: *departmentOf some Hospital*).
- **Individuals**: add one from the left panel, the canvas menu, or a class's dot / right-click menu (*New
  individual*, already an instance of that class). Drag from an individual's dot onto a class to make it an
  instance (dashed *instance of* link), or onto another individual to state a fact (the first object property
  that fits their classes is picked; change it in the link's panel). Its panel sets classes, data values (typed by
  the property: a date picker, an enumeration's values, …), related individuals and *Same as*. A class's panel
  lists its individuals and can make it a closed class (*Its members are exactly these individuals*). The model
  panel has *Every individual is a different thing* (`owl:AllDifferent`). Restrictions can use *value* with an
  individual (*Ward operatedBy value StMarysHospital*). An individual's panel also has *+ Member of a class
  expression…* (when only a restriction is known: *hasAllergy some AllergyIntolerance*), *Different from* for
  particular pairs, and *Not true* for negative facts. On the card, ≠, ¬n and ∃ mark these.
  Checks catch what a reasoner would: an individual in two disjoint classes, a value that isn't valid for its type
  or enumeration, too many values for a single-valued property, two different values for a functional property when
  every individual is different, members a closed class doesn't list, *same as* together with *different from*, and a
  fact or value that is also stated as false. Facts that don't match the links between their
  classes are warned about (a reasoner would infer extra classes from them).
- **Object properties**: *+ Add object property to…* in the class panel, or drag from a class's dot onto another class.
- **Property characteristics**: select an object property link → *Characteristics*. Each box explains itself in the
  link's own words; contradictions and OWL 2 DL violations are flagged. A class can link to itself (drag from one
  of its dots to another of its dots, or pick *(itself)* in *Add object property to…*), e.g. *Product compatibleWith Product*.
- **Eight dots** on every class: one on each side plus four diagonals (corners on a box,
  45° points on a circle). The diagonal dots appear when you hover over or select the shape, or while drawing a link.
- **Click a dot** on a class (instead of dragging from it) for a quick-add menu on that side: *New class …, linked
  by an object property* (placed on that side, with the link created for you), *New subclass*, *New superclass*,
  *Object property to itself*, *Add data property*, *Add data property with a value list*, or an object property to
  any existing class. The new class's name is selected so you can type its name straight away.
- **✦ Auto-organize** (left panel, the collapsed strip, or right-click the canvas) rearranges the whole model to
  remove overlaps and reduce crossing links: superclasses above subclasses, linked classes close together, property
  rectangles under their class in the graph view, links re-attached to facing sides. One Ctrl+Z puts everything back.
  It uses [elkjs](https://github.com/kieler/elkjs) (EPL-2.0), loaded only when you first organize.
- **Shape links by hand**: drag a link's label anywhere (a faint dotted line leads back to its link), drag a curved
  line to stretch it, or drag a right-angled line to move its middle segment. Straight lines stay straight. Right-click
  the link (or use its details panel) for **Reset line shape and label**; Auto-organize resets them too.
- **Line style**: links are drawn *Curved* by default; switch every link to *Right-angled* or *Straight* under
  *Link lines* in the left panel, or set one link's *Line* in its panel (*Default* follows the left panel).
- **Move a link's ends**: click a link to select it, then drag the round grip at either end onto another dot — on
  the same class to change sides, or on another class to re-point it. Right-click a link → *Attach to nearest sides*
  picks the sides that face each other; right-click the canvas → *Attach all links to nearest sides* does every link.
- **Object property names** default to *source class + verb + target class*: Balance → Source is `balanceHasSource`,
  a link from a class to itself `productRelatedToProduct`. While a link keeps its default name, renaming either class
  renames it too; once you change the name yourself it is left alone.
- **Panels**: *⧉ Pop out* on the details panel turns it into a floating window — drag it by its title bar, resize
  it from any edge or corner (or the grip at bottom right); *⇥ Dock* puts it back on the right. « hides the left panel (a thin strip keeps
  *C*, *E* and ✦ to click or drag); » brings it back. These settings are remembered.
- **Undo / redo**: ↶ ↷ in the toolbar, or Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) when not typing in a field. Quick
  successive edits (typing a name, dragging) are one step. Clear, Sample, Open and Import can be undone too.
- **Import OWL…**: open an existing ontology — Turtle, N-Triples or RDF/XML (Protégé's default). Classes, hierarchy,
  data/object properties with cardinalities, keys, enumerations, characteristics, disjointness, class restrictions, definitions (`owl:equivalentClass` of an intersection), class-expression fillers, sub-properties, equivalent properties, property chains, declared domains and ranges, individuals (types, restriction types, values, facts, negative facts, sameAs, differentFrom, AllDifferent, closed classes) and annotations come across; the dialog lists anything
  simplified or left out before you replace the model. Exporting OWL from this app and importing it again gives the
  same OWL back. Keep the JSON file for the canvas layout.
- **Data properties** can be shown three ways (left panel, *Show data properties*):
  - *As a graph* (default): classes are circles and every data property is its own green
    rectangle (name, type; `*` required, `[]` many, ⚷ key) joined to its class by a line. A property typed by an
    enumeration has a dashed link to it. Drag rectangles to tidy up (their places are remembered); click one to edit
    its class. The rectangles are a view only — edit properties in the class panel.
  - *In their own box*: a green box attached below each class.
  - *Inside the class box*: the classic UML list.
- **Disjoint classes**: in a class panel, tick *Disjoint* / *Complete* under Subclasses, or add classes under
  *Disjoint with*. The checks flag classes that can never have members (e.g. a subclass of two disjoint classes).
- **Limits on values** (datatype facets): open a data property's ▸ details to set *at least* / *at most* / *more
  than* / *less than* (numbers and dates) or *min/max length* and a *pattern* (text). They're exported to OWL as a
  restricted datatype (`xsd:integer[>= 0, <= 150]`), to SHACL as `sh:minInclusive`, `sh:pattern` and so on, and the
  live data check enforces them. The checks flag a limit that doesn't fit the type.
- **Disjoint properties**: *Disjoint with* in a link's panel or a data property's details states that two properties
  never relate the same pair (`owl:propertyDisjointWith`).
- **Class expressions**: a class panel's *Class expressions* section takes Manchester syntax for what the simple
  restrictions can't say, nested as deep as needed: `places some (Order and (status value "paid"))`,
  `treatedBy only (Doctor or Nurse)`, `not Child`, `{Alice, Bob}`, `inverse hasPart some Car`,
  `age some xsd:integer[>= 18]`. Each is *Is a kind of* (subclass) or *Is the same as* (a definition), checked as you
  type (the error shows where), exported as OWL and used by the reasoner. Importing an OWL file keeps expressions the
  simple rows can't show as class expressions instead of dropping them.
- **Annotations**: every panel has an *Annotations* section (property, value, language). Click empty canvas →
  *Annotation settings* to add custom annotation properties (e.g. data steward) and choose which fields appear
  by default on each element type (the template). *Names* in the toolbar shows labels in another language;
  the search box (Ctrl+K) searches names, definitions and annotation values (`/regex/` supported).
  Every model starts with the custom properties *Data steward*, *PII classification*, *Abbreviation* and
  *Legacy alias*; aliases use the standard *Synonym / alias* (`skos:altLabel`).
- **Dropdowns** are searchable: type to filter, ↑ ↓ to move, Enter to pick, Esc to close.
- **Export…** shows the ontology as OWL 2, with copy/download, in the syntax you pick: **Turtle**; **RDF/XML** (`.owl`,
  Protégé's default); **Manchester** (`.omn`, how Protégé shows axioms: *Patient SubClassOf: hasRecord some Record*);
  **JSON-LD**; or **N-Triples** (one statement per line, for triple stores and diffs). All are written from the Turtle
  and state the same axioms: the reasoner's tests read each one back with the OWL API and compare. Manchester syntax
  writes a disjoint union as *equivalent to the union* plus *the parts are disjoint*, because the OWL API (and so
  Protégé) can't read its `DisjointUnionOf:` section. Text with line breaks is written long-quoted in Turtle, which
  the OWL API's own Turtle parser needs to keep the breaks.
- **Export… → HTML documentation** writes one self-contained web page about the model, for people who don't use the
  tool: a header (IRI, version, imports, annotations), contents, an overview diagram drawn from the canvas, and a section
  for every class, object and data property, enumeration, individual and custom annotation property, with definitions,
  superclasses and subclasses, links in and out, characteristics in plain words and in-page links between them. It has
  no scripts and loads nothing from the web, so it can be emailed, put on an intranet or printed.
- **Class tree** (the left panel's second tab) lists the subclass hierarchy, with enumerations and individuals in their
  own groups. A class with two superclasses appears under both. Filter by name (the classes above a match stay), open
  and close branches, and use the keys (↑ ↓, → ←, Enter, F). Clicking a row selects it and centres the canvas on it;
  outside terms are greyed, deprecated ones struck through, and classes the reasoner found unsatisfiable marked ⊥. Only
  the rows in view are drawn, so it stays quick with thousands of classes.
- **Focus** on a class (◎ in the tree, *Focus* in the class panel, or *Focus on this class* in its context menu) shows
  only it and its neighbours 1, 2 or 3 steps out: superclasses and subclasses, links both ways, its individuals and the
  enumerations it uses. The rest is hidden, not removed: nothing is saved or undone. Esc or *Show all* brings it back.
- **Vocabularies…** reuses classes and properties from outside vocabularies instead of making your own. Add FOAF,
  schema.org, PROV-O, SKOS, OWL-Time or the W3C Organization ontology from the built-in list, read any other
  vocabulary from a file (Turtle, RDF/XML, JSON-LD), or type a prefix and namespace. A name written `prefix:Name` —
  `foaf:Person`, `schema:birthDate`, `foaf:knows` — is then that vocabulary's term: use it as a class, a superclass, a
  link's name or a data property's name (name fields suggest the terms; the dialog's term list can put a class on the
  canvas or add a data property to the selected class). Outside terms are drawn greyed with a dashed border. The
  export keeps their IRIs, writes the prefixes and `owl:imports`, and states only what the model says about them
  (subclasses, restrictions, links, keys), never a label, definition, domain or characteristic of someone else's term;
  the checks warn about an undeclared prefix or a characteristic set on an outside property. Importing an ontology
  keeps the terms it uses from other namespaces the same way, and its `owl:imports`. The reasoner doesn't load
  imported ontologies (it makes no web requests): outside terms mean what this model says about them, and the results
  say so.
- **Comments** (review threads): select anything — a class, enumeration, individual or link, or nothing for the model
  itself — and write a comment at the bottom of its details panel; a data property's ▸ details have their own. You're
  asked for a name once (kept in this browser only). Threads take replies and can be resolved and reopened; the canvas
  shows 💬 on elements with open threads, and *💬 Comments* in the toolbar lists them all (click one to go to it).
  Comments are saved in the model file, beside the ontology, so everyone who opens it sees them; they're undone like
  any edit and never exported to OWL or SHACL. A thread about a deleted element is kept and marked until you delete it.
- **History…** keeps named versions of the model in this browser: *Save version* with a name and a note, then
  *Restore* one (one undo step), *Compare with now* (what changed since, marked on the canvas), *Download* it as a
  model file, or delete it. A snapshot is also taken automatically before the canvas is replaced (opening a file or a
  sample, importing, clearing, restoring); the last 10 are kept, and *Keep* turns one into a named version. Versions
  are your own save points: share the model file (in Git or a shared folder) for a shared history.
- **Save JSON / Open JSON** round-trips the model; work also autosaves to the browser. Models saved by earlier
  versions are cleaned when opened: business elements and relations, API settings, abstract flags and value rules
  (defaults, read-only, min/max, length, patterns) are dropped.

## Reasoning (HermiT)

The checks in the side panel run as you type and catch common mistakes. For what *follows* from the model, run a
real OWL 2 DL reasoner: [HermiT](http://www.hermit-reasoner.com/), in a small local service.

1. Start it in a second terminal, in this folder (needs Java 17 or later; the first start builds it with the bundled
   Maven wrapper, which downloads Maven and the libraries once):

   ```
   npm run reasoner
   ```

   It listens on 127.0.0.1:8095 only (`REASONER_PORT` changes that); the dev server forwards `/reasoner` to it.
2. Press **⚙ Reason** in the toolbar. The model panel lists what the reasoner found:
   - **individuals' classes**: *MariaOkafor is a HighRiskPatient* (she has a severe condition) — shown on the card as
     *Patient → HighRiskPatient*;
   - **subclasses** that follow from definitions and **classes that are the same**;
   - **facts** implied by chains, sub-properties, inverses and symmetry: *MariaOkafor receivedCareFrom
     StMarysHospital*;
   - **classes that can have no members** (outlined red) and whether the whole ontology is **inconsistent**.

   Inferred links are drawn grey and dashed on the canvas (*Show inferred links* turns them off). Class and individual
   panels have an *Inferred by the reasoner* section.
3. **Why?** next to any inference (and under an inconsistency) asks the reasoner for its justifications: the smallest
   sets of statements it follows from, in Manchester syntax. Names in them select the element; keywords explain
   themselves on hover. Under each reason, tips say what each kind of statement in it does (a domain, a
disjointness, a definition…) and how to loosen it.

4. **Accept** next to an individual's class, a subclass or a fact states it in the model: it becomes an ordinary
   instance-of, subclass or fact link (Ctrl+Z undoes it). *Accept all* does a whole group, or everything, in one step.
   Stating what already follows changes no conclusion, so the results stay up to date.

Inferences are otherwise never saved into the model, the undo history or the export. After an edit the results are
marked out of date until you run it again — or turn on **Reason after each edit**, which runs it a moment after the
model stops changing (it turns itself off, with a note, if the service isn't running). Values of datatypes outside
OWL 2's datatype map (such as `xsd:date`) are treated as opaque, with a note.

The service: `reasoner/` (Java 21, OWL API 5.5, HermiT 1.4.5, owlexplanation 5.0, TopBraid SHACL 1.4). `GET /health`,
`POST /reason` (Turtle in, JSON out), `POST /explain` (`{ turtle, question }`). Its tests run on the samples:
`npm run fixtures` exports them (in every syntax, plus `tests/fixtures/features.ttl`, which uses the OWL constructs
the samples don't), then `cd reasoner` and `./mvnw test` (`mvnw.cmd test` on Windows).

## Checking data (SHACL)

OWL describes what the classes *mean* and lets a reasoner draw conclusions; it doesn't complain that a Patient has no
medical record number (it assumes one exists, unrecorded). [SHACL](https://www.w3.org/TR/shacl/) checks data as it
is stated. The model's rules are exported as SHACL shapes: **Export… → SHACL shapes**.

- each class: its data properties' types, enumeration values and how many (required, single or many), its links'
  classes and counts, and (optionally) its restrictions and definitions — *every InpatientEncounter takesPlaceAt some
  Ward*;
- disjoint classes, closed classes (*the only members are …*), keys (unique values, as SPARQL constraints),
  functional and inverse functional properties, declared domains and ranges;
- optionally closed shapes: members may use only the properties their classes (and their subclasses) name.

Every rule carries a plain-language message. Validate data together with the OWL file: its subclass statements decide
which shapes apply to members of subclasses. Any SHACL validator works (TopBraid, pySHACL, Apache Jena, RDF4J).

**The individuals are checked live**, in the browser, with [shacl-engine](https://github.com/rdf-ext/shacl-engine)
(SHACL Core; keys are checked directly rather than with SPARQL). A moment after each edit, the model panel's *Data
check* lists the problems by individual; individuals with problems get a red ⚠ on the canvas and a list on their panel.
Each problem has **How to fix?**: what the rule means for that individual, the usual fix and, where the change is clear,
a one-click fix (add the missing value, make it optional, allow many, add the value to the enumeration, open the
class or link). SHACL takes the data as stated; with *Include what the reasoner inferred* (on by default) and
up-to-date reasoner results, the classes and facts it infers count too — an individual the reasoner makes a
HighRiskPatient must meet HighRiskPatient's rules, and an inferred fact can supply a required link. The reasoner service can also validate
(TopBraid SHACL, `POST /validate` with `{ data, shapes }`); its tests use it as an independent check of the exported
shapes.

### Checking a data file

**Check data…** checks data from elsewhere against the same rules, without adding it to the canvas:

- **Turtle, N-Triples, RDF/XML and JSON-LD** files that use the model's names (`<base IRI>#ClassName`,
  `#propertyName`). For JSON, the dialog's *JSON-LD context* template maps the model's names, so a record reads
  `{ "id": "care:AnaSilva", "type": "Patient", "birthDate": "1990-04-02", "hasPrimaryPhysician": "DrAmaraOkoye" }`.
  Contexts are never fetched from the web: put the context in the file.
- **CSV** (comma, semicolon or tab separated): choose the class each row belongs to (guessed from the file name or the
  columns) and what each column holds — the columns are matched to the class's properties, including inherited ones,
  by name. An *id* column names the rows (else a key column, else the row number); a link column names other
  individuals, and a cell may hold several values separated by `|`.

The file is checked together with the canvas's individuals, so it can refer to them, but only the file's individuals
are reported, by row for a CSV. *Report properties the model doesn't name* catches misspelled column or property names.
Each problem has **How to fix?**: what to change in the file, or — when the rule is wrong — a one-click change to the
model, after which the file is checked again. The problems can be downloaded as CSV. It all runs in the browser:
nothing leaves the computer.

## Exporting OWL in a build

Write the OWL file from a saved model, no browser needed; the extension picks the syntax (`.ttl`, `.owl`, `.omn`,
`.jsonld`, `.nt`), and `.html` writes the documentation page:

```
npm run export:owl -- path/to/model.json ontology.owl
```

## Working together: files, compare and merge

**The saved file is made for Git.** Save writes `<name>.ontology.json`: the same model always gives the same bytes,
keys come in a fixed order, small things (a position, a data property, a restriction) sit on one line each, positions
are whole pixels, and nothing from the screen (selection, sizes) is saved. Elements keep their order in the model, so
editing one field changes one line and adding a data property adds one line. Older saves (`version: 1`) open as before.
The Turtle export is deterministic too: the same model gives the same Turtle, before and after a save and open.

**Compare…** in the toolbar compares the canvas with another version: an older save, a colleague's copy or an OWL
file (read with the importer). Elements are matched by id, and by name when ids differ (an OWL file imported back has
new ids). A panel lists what was added, removed and changed, with the changed fields in plain words and filters for
each kind; the canvas marks added elements green and changed ones amber, and draws removed ones as red dashed ghosts
where they were. Elements that only moved are counted, not listed. Click a change to select it and centre on it. The
marks are only a view: they aren't saved or undone, and **Exit compare** (or Esc) clears them.

**Merging.** Under Compare…, *Merge in someone else's version* takes their file and, optionally, the version you both
started from. With it, what only one of you changed merges by itself, and only things you both changed differently, or
that one deleted while the other changed it, are asked about (mine or theirs). Without it, everything either of you
has is kept and every difference is asked about. Positions never conflict: yours win. Apply is one undo step.

**Git merge driver.** So that `git merge` merges models element by element instead of line by line:

```
# .gitattributes (in the repository that holds your models)
*.ontology.json merge=ontology
```

```
git config merge.ontology.name "Ontology Modeler model merge"
git config merge.ontology.driver "npm run --prefix /path/to/ontology-modeler --silent merge-model -- %O %A %B"
```

The driver writes the merged model in place. When something conflicts it keeps your values, lists the conflicts in the
file under `conflicts`, prints them, and exits 1 so Git marks the file as conflicted; open the file in the app (Open)
and it asks you to settle each one, then Save and `git add` it. To run it by hand:
`npm run --silent merge-model -- base.ontology.json mine.ontology.json theirs.ontology.json`.

## Tests

```
npm test
```

Vitest runs `tests/`: both samples are checked for problems, exported, imported back with no notes and re-exported to
the same OWL; each OWL feature is checked for export, import and the mistakes the checks should catch; the reasoner
client is tested against a recorded answer from the service (no Java needed); the export syntaxes are compared with
the Turtle as graphs, and Manchester syntax is checked to say everything.

```
npm run e2e            # browser tests, headless
npm run e2e:headed     # the same, watching the browser
```

Playwright drives the app in a browser (`e2e/`): the palette, canvas and context menus, the class, link and individual
panels, undo and redo, save, open and the saved model, Import… and Export… (every syntax, SHACL, the HTML
documentation's preview and download), the live data check and its fixes, Check data… with Turtle and CSV files,
Vocabularies…, limits on values, disjoint properties and class expressions, the reasoner (including when its
service is down) and the class tree and focus view. Each test starts
from an empty browser profile. It starts its own Vite on port 5181 (so a dev server on 5180 can stay open) and the
reasoner if it isn't already running on 8095. On Windows it uses the installed Microsoft Edge, elsewhere Chromium
(`npx playwright install chromium` once); set `E2E_BROWSER=chromium` (or `msedge`, `chrome`) to choose.
`@playwright/test` stays on 1.48: later versions need Node 20.6 or later to read the TypeScript config.

```
npm run regression                 # everything, stopping at the first failure
npm run regression -- --quick      # type-check, unit tests and build only
npm run regression -- --skip-java  # everything but the reasoner's Java tests
```

The regression runs, in order: the type-check (`tsc -b`, and the browser tests' types), the unit tests, the production
build, the reasoner's Java tests (`reasoner/mvnw test`; skipped when Java isn't installed) and the browser tests, then
prints a table of what passed and how long each step took. GitHub Actions runs it on every push and pull request
(`.github/workflows/regression.yml`).

## Structure
- `src/types.ts`: model types
- `src/store.ts`: Zustand store (graph state, persistence)
- `src/components/`: canvas nodes, edges, palette, context menu, inspector, toolbar
- `src/lib/turtle.ts`: OWL/Turtle serialiser
- `src/lib/importOwl.ts`: OWL import (Turtle, N-Triples, RDF/XML)
- `src/lib/properties.ts`: property names, the sub-property hierarchy, restriction text
- `src/components/ClassRestrictions.tsx`: the class panel's *Restrictions* section and class-expression fillers
- `src/components/PropertyAxioms.tsx`: equivalent property, declared domain and range, property chains
- `src/components/IndividualPanels.tsx`: panels for individuals, their links, and a class's individuals
- `src/lib/model.ts`: helpers (hierarchy, link names, cleaning older models); `src/lib/validate.ts`: model checks
- `src/lib/reasoner.ts`, `src/components/ReasonerPanel.tsx`, `src/components/InferredEdge.tsx`: reasoner client, results, inferred links
- `src/lib/shacl.ts`: SHACL shapes from the model; `src/lib/shaclLocal.ts`: the live check; `src/lib/fixTips.ts`: how-to-fix tips
- `src/lib/formats.ts`, `src/lib/manchester.ts`: the other OWL syntaxes (RDF/XML, JSON-LD, N-Triples; Manchester)
- `src/lib/dataFile.ts`, `src/components/DataFileDialog.tsx`: checking data files (Turtle, RDF/XML, JSON-LD, CSV)
- `src/lib/terms.ts`: names and IRIs (the model's own and outside vocabularies'); `src/lib/vocabularies.ts`,
  `src/lib/vocabularyFile.ts`, `src/components/VocabularyDialog.tsx`: the vocabulary catalog, reading one from a file, the dialog
- `src/lib/htmlDocs.ts`: the HTML documentation page
- `src/lib/comments.ts`, `src/components/Comments.tsx`: review comments; `src/lib/versions.ts`, `src/components/HistoryDialog.tsx`: named versions
- `src/lib/facets.ts`, `src/lib/classExpr.ts`, `src/components/Expressivity.tsx`: limits on values, the Manchester class-expression parser, their editors
- `e2e/`, `playwright.config.ts`, `scripts/regression.mjs`: the browser tests and the regression run
- `src/lib/classTree.ts`, `src/lib/focus.ts`, `src/components/ClassTree.tsx`: the class tree and the focus view
- `reasoner/`: the HermiT and SHACL service (Java); `scripts/reasoner.mjs` builds and starts it
- `scripts/export-owl.ts`: command-line OWL export
