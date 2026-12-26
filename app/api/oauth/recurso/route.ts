/**
 * /.well-known/oauth-protected-resource (RFC 9728), vía el rewrite de
 * next.config: le dice a Claude qué servidor de autorización usar.
 */
import { configDelConector, json } from '@/lib/mcp/entorno';
import { metadatosDelRecurso } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const c = configDelConector(req);
  if (!c.ok) return json({ error: c.error }, 503);
  return json(metadatosDelRecurso(c.config), 200, { 'Access-Control-Allow-Origin': '*' });
}
