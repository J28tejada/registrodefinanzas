import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { revisarCorreo } from '@/lib/correos/escanear';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * La revisión de cada pocas horas, para todas las personas con Gmail conectado.
 *
 * La llama el workflow `correo.yml` de GitHub cada 3 horas (Vercel en el plan
 * gratis solo deja una tarea por día). A diferencia de los otros crons, sin
 * CRON_SECRET no corre: esta lee el correo de todos, y una ruta abierta
 * dejaría a cualquiera disparar eso.
 *
 * Una persona que falla no frena a las demás, y quien tiene el permiso de
 * Google vencido se saltea hasta que reconecte.
 */
export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get('authorization') !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }

  let supabase;
  try {
    supabase = createAdminClient();
  } catch (err) {
    return NextResponse.json({ motivo: err instanceof Error ? err.message : String(err) }, { status: 503 });
  }

  const { data, error } = await supabase.from('email_connections').select('*');
  if (error) return NextResponse.json({ motivo: 'No se pudieron leer las conexiones' }, { status: 500 });

  let personas = 0, nuevos = 0, anotados = 0, fallas = 0;
  for (const c of (data ?? []) as { user_id: string; necesita_reconectar?: boolean }[]) {
    if (c.necesita_reconectar) continue;
    try {
      const r = await revisarCorreo({ supabase, userId: c.user_id });
      personas++;
      nuevos += r.nuevos;
      anotados += r.anotados;
    } catch {
      fallas++;
    }
  }
  console.log(`[correo] cron: ${personas} personas, ${anotados} anotados solos, ${nuevos} por confirmar, ${fallas} fallas`);
  return NextResponse.json({ personas, nuevos, anotados, fallas });
}
