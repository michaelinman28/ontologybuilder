/**
 * Write the ontology as OWL 2 from a saved model, without opening the editor. The output file's extension picks the
 * syntax: .ttl Turtle (the default), .owl / .rdf RDF/XML, .omn Manchester, .jsonld JSON-LD, .nt N-Triples; .html writes
 * the HTML documentation page instead.
 *
 *   npm run export:owl -- model.json ontology.owl
 *   npm run export:owl                       (sample model → Turtle on stdout)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { toTurtle } from '../src/lib/turtle'
import { ontologyOnly } from '../src/lib/model'
import { SAMPLE_MODEL } from '../src/lib/sample'
import { toJsonLd, toNTriples, toRdfXml } from '../src/lib/formats'
import { toManchester } from '../src/lib/manchester'
import { toHtmlDocs } from '../src/lib/htmlDocs'
import type { SavedModel } from '../src/types'

const [input, output] = process.argv.slice(2)
const model: SavedModel = input ? JSON.parse(readFileSync(input, 'utf8')) : SAMPLE_MODEL
const { meta, nodes, edges } = ontologyOnly(model.meta, model.nodes, model.edges)
const turtle = toTurtle(meta, nodes, edges)
const ext = output?.match(/\.([a-z]+)$/i)?.[1]?.toLowerCase()
const text =
  ext === 'html' || ext === 'htm'
    ? toHtmlDocs(meta, nodes, edges)
    : ext === 'owl' || ext === 'rdf' || ext === 'xml'
    ? toRdfXml(turtle)
    : ext === 'omn'
      ? toManchester(turtle)
      : ext === 'jsonld' || ext === 'json'
        ? await toJsonLd(turtle)
        : ext === 'nt'
          ? toNTriples(turtle)
          : turtle
if (output) writeFileSync(output, text)
else process.stdout.write(text)
