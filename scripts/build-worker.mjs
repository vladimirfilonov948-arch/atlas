import { createHash } from 'node:crypto'
import { copyFile, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const output = process.argv[2] ?? 'dist'
const source = await readFile(new URL('./service-worker.js', import.meta.url), 'utf8')
const notes = JSON.parse(await readFile(new URL('./release-notes.json', import.meta.url), 'utf8'))
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const hostingFiles = new Set(['404.html', '.nojekyll', '_headers', '_redirects'])
const files = (await readdir(output, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js' && !hostingFiles.has(entry.name))
  .map((entry) => relative(output, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort()
if (!files.includes('index.html') || !files.some((file) => file.endsWith('.js'))) {
  throw new Error('Сначала соберите производственную версию АТЛАСА.')
}

const assets = await Promise.all(files.map(async (file) => [
  file, 'sha256-' + createHash('sha256').update(await readFile(join(output, file))).digest('base64'),
]))
const hash = createHash('sha256').update(source).update(JSON.stringify({ assets, notes })).digest('hex').slice(0, 16)
const metadata = { release: version + '-' + hash, version, notes, entries: assets }
await writeFile(join(output, 'sw.js'), 'const BUILD = ' + JSON.stringify(metadata) + '\n' + source)
// GitHub Pages serves 404.html at the requested URL. Use the same SPA shell there.
await copyFile(join(output, 'index.html'), join(output, '404.html'))
await writeFile(join(output, '.nojekyll'), '')
console.log(`АТЛАС ${metadata.release} · автономных ресурсов: ${files.length}`)
