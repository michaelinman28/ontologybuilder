/**
 * Write the ontology as OWL 2 (Turtle) from a saved model, without opening the editor.
 *
 *   npm run export:owl -- model.json ontology.ttl
 *   npm run export:owl                       (sample model → stdout)
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { toTurtle } from '../src/lib/turtle'
import { ontologyOnly } from '../src/lib/model'
import { SAMPLE_MODEL } from '../src/lib/sample'
import type { SavedModel } from '../src/types'

const [input, output] = process.argv.slice(2)
const model: SavedModel = input ? JSON.parse(readFileSync(input, 'utf8')) : SAMPLE_MODEL
const { meta, nodes, edges } = ontologyOnly(model.meta, model.nodes, model.edges)
const text = toTurtle(meta, nodes, edges)
if (output) writeFileSync(output, text)
else process.stdout.write(text)
