// The whole regression in one command: npm run regression [-- --quick | --skip-java | --skip-e2e]
// Runs each step in order, stops at the first failure, and prints how long each took.
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = new Set(process.argv.slice(2))
const quick = args.has('--quick')
const win = process.platform === 'win32'

const hasJava = () => spawnSync('java', ['-version'], { stdio: 'ignore', shell: win }).status === 0

const steps = [
  { name: 'Type-check', cmd: 'npx tsc -b && npx tsc -p e2e --noEmit' },
  { name: 'Unit tests', cmd: 'npx vitest run' },
  { name: 'Production build', cmd: 'npx vite build' },
  {
    name: 'Reasoner tests (Java)',
    // REGRESSION_MAVEN picks an installed Maven (CI runners have one) instead of the wrapper, which downloads Maven
    cmd: process.env.REGRESSION_MAVEN ? `${process.env.REGRESSION_MAVEN} -q -B test` : win ? '.\\mvnw.cmd -q test' : './mvnw -q test',
    cwd: 'reasoner',
    skip: quick ? '--quick' : args.has('--skip-java') ? '--skip-java' : !hasJava() ? 'no Java found (needs 17 or later)' : null,
  },
  { name: 'Browser tests (Playwright)', cmd: 'npx playwright test', skip: quick ? '--quick' : args.has('--skip-e2e') ? '--skip-e2e' : null },
]

const results = []
let failed = false
for (const step of steps) {
  if (failed) {
    results.push({ ...step, status: 'not run', ms: 0 })
    continue
  }
  if (step.skip) {
    results.push({ ...step, status: `skipped (${step.skip})`, ms: 0 })
    continue
  }
  console.log(`\n=== ${step.name}: ${step.cmd}\n`)
  const start = Date.now()
  const r = spawnSync(step.cmd, { cwd: step.cwd ? `${root}/${step.cwd}` : root, stdio: 'inherit', shell: true })
  const ok = r.status === 0
  results.push({ ...step, status: ok ? 'passed' : `FAILED (exit ${r.status ?? r.signal})`, ms: Date.now() - start })
  if (!ok) failed = true
}

const time = (ms) => (ms ? (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`) : '')
const width = Math.max(...results.map((r) => r.name.length))
console.log('\nRegression summary')
console.log('-'.repeat(width + 40))
for (const r of results) console.log(`${r.name.padEnd(width)}  ${r.status.padEnd(28)}  ${time(r.ms)}`)
console.log('-'.repeat(width + 40))
console.log(`${'Total'.padEnd(width)}  ${(failed ? 'FAILED' : 'passed').padEnd(28)}  ${time(results.reduce((t, r) => t + r.ms, 0))}`)
process.exit(failed ? 1 : 0)
