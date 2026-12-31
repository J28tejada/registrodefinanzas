import { NextRequest, NextResponse } from 'next/server';
import { devolverDeCuenta } from '@/lib/db';
import { leerPedidoDeVuelta } from '@/lib/pasar-de-cuenta';
import { conSesion } from '@/lib/supabase/session';

/** Devuelve a su cuenta lo que se acaba de pasar, con la categoría que tenía. */
export async function POST(req: NextRequest) {
  return conSesion(async db => {
    const leido = leerPedidoDeVuelta(await req.json().catch(() => ({})));
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    const r = await devolverDeCuenta(db, leido.pedido);
    return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: 409 });
  });
}
