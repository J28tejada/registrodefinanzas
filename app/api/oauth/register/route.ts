/** Registro dinámico de clientes (RFC 7591): Claude se da de alta solo. */
import { configDelConector, json } from '@/lib/mcp/entorno';
import { registrarCliente } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const c = configDelConector(req);
  if (!c.ok) return json({ error: 'temporarily_unavailable', error_description: c.error }, 503);
  let pedido: unknown;
  try {
    pedido = await req.json();
  } catch {
    return json({ error: 'invalid_client_metadata', error_description: 'El cuerpo no es JSON.' }, 400);
  }
  const r = await registrarCliente(c.config, pedido);
  return r.ok ? json(r.cliente, 201) : json(r.error, 400);
}
