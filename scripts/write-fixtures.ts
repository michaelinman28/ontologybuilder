// Writes each sample as OWL Turtle into the reasoner's test resources: npm run fixtures
import { mkdirSync, writeFileSync } from 'node:fs'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { toShacl } from '../src/lib/shacl'

const dir = 'reasoner/src/test/resources'
mkdirSync(dir, { recursive: true })
for (const s of SAMPLES) {
  const { meta, nodes, edges } = s.model
  writeFileSync(`${dir}/${s.id}.ttl`, toTurtle(meta, nodes, edges))
  writeFileSync(`${dir}/${s.id}.shapes.ttl`, toShacl(meta, nodes, edges))
  console.log(`${dir}/${s.id}.ttl, ${s.id}.shapes.ttl`)
}
