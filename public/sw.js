/*
 * El service worker de Jobidai Wallet: solo recibe las notificaciones push y
 * abre la app al tocarlas. No guarda nada en cache ni intercepta pedidos: la
 * app sigue funcionando exactamente igual que sin él.
 *
 * En el iPhone hay una regla que no perdona: cada push tiene que terminar en
 * una notificación visible. Si alguna vez llega uno y no se muestra nada,
 * Safari puede quitarle el permiso a la app. Por eso, aunque el mensaje venga
 * roto, se muestra algo.
 */
self.addEventListener('push', event => {
  let aviso = {};
  try {
    aviso = event.data ? event.data.json() : {};
  } catch {
    aviso = { cuerpo: event.data ? event.data.text() : '' };
  }
  const titulo = aviso.titulo || 'Jobidai Wallet';
  event.waitUntil(self.registration.showNotification(titulo, {
    body: aviso.cuerpo || '',
    icon: '/icons/192',
    badge: '/icons/192',
    tag: aviso.tag || undefined,
    // Solo rutas de la app: el servidor nunca manda una dirección de afuera,
    // y si llegara una se ignora.
    data: { url: typeof aviso.url === 'string' && aviso.url.startsWith('/') ? aviso.url : '/' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const v of ventanas) {
      if (v.url.startsWith(self.location.origin) && 'focus' in v) {
        await v.focus();
        if ('navigate' in v) await v.navigate(url).catch(() => undefined);
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});

// Que la versión nueva tome el control enseguida, sin esperar a cerrar la app.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
