/**
 * Lo que entra a la base desde el panel de notificaciones, revisado igual en
 * la web (las rutas de /api/push) y en el teléfono (que guarda las horas
 * directo con `guardarAjustesDePush`). RLS ya impide tocar lo ajeno; esto
 * impide guardar una hora que no existe o una suscripción que no sirve.
 */

/** Las horas que valen si la persona nunca tocó nada: mañana, almuerzo, salida del trabajo y antes de dormir. */
export const HORAS_POR_DEFECTO: readonly number[] = [9, 13, 18, 21];

/** Más de ocho por día deja de ser un recordatorio y pasa a ser ruido que se silencia. */
export const MAX_HORAS = 8;

/** Las que ofrece el panel. De madrugada no: nadie quiere un aviso a las 3. */
export const HORAS_ELEGIBLES: readonly number[] = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22];

export interface AjustesDePush {
  /** Horas del día (0-23) en la zona de la persona, de menor a mayor. */
  horas: number[];
  /** Avisar cuando la revisión del correo trae algo nuevo. */
  correo: boolean;
}

export const AJUSTES_DE_PUSH_POR_DEFECTO: AjustesDePush = { horas: [...HORAS_POR_DEFECTO], correo: true };

/** Ordena, saca repetidas y rechaza lo que no es una hora. */
export function leerHoras(v: unknown): { ok: true; horas: number[] } | { ok: false; error: string } {
  if (!Array.isArray(v)) return { ok: false, error: 'Las horas tienen que ser una lista.' };
  const horas = [...new Set(v)];
  if (!horas.every(h => Number.isInteger(h) && (h as number) >= 0 && (h as number) <= 23)) {
    return { ok: false, error: 'Cada hora tiene que ser un número de 0 a 23.' };
  }
  if (horas.length > MAX_HORAS) return { ok: false, error: `Como mucho ${MAX_HORAS} recordatorios por día.` };
  return { ok: true, horas: (horas as number[]).sort((a, b) => a - b) };
}

export function leerAjustesDePush(b: Record<string, unknown>):
  { ok: true; cambios: Partial<AjustesDePush> } | { ok: false; error: string } {
  const cambios: Partial<AjustesDePush> = {};
  if ('horas' in b) {
    const h = leerHoras(b.horas);
    if (!h.ok) return h;
    cambios.horas = h.horas;
  }
  if ('correo' in b) {
    if (typeof b.correo !== 'boolean') return { ok: false, error: 'El aviso del correo es sí o no.' };
    cambios.correo = b.correo;
  }
  if (Object.keys(cambios).length === 0) return { ok: false, error: 'No mandaste ningún cambio.' };
  return { ok: true, cambios };
}

export interface SuscripcionDePush {
  endpoint: string;
  p256dh: string;
  auth: string;
  dispositivo: string;
}

/** Las claves vienen en base64 "url" (sin + ni /). Nada más entra. */
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

/**
 * La suscripción tal como la entrega `PushSubscription.toJSON()` en el
 * navegador: `{ endpoint, keys: { p256dh, auth } }`.
 *
 * Solo https: el servidor le hace un POST a esa dirección, y aceptar cualquiera
 * dejaría usar la app para pegarle a direcciones internas.
 */
export function leerSuscripcion(b: Record<string, unknown>):
  { ok: true; suscripcion: SuscripcionDePush } | { ok: false; error: string } {
  const endpoint = b.endpoint;
  const keys = (b.keys ?? {}) as Record<string, unknown>;
  if (typeof endpoint !== 'string' || endpoint.length > 1000) {
    return { ok: false, error: 'Falta la dirección de la suscripción.' };
  }
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, error: 'La dirección de la suscripción no se entiende.' };
  }
  if (url.protocol !== 'https:' || url.username || url.password || esDireccionInterna(url.hostname)) {
    return { ok: false, error: 'La dirección de la suscripción no es de un servicio de push.' };
  }
  const { p256dh, auth } = keys;
  if (typeof p256dh !== 'string' || p256dh.length < 20 || p256dh.length > 200 || !BASE64URL.test(p256dh)) {
    return { ok: false, error: 'Falta la clave de la suscripción.' };
  }
  if (typeof auth !== 'string' || auth.length < 8 || auth.length > 100 || !BASE64URL.test(auth)) {
    return { ok: false, error: 'Falta la clave de la suscripción.' };
  }
  const dispositivo = typeof b.dispositivo === 'string' ? b.dispositivo.trim().slice(0, 60) : '';
  return { ok: true, suscripcion: { endpoint, p256dh, auth, dispositivo } };
}

/** localhost, IPs privadas y nombres sin punto: ningún servicio de push vive ahí. */
function esDireccionInterna(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') && !h.includes(':')) return true;
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return true;
  if (/^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
  if (h.includes(':')) return true; // IPv6 literal: los servicios reales usan nombres.
  return false;
}

/** "9 a. m.", "12 m.", "6 p. m.": como se dicen las horas en Santo Domingo. */
export function etiquetaDeHora(h: number): string {
  if (h === 0) return '12 a. m.';
  if (h < 12) return `${h} a. m.`;
  if (h === 12) return '12 m.';
  return `${h - 12} p. m.`;
}

/** Agrega o saca una hora, sin pasarse del máximo. */
export function alternarHora(horas: number[], h: number): number[] {
  if (horas.includes(h)) return horas.filter(x => x !== h);
  if (horas.length >= MAX_HORAS) return horas;
  return [...horas, h].sort((a, b) => a - b);
}
