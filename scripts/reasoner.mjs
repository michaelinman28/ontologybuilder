// Builds the reasoner service if its jar is missing or older than its sources, then runs it: npm run reasoner
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('../reasoner/', import.meta.url))
const jar = join(dir, 'target', 'reasoner.jar')
const newest = (p) => {
  const s = statSync(p)
  if (!s.isDirectory()) return s.mtimeMs
  return Math.max(0, ...readdirSync(p).map((f) => newest(join(p, f))))
}
const sourcesChanged = !existsSync(jar) || Math.max(newest(join(dir, 'src', 'main')), newest(join(dir, 'pom.xml'))) > statSync(jar).mtimeMs
if (sourcesChanged) {
  console.log('Building the reasoner (the first build downloads Maven and the libraries)…')
  const win = process.platform === 'win32'
  const r = spawnSync(win ? '.\\mvnw.cmd' : './mvnw', ['-q', '-DskipTests', 'package'], { cwd: dir, stdio: 'inherit', shell: win })
  if (r.status !== 0) process.exit(r.status ?? 1)
}
const java = spawn('java', ['-jar', jar, ...process.argv.slice(2)], { stdio: 'inherit' })
java.on('exit', (code) => process.exit(code ?? 0))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => java.kill(sig))
