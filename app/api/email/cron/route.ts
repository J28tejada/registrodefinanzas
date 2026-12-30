import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { revisarCorreo, type ResultadoDeRevision } from '@/lib/correos/escanear';
import { getAjustesDePush, getEstadoDelCorreo, getSettings, type Db } from '@/lib/db';
import { makeFormatters } from '@/lib/format';
import { avisoDelCorreo } from '@/lib/notificaciones';
import { enviarAviso, faltaParaPush } from '@/lib/push/enviar';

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
 *
 * Si la revisión trajo algo, le llega un push a cada aparato donde activó las
 * notificaciones: lo que espera confirmación y lo que se anotó solo. Sin nada
 * nuevo no se manda nada: un aviso cada tres horas para decir "nada" se
 * aprende a ignorar, y entonces tampoco se mira el que sí importa.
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

  let personas = 0, nuevos = 0, anotados = 0, fallas = 0, avisados = 0;
  const pushListo = !faltaParaPush();
  for (const c of (data ?? []) as { user_id: string; necesita_reconectar?: boolean }[]) {
    if (c.necesita_reconectar) continue;
    try {
      const r = await revisarCorreo({ supabase, userId: c.user_id });
      personas++;
      nuevos += r.nuevos;
      anotados += r.anotados;
      if (pushListo && r.avisos.length > 0) {
        // Un push que falla no es una revisión que falló: los avisos ya quedaron guardados.
        avisados += await avisar({ supabase, userId: c.user_id }, r).catch(() => 0);
      }
    } catch {
      fallas++;
    }
  }
  console.log(`[correo] cron: ${personas} personas, ${anotados} anotados solos, ${nuevos} por confirmar, ${fallas} fallas, ${avisados} push`);
  return NextResponse.json({ personas, nuevos, anotados, fallas, avisados });
}

/** Manda el push de lo que trajo la revisión. Devuelve a cuántos aparatos llegó. */
async function avisar(db: Db, r: ResultadoDeRevision): Promise<number> {
  const ajustes = await getAjustesDePush(db);
  if (!ajustes.correo) return 0;
  const [settings, estado] = await Promise.all([getSettings(db), getEstadoDelCorreo(db)]);
  const aviso = avisoDelCorreo(
    r.avisos,
    estado.pendientes ?? r.nuevos,
    (centavos, moneda) => makeFormatters({ ...settings, currency: moneda }).money(centavos / 100),
  );
  if (!aviso) return 0;
  return (await enviarAviso(db, aviso)).enviados;
}
