import { createHash } from 'node:crypto'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const output = 'dist'
const source = await readFile(new URL('./service-worker.js', import.meta.url), 'utf8')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const files = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && !['sw.js', '_headers', '_redirects'].includes(entry.name))
  .map((entry) => relative(output, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort()
if (!files.includes('index.html') || !files.some((file) => file.endsWith('.js'))) {
  throw new Error('Сначала соберите производственную версию АТЛАСА.')
}

const assets = await Promise.all(files.map(async (file) => [
  file, 'sha256-' + createHash('sha256').update(await readFile(join(output, file))).digest('base64'),
]))
const hash = createHash('sha256').update(source).update(JSON.stringify(assets)).digest('hex').slice(0, 16)
const metadata = { release: version + '-' + hash, entries: assets }
await writeFile(join(output, 'sw.js'), 'const BUILD = ' + JSON.stringify(metadata) + '\n' + source)
console.log(`АТЛАС ${metadata.release} · автономных ресурсов: ${files.length}`)
