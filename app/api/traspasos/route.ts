import { NextRequest, NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { anotarTraspaso, borrarTraspaso, getTraspaso } from '@/lib/db';
import { leerTraspaso } from '@/lib/cuadre-campos';
import { esUuid } from '@/lib/uuid';

export const dynamic = 'force-dynamic';

/** Anota un traspaso, corrige uno (`previo`) o convierte un gasto o ingreso (`transaction_id`). */
export async function POST(req: NextRequest) {
  const cuerpo = await req.json().catch(() => null);
  return conSesion(async db => {
    const leido = leerTraspaso((cuerpo ?? {}) as Record<string, unknown>);
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    const r = await anotarTraspaso(db, leido.pedido);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 });
    return NextResponse.json({ clase: r.clase, id: r.id }, { status: 201 });
  });
}

/** Uno solo, para abrirlo desde el cuadre. */
export async function GET(req: NextRequest) {
  const clase = req.nextUrl.searchParams.get('clase');
  const id = req.nextUrl.searchParams.get('id');
  return conSesion(async db => {
    if (!esUuid(id) || (clase !== 'traspaso' && clase !== 'pago')) {
      return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
    }
    const t = await getTraspaso(db, clase, id);
    return t ? NextResponse.json(t) : NextResponse.json({ error: 'No encontrado' }, { status: 404 });
  });
}

export async function DELETE(req: NextRequest) {
  const clase = req.nextUrl.searchParams.get('clase');
  const id = req.nextUrl.searchParams.get('id');
  return conSesion(async db => {
    if (!esUuid(id) || (clase !== 'traspaso' && clase !== 'pago')) {
      return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
    }
    if (!(await borrarTraspaso(db, clase, id))) return NextResponse.json({ error: 'No encontrado' }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
