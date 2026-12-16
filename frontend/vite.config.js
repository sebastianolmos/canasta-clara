import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [{
    name: 'canasta-service-worker',
    apply: 'build',
    async writeBundle({ dir }, bundle) {
      const files = [
        ...Object.keys(bundle), 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
      ].sort()
      const worker = await readFile(new URL('./service-worker.js', import.meta.url), 'utf8')
      const hash = createHash('sha256').update(worker).update(JSON.stringify(files))
      for (const file of files) hash.update(await readFile(join(dir, file)))
      const version = hash.digest('hex').slice(0, 16)
      await writeFile(join(dir, 'sw.js'),
        `const RELEASE = ${JSON.stringify({ version, files })}\n${worker}`)
    },
  }],
})
