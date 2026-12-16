import { NextRequest, NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { marcarCorreo } from '@/lib/db';
import { esUuid } from '@/lib/extractos-campos';
import { leerCambioDeCorreo } from '@/lib/correos-campos';

export const dynamic = 'force-dynamic';

/** Confirmar (con el movimiento que se anotó) o descartar un aviso. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cuerpo = await req.json().catch(() => null);
  return conSesion(async db => {
    if (!esUuid(id) || !cuerpo || typeof cuerpo !== 'object') {
      return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
    }
    const leido = leerCambioDeCorreo(cuerpo as Record<string, unknown>);
    if (!leido.ok) return NextResponse.json({ error: leido.error }, { status: 400 });
    return NextResponse.json({ cambiado: await marcarCorreo(db, id, leido.cambio) });
  });
}
