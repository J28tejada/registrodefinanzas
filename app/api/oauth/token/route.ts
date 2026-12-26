/**
 * El canje de tokens: código → acceso y renovación, y renovación → acceso.
 * Claude manda `application/x-www-form-urlencoded`, como pide RFC 6749.
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { almacenEnSupabase } from '@/lib/mcp/almacen';
import { configDelConector, json, registrar } from '@/lib/mcp/entorno';
import { canjear } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const c = configDelConector(req);
  if (!c.ok) return json({ error: 'temporarily_unavailable', error_description: c.error }, 503);

  let form: URLSearchParams;
  try {
    form = new URLSearchParams(await req.text());
  } catch {
    return json({ error: 'invalid_request', error_description: 'No se pudo leer el formulario.' }, 400);
  }

  try {
    const r = await canjear(c.config, almacenEnSupabase(createAdminClient()), form);
    return json(r.cuerpo, r.ok ? 200 : r.status);
  } catch (err) {
    const ref = registrar('oauth/token', err);
    return json({ error: 'server_error', error_description: `No se pudo completar el canje (ref ${ref}).` }, 500);
  }
}
