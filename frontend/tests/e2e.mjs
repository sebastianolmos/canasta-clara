import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
const host = new URL(process.env.E2E_URL || 'http://localhost:5173').hostname
if (!['localhost', '127.0.0.1'].includes(host)) throw new Error('E2E requires a local sample')

// Separate in-memory quotas, same persistent sample database.
const id = docker('compose', 'run', '--no-deps', '--rm', '-d', '-p', '127.0.0.1::8000',
  '-e', 'OPTIMIZATION_REQUESTS_PER_MINUTE=60', 'api')
try {
  process.env.TEST_API = 'http://' + docker('port', id, '8000/tcp')
  const deadline = Date.now() + 45000
  while (!(await fetch(process.env.TEST_API + '/api/health').catch(() => null))?.ok) {
    if (Date.now() > deadline) throw new Error('Test API did not become healthy')
    await delay(250)
  }
  await import('./catalog.mjs')
  await import('./example.mjs')
  await import('./history.mjs')
  await import('./community.mjs')
  await import('./tabs.mjs')
} finally {
  docker('stop', id)
}
