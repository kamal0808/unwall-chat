// Unwall installs as an app; the network does the work, nothing is cached
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(self.clients.matchAll({type: 'window'}).then(w => w[0] ? w[0].focus() : self.clients.openWindow('/canvas.html'))) });
