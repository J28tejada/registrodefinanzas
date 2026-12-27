/**
 * El "Permitir" o "No" de la pantalla de consentimiento (app/oauth/authorize).
 *
 * Vuelve a comprobar todo contra la sesión de ESTE momento: que haya alguien
 * conectado, que sea un correo de MCP_OWNER_EMAILS y que el permiso del
 * formulario sea suyo y no haya vencido. Recién ahí emite el código.
 */
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { almacenEnSupabase } from '@/lib/mcp/almacen';
import { configDelConector, registrar } from '@/lib/mcp/entorno';
import { emitirCodigo, esDueno, leerPermiso, vueltaConCodigo } from '@/lib/mcp/oauth';

export const dynamic = 'force-dynamic';

function pantalla(texto: string, status: number) {
  return new NextResponse(texto, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const c = configDelConector(req);
  if (!c.ok) return pantalla(c.error, 503);
  const { config } = c;

  // El formulario sale de nuestra propia página; un POST desde otro sitio no.
  const origin = req.headers.get('origin');
  if (origin && origin !== config.origen && origin !== req.nextUrl.origin) return pantalla('Origen no permitido.', 403);

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return pantalla('La sesión se cerró. Volvé a conectar desde Claude.', 401);
  if (!esDueno(config, user.email)) return pantalla('Esta cuenta no puede conectar Claude a Jobidai Wallet.', 403);

  const form = await req.formData();
  const permiso = await leerPermiso(config, String(form.get('permiso') ?? ''), user.id);
  if (!permiso) return pantalla('El permiso venció o no es tuyo. Volvé a conectar desde Claude.', 400);

  if (form.get('decision') !== 'permitir') {
    const url = new URL(permiso.ru);
    url.searchParams.set('error', 'access_denied');
    url.searchParams.set('error_description', 'El dueño no dio acceso.');
    if (permiso.st) url.searchParams.set('state', permiso.st);
    url.searchParams.set('iss', config.origen);
    return NextResponse.redirect(url, 303);
  }

  try {
    const codigo = await emitirCodigo(config, almacenEnSupabase(createAdminClient()), permiso, user.email!);
    return NextResponse.redirect(vueltaConCodigo(config, permiso, codigo), 303);
  } catch (err) {
    const ref = registrar('oauth/authorize', err);
    return pantalla(`No se pudo dar el acceso (ref ${ref}).`, 500);
  }
}
