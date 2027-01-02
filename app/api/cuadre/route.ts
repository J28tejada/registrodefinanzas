import { NextRequest, NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { borrarCuadre, getCards, getCuadre, getSettings, guardarSaldosReales } from '@/lib/db';
import { leerSaldos } from '@/lib/cuadre-campos';
import { esFechaIso } from '@/lib/extractos-campos';
import { hoyEnZona } from '@/lib/format';

export const dynamic = 'force-dynamic';

/** Todo lo de la pantalla Cuadre, con las cuentas de la Billetera para los desplegables. */
export async function GET() {
  return conSesion(async db => {
    const [cuadre, cards] = await Promise.all([getCuadre(db), getCards(db, true)]);
    return NextResponse.json({ cuadre, cards });
  });
}

/** Guarda lo que dijo cada banco. El mismo día otra vez corrige lo de ese día. */
export async function POST(req: NextRequest) {
  const cuerpo = await req.json().catch(() => null);
  return conSesion(async db => {
    const { timezone } = await getSettings(db);
    const leido = leerSaldos((cuerpo ?? {}) as Record<string, unknown>, hoyEnZona(timezone));
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    const r = await guardarSaldosReales(db, leido.pedido);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ guardados: r.guardados }, { status: 201 });
  });
}

/** Borra el cuadre de un día. Los movimientos no se tocan. */
export async function DELETE(req: NextRequest) {
  const fecha = req.nextUrl.searchParams.get('fecha');
  return conSesion(async db => {
    if (!esFechaIso(fecha)) return NextResponse.json({ error: 'La fecha es inválida.' }, { status: 400 });
    if (!(await borrarCuadre(db, fecha))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
