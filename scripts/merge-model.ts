/**
 * A Git merge driver for saved models: merges two people's versions of a model element by element instead of line by
 * line, and only stops for real conflicts (the same thing changed two ways, or deleted on one side and changed on the
 * other). With conflicts the merged file keeps your values and lists the conflicts; open it in the app to choose.
 *
 *   npm run --silent merge-model -- <base> <ours> <theirs>      (Git's %O %A %B; ours is written in place)
 *
 * Exit code 0 when merged cleanly, 1 when conflicts are left to settle (Git then marks the file as conflicted).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mergeModelTexts } from '../src/lib/merge'

// npm runs scripts from this package's folder; Git gives paths relative to the repository it runs in (INIT_CWD)
const here = process.env.INIT_CWD ?? process.cwd()
const [basePath, oursPath, theirsPath] = process.argv.slice(2).map((p) => (p ? resolve(here, p) : p))
if (!oursPath || !theirsPath) {
  process.stderr.write('Usage: merge-model <base> <ours> <theirs>\n')
  process.exit(2)
}
const read = (p: string | undefined) => (p && existsSync(p) ? readFileSync(p, 'utf8') : null)
try {
  const { text, conflicts, dropped } = mergeModelTexts(read(basePath), read(oursPath) ?? '', read(theirsPath) ?? '')
  writeFileSync(oursPath, text)
  for (const d of dropped) process.stderr.write(`merge-model: dropped the link ${d}: one of its ends was deleted\n`)
  if (conflicts.length) {
    process.stderr.write(`merge-model: ${conflicts.length} conflict${conflicts.length === 1 ? '' : 's'} left; open the file in Ontology Modeler to choose:\n`)
    for (const c of conflicts) process.stderr.write(`  - ${c.label}\n`)
    process.exit(1)
  }
  process.exit(0)
} catch (err) {
  process.stderr.write(`merge-model: ${(err as Error).message}\n`)
  process.exit(2)
}
