/** @type {import('next').NextConfig} */
const nextConfig = {
  // unpdf trae pdf.js empaquetado para servidores y lo carga por su cuenta.
  // Dejar que Next lo vuelva a empaquetar rompe esa carga; afuera del bundle
  // queda tal cual se probó (lib/extractos/pdf.ts, solo servidor).
  // web-push firma y cifra con el crypto de Node: afuera del bundle, igual.
  serverExternalPackages: ['unpdf', 'web-push'],

  // Los metadatos de OAuth del conector MCP (docs/conector-mcp.md). Claude los
  // busca en /.well-known/…, con o sin la ruta del recurso al final.
  async rewrites() {
    return [
      { source: '/.well-known/oauth-protected-resource', destination: '/api/oauth/recurso' },
      { source: '/.well-known/oauth-protected-resource/:ruta*', destination: '/api/oauth/recurso' },
      { source: '/.well-known/oauth-authorization-server', destination: '/api/oauth/servidor' },
      { source: '/.well-known/oauth-authorization-server/:ruta*', destination: '/api/oauth/servidor' },
    ];
  },

  // La pantalla de "Permitir" no se puede meter en un iframe: si no, otra
  // página podría tapar el botón con algo inocente y hacérselo tocar. El
  // referrer queda en el mismo sitio (no `no-referrer`: con ese, el navegador
  // manda `Origin: null` en el POST del formulario y la ruta lo rechaza).
  async headers() {
    return [
      // El service worker de las notificaciones: sin cache, para que un cambio
      // llegue al próximo arranque y no días después.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        ],
      },
      {
        source: '/oauth/:ruta*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ];
  },
};

export default nextConfig;
