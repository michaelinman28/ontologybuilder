# AI assist: plan

Status: **plan only — nothing built yet.** This is step 5 of the suggested next steps in
[feature-research.md](feature-research.md): draft classes and properties from text, suggest definitions and labels, and
explain a model in prose. The commercial tools now do this (metaphactory, TopBraid, Graphwise). Here's how to add it
so it fits how this tool already works.

## 1. The idea in one line

**Claude proposes, you review, the app applies.** Claude never edits the canvas. Every suggestion comes back as a
*change set*: a typed list of edits such as "add class Allergy", "make Allergy a subclass of Condition" or "set
Patient's definition to …". The app checks the change set, shows it on the canvas as a preview, and applies the parts
you tick as **one undo step**.

This is the same pattern as *Accept* for reasoner inferences and the fix buttons on SHACL problems. It keeps the
model correct, since every change passes the same checks as a hand edit, and it keeps you in charge of every change.

## 2. Where Claude runs

The app is a static web page with an optional local service: the reasoner, on 127.0.0.1. The repository is public.
Three things follow from that:

1. **The credential never reaches the browser.** No API key in the page, in `localStorage` or in the repository.
2. **One small local service calls Claude.** It's started like the reasoner (`npm run assistant`), listens on
   127.0.0.1 only, and Vite forwards `/assistant/*` to it.
3. **Sign-in, not a key, where possible.** The service uses the Anthropic SDK's zero-argument client, so it picks up
   `ant auth login` (a browser sign-in to a Claude Console account; no key to create). An `ANTHROPIC_API_KEY`
   environment variable also works. Usage is billed to that Console organisation.

**Why a TypeScript (Node) service, not the Java one.** The change-set format, its checks and the model code
(`turtle.ts`, `manchester.ts`, `validate.ts`, `terms.ts`, `shaclLocal.ts`) are TypeScript. A Node service imports them
directly, so the server and the page share one Zod schema for change sets. Putting it in the Java service would mean
writing that twice. The Java service stays as it is: reasoning and validation.

| Option | Verdict |
|---|---|
| Call the API from the browser with the user's key | ✗ the key would sit in the page; not for a public tool |
| **Local Node service with `@anthropic-ai/sdk`** | ✓ recommended: the key stays on the machine; shares code with the app |
| Add it to the Java reasoner service | ◐ possible (there's a Java SDK), but duplicates the TypeScript model code |
| An MCP server, so Claude Desktop or Claude Code can read and edit the model | ✓ good *later* phase (phase 5): reuses the same change-set engine |

## 3. The change-set engine (built first, no AI in it)

A new `src/lib/changeSet.ts`, with a Zod schema for each operation:

- **Classes:** add, rename, set definition, set label or annotation, add or remove a superclass, mark disjoint.
- **Properties:** add a data property (name, type, required, many, key), add an object-property link (name, from, to,
  how many, inverse), set its characteristics.
- **Restrictions:** add a restriction or definition (`some` / `only` / `value` / counts).
- **Other elements:** add an enumeration with its values, add an individual with values and facts.
- **Vocabularies:** use an outside vocabulary's term, such as `foaf:Person` (step 4's vocabularies).

Operations refer to elements **by name**, not by canvas id, since that's how Claude sees the model. New elements can
be referred to by later operations in the same change set.

The engine has three functions:

