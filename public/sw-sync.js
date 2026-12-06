// Background Sync worker extension imported by VitePWA Workbox Service Worker
self.addEventListener('sync', (event) => {
  if (event.tag === 'scan-esai-sync-queue') {
    event.waitUntil(
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clients) => {
          for (const client of clients) {
            client.postMessage({ type: 'SYNC_QUEUE_TRIGGER' });
          }
        })
    );
  }
});
