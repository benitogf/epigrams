// Keep the open editor intact; navigation, not activation, loads a new app version.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./service.worker.js', { updateViaCache: 'none' })
    .catch(error => console.error('Offline setup failed:', error))
}