- `applyChangeSet(model, changes) → { model, applied, problems }`: pure; it works on a copy.
- `previewChangeSet(...)`: runs `validate()`, the live SHACL check, and (if it's running) the reasoner on the result.
  A change that makes a class unsatisfiable or the ontology inconsistent is flagged before you see it.
- The store's `applyChanges(ids)`: applies the ticked operations as one undo step. New elements are placed by the
  existing layout code (next to the class they attach to).

**Review UI.** The proposed elements appear on the canvas as ghost nodes and links (green, dashed). A side list shows
each operation with a checkbox, Claude's one-line reason, and any check it fails. *Apply selected* and *Discard* are
at the bottom.

## 4. Features, in the order to build them

| # | Feature | What you do | What Claude returns | API shape |
|---|---|---|---|---|
| 1 | **Explain** | *Explain* on the model, a class, a reasoner result, or a SHACL problem | Plain prose, streamed (for example a reasoner justification in everyday words) | Single call, streaming text |
| 2 | **Definitions and labels** | *Suggest definitions* for the selected element or for everything missing one; translations of labels (`rdfs:label@de`) | A change set of `setDefinition` / `setAnnotation` | Structured output (`output_config.format` with the change-set schema) |
| 3 | **Draft from text** | Paste requirements, a glossary or a data dictionary (or drop a PDF or CSV header). Optionally say "extend class X" | A change set of new classes, properties, links, enumerations and restrictions, plus questions on what was unclear | Structured output; streaming; adaptive thinking at `high` effort |
| 4 | **Fix it** | *Suggest a fix* next to a check, a SHACL problem or an unsatisfiable class | One or two alternative change sets, each with a short "this changes …" note | A tool loop: read-only tools (look up a class or a justification) plus `propose_changes` |
| 5 | **Reuse** | *Find standard terms* for a class or for the whole model | Mappings to FOAF, schema.org, PROV-O and other vocabularies' terms, as `useVocabularyTerm` / superclass operations | Structured output, given the vocabulary catalog's term lists |
| 6 | **Ask the model** | A chat panel: "which classes have no key?", "draft competency questions", "make 5 test patients" | Answers, and change sets when it proposes edits | A tool loop with the same read-only tools |

Phase plan:

1. **Phase 1 — foundation.** The change-set engine, its review UI and tests, with no AI. Then the local service, with a
   `/assistant/health` endpoint and the sign-in check, and feature 1 (*Explain*).
2. **Phase 2.** Features 2 and 3: the visible "AI" features.
3. **Phase 3.** Features 4 and 5, which build on the checks, the reasoner and the vocabularies that already exist.
4. **Phase 4.** Feature 6 (chat).
5. **Phase 5 (optional).** An MCP server exposing the same read tools and `propose_changes`, so Claude Desktop or
   Claude Code can work on a model, with the app showing the review.

## 5. How Claude sees the model

- **Format.** The model is sent as **Manchester syntax** (`toManchester`, already built). It's compact, and Claude reads
  OWL in it well. Data properties, enumerations and the model's names come with it, so replies use the model's own
  names.
- **Prompt caching.** The system prompt holds the instructions and the change-set schema; the model snapshot comes
  next. The cache breakpoint goes after the snapshot, so follow-up requests on the same model are cheap. Volatile
  things (the selection, the question) come last.
- **Large models.** Above roughly 1,500 classes, send the focus neighbourhood from the large-model view (#8) plus a
  class-tree outline, not everything. The read tools (`getClass`, `searchModel`) fetch the rest when Claude needs it.

## 6. API settings

- **Model:** `claude-opus-5-5` for every feature. A cheaper model, such as `claude-sonnet-5-5` or `claude-haiku-5-5`
  for bulk definitions, is your call. It could be a setting.
- **Thinking:** adaptive thinking is on by default for Opus 5.5. `output_config.effort` is `high` for drafting and fixes
  and `low` for explain and definitions. (Opus 5.5's default is `medium`, so set it explicitly.)
- **Structured outputs:** `client.messages.parse` with `zodOutputFormat(ChangeSetSchema)` for features 2, 3 and 5, so
  replies always match the schema. Features 4 and 6 use tools with `strict: true` and `tool_choice: auto`. Opus 5.5
  rejects a forced tool choice.
- **Streaming:** for drafting and chat, with progress in the panel.
- **Refusals:** handle `stop_reason: "refusal"`. Use the server-side fallback (`fallbacks: "default"` with the
  `server-side-fallback-2026-07-01` beta), so a declined request is retried on a fallback model in the same call.
- **Limits:** `max_tokens` of about 16,000 for single calls, and more when streaming large drafts.

## 7. Safety and privacy

- **Data leaves the machine.** The AI features send the model (and any pasted text) to Anthropic. The panel says so
  plainly. The features are off until you start the service, and each feature runs only when you ask.
- **No side effects from text.** Pasted documents may contain instructions. Claude's only output is a change set or
  prose, which you review, and the service has no web access and no tools that write anything. So injected text can
  at worst produce a suggestion you reject.
- **Every operation is checked.** Each one is validated against the schema, and edits naming elements that don't exist
  are refused.
- **Local only.** The service binds 127.0.0.1 and has no endpoint that returns the credential.

## 8. Cost (rough, at Opus 5.5's $4 / $20 per million tokens)

| Use | Input | Output | Cost per use |
|---|---|---|---|
| Explain one class or result | 5–15k (mostly cached) | 0.5–1k | ~1–3¢ |
| Definitions for 50 elements | 15k | 5k | ~15¢ |
| Draft a 40-class model from a 10-page document | 30k | 15k | ~40¢ |

**Caching** makes repeated questions about the same model much cheaper (cache reads are $0.20 per million tokens).

## 9. How we'll know it works

- **Unit tests** for the change-set engine: every operation, names resolving, undo, and invalid operations refused.
- **A small evaluation set:** five requirement documents (clinical, retail, HR, logistics, library), each with a
  reference model. Score:
  - the share of change sets that apply cleanly;
  - checks and the reasoner passing after applying;
  - overlap with the reference classes and properties;
  - how many operations a reviewer would untick.

  Running it costs money, so only on request.
- **Recorded responses** in tests, as with the reasoner. The test suite never calls the API.

## 10. Decisions for you

1. **Go-ahead for the local Node service**, a new dependency on `@anthropic-ai/sdk` and `zod`, started with
   `npm run assistant`.
2. **Sign-in:** `ant auth login` (recommended) or an `ANTHROPIC_API_KEY` environment variable.
3. **Model:** Opus 5.5 everywhere (recommended), or a cheaper model for bulk definitions.
4. **Phase 1 scope:** the change-set engine, the review UI and *Explain* first (recommended), or start with *Draft from
   text*.
