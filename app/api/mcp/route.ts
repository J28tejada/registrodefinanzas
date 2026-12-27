/**
 * El servidor MCP de Jobidai Wallet: la dirección que se pega en Claude
 * (Configuración → Conectores → Agregar conector personalizado).
 *
 * Sin un token del conector contesta 401 con la dirección de los metadatos:
 * así arranca Claude el login (ver lib/mcp/oauth.ts y docs/conector-mcp.md).
 */
import { createAdminClient } from '@/lib/supabase/admin';
import { configDelConector, json, registrar } from '@/lib/mcp/entorno';
import { ALCANCE, ConfigOAuth, direccionDeMetadatos, usuarioDelToken } from '@/lib/mcp/oauth';
import { atender } from '@/lib/mcp/protocolo';
import { ejecutar } from '@/lib/mcp/herramientas';
import { operacionesDe } from '@/lib/mcp/operaciones';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * Orígenes de navegador aceptados. El transporte pide validar `Origin` para
 * que una página cualquiera no le hable al servidor desde el navegador del
 * dueño; Claude llama desde sus servidores y no manda ninguno.
 */
function origenPermitido(config: ConfigOAuth, origin: string | null): boolean {
  return !origin || [config.origen, 'https://claude.ai', 'https://claude.com'].includes(origin);
}

function noAutorizado(config: ConfigOAuth, traiaToken: boolean): Response {
  const partes = [`resource_metadata="${direccionDeMetadatos(config)}"`, `scope="${ALCANCE}"`];
  if (traiaToken) partes.push('error="invalid_token"');
  return json({ error: 'No autorizado' }, 401, { 'WWW-Authenticate': `Bearer ${partes.join(', ')}` });
}

async function autenticar(req: Request) {
  const c = configDelConector(req);
  if (!c.ok) return { respuesta: json({ error: c.error }, 503) };
  if (!origenPermitido(c.config, req.headers.get('origin'))) return { respuesta: json({ error: 'Origen no permitido' }, 403) };
  const cabecera = req.headers.get('authorization');
  const usuario = await usuarioDelToken(c.config, cabecera);
  if (!usuario) return { respuesta: noAutorizado(c.config, Boolean(cabecera)) };
  return { usuario };
}

export async function POST(req: Request) {
  const a = await autenticar(req);
  if (a.respuesta) return a.respuesta;

  let mensaje: unknown;
  try {
    mensaje = await req.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'El cuerpo no es JSON.' } }, 400);
  }

  const ops = operacionesDe({ supabase: createAdminClient(), userId: a.usuario.userId });
  const r = await atender(mensaje, (nombre, args) => ejecutar(ops, nombre, args), err => registrar('mcp', err));
  if (r.tipo === 'aceptado') return new Response(null, { status: 202 });
  return json(r.cuerpo);
}

/** Sin stream de avisos: el servidor nunca le escribe a Claude por su cuenta. */
export async function GET(req: Request) {
  const a = await autenticar(req);
  if (a.respuesta) return a.respuesta;
  return new Response(null, { status: 405, headers: { Allow: 'POST' } });
}

/** Sin sesiones que cerrar: cada pedido se atiende solo. */
export async function DELETE(req: Request) {
  return GET(req);
}
