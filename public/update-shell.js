const pageURL = new URL('./', self.location.href).href
const stagingCache = 'epigrams-next-page'

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const response = await fetch(pageURL, { cache: 'reload' })
    if (!response.ok) throw new Error('Cannot prepare the updated offline page')
    const cache = await caches.open(stagingCache)
    await cache.put(pageURL, response)
  })())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const staged = await caches.open(stagingCache)
    const response = await staged.match(pageURL)
    if (!response) throw new Error('Updated offline page is missing')
    const pages = await caches.open('epigrams-pages')
    const urls = new Set([pageURL, new URL('index.html', pageURL).href])
    for (const request of await pages.keys()) urls.add(request.url)
    await Promise.all(Array.from(urls, url => pages.put(url, response.clone())))
    await caches.delete(stagingCache)
    await self.clients.claim()
  })())
})
