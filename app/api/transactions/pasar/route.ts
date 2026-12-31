import { NextRequest, NextResponse } from 'next/server';
import { pasarDeCuenta } from '@/lib/db';
import { leerPedidoDePase } from '@/lib/pasar-de-cuenta';
import { conSesion } from '@/lib/supabase/session';

/** Pasa movimientos ya anotados a otra cuenta de la misma persona. */
export async function POST(req: NextRequest) {
  return conSesion(async db => {
    const leido = leerPedidoDePase(await req.json().catch(() => ({})));
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    const r = await pasarDeCuenta(db, leido.pedido);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: 409 });
  });
}
