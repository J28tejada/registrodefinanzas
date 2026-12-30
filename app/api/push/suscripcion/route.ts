import { NextRequest, NextResponse } from 'next/server';
import { borrarSuscripcionDePush, guardarSuscripcionDePush } from '@/lib/db';
import { leerSuscripcion } from '@/lib/notificaciones-campos';
import { conSesion } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

/** Guarda la suscripción de este aparato, la que entregó el navegador al dar permiso. */
export async function POST(req: NextRequest) {
  return conSesion(async db => {
    const body = await req.json().catch(() => ({}));
    const r = leerSuscripcion(body && typeof body === 'object' ? body : {});
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    try {
      await guardarSuscripcionDePush(db, r.suscripcion);
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo guardar' }, { status: 503 });
    }
    return NextResponse.json({ ok: true });
  });
}

/** Desactiva este aparato. Los demás siguen recibiendo. */
export async function DELETE(req: NextRequest) {
  return conSesion(async db => {
    const body = await req.json().catch(() => ({}));
    const endpoint = (body as { endpoint?: unknown })?.endpoint;
    if (typeof endpoint !== 'string' || !endpoint) {
      return NextResponse.json({ error: 'Falta la dirección de la suscripción.' }, { status: 400 });
    }
    await borrarSuscripcionDePush(db, endpoint);
    return NextResponse.json({ ok: true });
  });
}
