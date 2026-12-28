/**
 * Mandar una notificación push a todos los aparatos de una persona. SOLO
 * SERVIDOR: firma con la clave privada VAPID, que vive en Vercel.
 *
 * VAPID es como el servicio de push (el de Apple en un iPhone) sabe que el
 * aviso viene de esta app y no de otra: la clave pública va al navegador al
 * suscribirse y cada envío se firma con la privada. Si se cambian las claves,
 * todas las suscripciones dejan de servir y hay que volver a activar.
 *
 * Los logs dicen cuántos, nunca qué: el aviso lleva montos y comercios.
 */
import * as webpush from 'web-push';
import type { Db } from '../db';
import { borrarSuscripcionPorId, getSuscripcionesDePush, marcarEnvioDePush } from '../db';
import type { Aviso } from '../notificaciones';

export function clavePublicaVapid(): string | null {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null;
}

/** Qué falta para poder mandar, o null si está todo. */
export function faltaParaPush(): string | null {
  const faltan = [
    !process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && 'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
    !process.env.VAPID_PRIVATE_KEY && 'VAPID_PRIVATE_KEY',
  ].filter(Boolean);
  return faltan.length ? `Faltan variables en Vercel: ${faltan.join(', ')}` : null;
}

let configurado = false;
function configurar() {
  if (configurado) return;
  const falta = faltaParaPush();
  if (falta) throw new Error(falta);
  // El "subject" es a quién puede escribirle el servicio de push si la app
  // se porta mal. Apple rechaza los envíos sin uno válido.
  const contacto = process.env.VAPID_SUBJECT || 'https://registrodefinanzas.vercel.app';
  webpush.setVapidDetails(contacto, process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!, process.env.VAPID_PRIVATE_KEY!);
  configurado = true;
}

export interface ResultadoDeEnvio {
  enviados: number;
  /** Suscripciones que el servicio dio por muertas y se borraron. */
  borradas: number;
  fallidos: number;
}

/**
 * Manda el aviso a cada aparato suscripto. Uno que falla no frena a los demás.
 *
 * 404 y 410 son el servicio diciendo "esta suscripción ya no existe" (se quitó
 * el permiso, se borró la app de la pantalla de inicio): se borra, porque
 * seguir mandándole es tirar envíos y Apple puede empezar a rechazarlos.
 */
export async function enviarAviso(db: Db, aviso: Aviso): Promise<ResultadoDeEnvio> {
  const suscripciones = await getSuscripcionesDePush(db);
  if (suscripciones.length === 0) return { enviados: 0, borradas: 0, fallidos: 0 };
  configurar();

  const cuerpo = JSON.stringify(aviso);
  let enviados = 0, borradas = 0, fallidos = 0;
  for (const s of suscripciones) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        cuerpo,
        // Un recordatorio que llega seis horas tarde ya no sirve: que se pierda.
        { TTL: 60 * 60, urgency: 'normal', topic: aviso.tag.slice(0, 32) },
      );
      enviados++;
      await marcarEnvioDePush(db, s.id).catch(() => undefined);
    } catch (err) {
      const codigo = (err as { statusCode?: number }).statusCode;
      if (codigo === 404 || codigo === 410) {
        await borrarSuscripcionPorId(db, s.id).catch(() => undefined);
        borradas++;
      } else {
        fallidos++;
        console.error(`[push] envío falló con ${codigo ?? 'error de red'}`);
      }
    }
  }
  return { enviados, borradas, fallidos };
}
