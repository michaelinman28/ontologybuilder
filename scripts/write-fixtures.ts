// Writes each sample as OWL (in every export format) and SHACL into the reasoner's test resources: npm run fixtures
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { SAMPLES } from '../src/lib/samples'
import { toTurtle } from '../src/lib/turtle'
import { toShacl } from '../src/lib/shacl'
import { toJsonLd, toNTriples, toRdfXml } from '../src/lib/formats'
import { toManchester } from '../src/lib/manchester'

const dir = 'reasoner/src/test/resources'
mkdirSync(dir, { recursive: true })

async function formats(id: string, ttl: string) {
  writeFileSync(`${dir}/${id}.ttl`, ttl)
  writeFileSync(`${dir}/${id}.owl`, toRdfXml(ttl))
  writeFileSync(`${dir}/${id}.omn`, toManchester(ttl))
  writeFileSync(`${dir}/${id}.nt`, toNTriples(ttl))
  writeFileSync(`${dir}/${id}.jsonld`, await toJsonLd(ttl))
}

for (const s of SAMPLES) {
  const { meta, nodes, edges } = s.model
  await formats(s.id, toTurtle(meta, nodes, edges))
  writeFileSync(`${dir}/${s.id}.shapes.ttl`, toShacl(meta, nodes, edges))
  console.log(`${dir}/${s.id}: .ttl .owl .omn .nt .jsonld .shapes.ttl`)
}
// constructs the samples don't use, written by hand
await formats('features', readFileSync('tests/fixtures/features.ttl', 'utf8'))
console.log(`${dir}/features: .ttl .owl .omn .nt .jsonld`)
