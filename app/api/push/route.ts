import { NextRequest, NextResponse } from 'next/server';
import { contarSuscripcionesDePush, getAjustesDePush, guardarAjustesDePush } from '@/lib/db';
import { leerAjustesDePush } from '@/lib/notificaciones-campos';
import { clavePublicaVapid, faltaParaPush } from '@/lib/push/enviar';
import { conSesion } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

/**
 * Lo que necesita el panel de notificaciones: si el servidor puede mandar,
 * la clave pública para suscribirse, las horas y en cuántos aparatos están
 * activadas.
 */
export async function GET() {
  return conSesion(async db => {
    const [ajustes, aparatos] = await Promise.all([getAjustesDePush(db), contarSuscripcionesDePush(db)]);
    return NextResponse.json({
      listo: !faltaParaPush(),
      clavePublica: clavePublicaVapid(),
      ajustes,
      aparatos,
    });
  });
}

export async function PATCH(req: NextRequest) {
  return conSesion(async db => {
    const body = await req.json().catch(() => ({}));
    const r = leerAjustesDePush(body && typeof body === 'object' ? body : {});
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    try {
      return NextResponse.json(await guardarAjustesDePush(db, r.cambios));
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo guardar' }, { status: 503 });
    }
  });
}
