import { NextResponse } from 'next/server';
import { AVISO_DE_PRUEBA } from '@/lib/notificaciones';
import { enviarAviso, faltaParaPush } from '@/lib/push/enviar';
import { conSesion } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

/** "Probar": un aviso ahora a cada aparato de la persona, para ver que llega. */
export async function POST() {
  return conSesion(async db => {
    const falta = faltaParaPush();
    if (falta) return NextResponse.json({ error: falta }, { status: 503 });
    const r = await enviarAviso(db, AVISO_DE_PRUEBA);
    if (r.enviados + r.borradas + r.fallidos === 0) {
      return NextResponse.json({ error: 'Activá las notificaciones en este aparato primero.' }, { status: 400 });
    }
    if (r.enviados === 0) {
      return NextResponse.json({
        error: r.borradas > 0
          ? 'Este aparato ya no acepta avisos. Volvé a activarlas.'
          : 'No se pudo mandar. Probá de nuevo en un rato.',
        ...r,
      }, { status: 502 });
    }
    return NextResponse.json(r);
  });
}
