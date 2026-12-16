const prefix = 'canasta-clara-site-'
const cacheName = prefix + RELEASE.version
const shell = new URL('index.html', self.registration.scope).href
const staticFiles = new Set(RELEASE.files.map(file => new URL(file, self.registration.scope).href))

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    // Fetch the entire release before allowing it to activate.
    await cache.addAll([...staticFiles].map(url => new Request(url, { cache: 'reload' })))
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  const isNavigation = request.mode === 'navigate' &&
    (url.origin + url.pathname === self.registration.scope || url.origin + url.pathname === shell)
  const key = isNavigation ? shell : request.url
  if (!staticFiles.has(key)) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    return await cache.match(key) ?? fetch(request)
  })())
})
