import { NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { getAprendidoDelCorreo, getCorreosPorConfirmar } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Los avisos por confirmar y lo aprendido para sugerir la categoría. El teléfono los pide directo a la base. */
export async function GET() {
  return conSesion(async db => {
    const [correos, aprendido] = await Promise.all([getCorreosPorConfirmar(db), getAprendidoDelCorreo(db)]);
    return NextResponse.json({ correos, aprendido });
  });
}
