import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getAjustesDePush, getAllTransactions, getEstadoDelCorreo, getSettings, liberarEnvioDePush, reservarEnvioDePush,
} from '@/lib/db';
import { claveDeRecordatorio, recordatorio } from '@/lib/notificaciones';
import { enviarAviso, faltaParaPush } from '@/lib/push/enviar';
import { hoyEnZona } from '@/lib/format';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Los recordatorios de anotar, a las horas que eligió cada persona.
 *
 * La llama el workflow `recordatorios.yml` de GitHub una vez por hora (Vercel
 * en el plan gratis solo deja una tarea por día). Cada vuelta mira, persona
 * por persona, si en SU zona es una de sus horas; casi siempre no lo es y no
 * pasa nada. Como el correo, sin CRON_SECRET no corre: le escribe a todos.
 *
 * GitHub a veces atrasa la corrida unos minutos, o la corre dos veces. El
 * candado de `push_enviados` (por día y hora local) hace que salga una sola.
 * Si el envío revienta se suelta, para que una segunda corrida de la misma
 * hora lo intente de nuevo.
 *
 * Solo a quien activó las notificaciones en algún aparato: sin suscripción
 * no hay a dónde mandar.
 */
export async function GET(req: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || req.headers.get('authorization') !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }
  const falta = faltaParaPush();
  if (falta) return NextResponse.json({ enviados: 0, motivo: falta }, { status: 503 });

  let supabase;
  try {
    supabase = createAdminClient();
  } catch (err) {
    return NextResponse.json({ motivo: err instanceof Error ? err.message : String(err) }, { status: 503 });
  }

  const { data, error } = await supabase.from('push_suscripciones').select('user_id');
  if (error) return NextResponse.json({ motivo: 'No se pudieron leer las suscripciones' }, { status: 500 });
  const personas = [...new Set(((data ?? []) as { user_id: string }[]).map(f => f.user_id))];

  let enviados = 0, noTocaba = 0, repetidos = 0, fallas = 0;
  for (const userId of personas) {
    const db = { supabase, userId };
    let clave: string | null = null;
    try {
      const [ajustes, settings] = await Promise.all([getAjustesDePush(db), getSettings(db)]);
      clave = claveDeRecordatorio(ajustes.horas, settings.timezone);
      if (!clave) { noTocaba++; continue; }
      if (!(await reservarEnvioDePush(db, clave))) { repetidos++; clave = null; continue; }

      const hoy = hoyEnZona(settings.timezone);
      const [delDia, estado] = await Promise.all([
        getAllTransactions(db, { startDate: hoy, endDate: hoy, limit: 100 }),
        getEstadoDelCorreo(db),
      ]);
      const r = await enviarAviso(db, recordatorio({ movimientosHoy: delDia.length, porConfirmar: estado.pendientes ?? 0 }));
      enviados += r.enviados;
    } catch {
      fallas++;
      if (clave) await liberarEnvioDePush(db, clave).catch(() => undefined);
    }
  }

  console.log(`[push] recordatorios: ${personas.length} personas, ${enviados} enviados, ${noTocaba} no tocaba, ${repetidos} repetidos, ${fallas} fallas`);
  return NextResponse.json({ personas: personas.length, enviados, noTocaba, repetidos, fallas });
}
