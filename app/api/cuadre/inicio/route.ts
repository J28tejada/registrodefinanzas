import { NextRequest, NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { getCards, getSettings, guardarSaldosIniciales } from '@/lib/db';
import { inicioDelCuadre } from '@/lib/cuadre';
import { leerSaldos } from '@/lib/cuadre-campos';
import { hoyEnZona } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Desde cuándo se lleva el cuadre: lo usan las listas para señalar lo que no dice su cuenta. */
export async function GET() {
  return conSesion(async db => NextResponse.json(inicioDelCuadre(await getCards(db, true))));
}

/** Con cuánto empieza cada cuenta. Lo anterior a ese momento ya está adentro del monto. */
export async function POST(req: NextRequest) {
  const cuerpo = await req.json().catch(() => null);
  return conSesion(async db => {
    const { timezone } = await getSettings(db);
    const leido = leerSaldos((cuerpo ?? {}) as Record<string, unknown>, hoyEnZona(timezone));
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    const r = await guardarSaldosIniciales(db, leido.pedido);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ guardados: r.guardados });
  });
}
