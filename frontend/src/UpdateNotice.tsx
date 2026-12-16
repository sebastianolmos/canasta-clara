import { useEffect, useState } from 'react'

export function UpdateNotice() {
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
    const workers = navigator.serviceWorker
    const listeners = new AbortController()
    const { signal } = listeners
    workers.register('/sw.js', { updateViaCache: 'none' }).then(registration => {
      if (signal.aborted) return
      function showUpdate() {
        setWaiting(Boolean(registration.waiting && workers.controller))
      }
      function watchInstallation() {
        registration.installing?.addEventListener('statechange', showUpdate, { signal })
      }
      showUpdate()
      watchInstallation()
      registration.addEventListener('updatefound', watchInstallation, { signal })
      workers.addEventListener('controllerchange', showUpdate, { signal })
      window.addEventListener('online', () => { void registration.update().catch(() => {}) }, { signal })
    }).catch(() => {
      // The site still works in browsers that reject service workers or storage.
    })
    return () => listeners.abort()
  }, [])

  return waiting && <p role="status">
    Actualización lista. Cierra todas las pestañas y ventanas de Canasta Clara y vuelve a abrirla.
  </p>
}
