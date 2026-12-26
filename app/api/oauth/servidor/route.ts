/**
 * /.well-known/oauth-authorization-server (RFC 8414), vía el rewrite de
 * next.config: dónde autorizar, canjear y registrarse.
 */
import { configDelConector, json } from '@/lib/mcp/entorno';
import { metadatosDelServidor } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const c = configDelConector(req);
  if (!c.ok) return json({ error: c.error }, 503);
  return json(metadatosDelServidor(c.config), 200, { 'Access-Control-Allow-Origin': '*' });
}
