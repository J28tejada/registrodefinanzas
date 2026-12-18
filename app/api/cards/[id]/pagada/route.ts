import { NextRequest, NextResponse } from 'next/server';
import { marcarPagoHecho } from '@/lib/db';
import { conSesion } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

type Contexto = { params: Promise<{ id: string }> };

/**
 * Marca como pagado un vencimiento de la tarjeta, o lo desmarca con
 * `{ fecha: null }`. Es el botón "Marcar como pagada" del aviso.
 *
 * No registra un pago ni cambia el saldo: solo deja de avisar por ESA fecha.
 * El teléfono hace lo mismo directo contra la base, con la misma función.
 */
export async function PUT(req: NextRequest, { params }: Contexto) {
  const { id } = await params;
  return conSesion(async db => {
    try {
      const b = await req.json().catch(() => ({}));
      if (b.fecha !== null && typeof b.fecha !== 'string') {
        return NextResponse.json({ error: 'La fecha del pago es inválida.' }, { status: 400 });
      }
      const resultado = await marcarPagoHecho(db, id, b.fecha);
      if (!resultado.ok) {
        return NextResponse.json({ error: resultado.error }, { status: 400 });
      }
      return NextResponse.json(resultado.card);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : String(err) },
        { status: 500 },
      );
    }
  });
}
