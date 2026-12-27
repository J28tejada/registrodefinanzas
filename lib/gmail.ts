import { google } from 'googleapis';
import { aTexto } from './correos/leer';

const SCOPES = ['https://www.googleapis.com/auth/gmail.readonly'];

/**
 * La dirección a la que Google devuelve después de conectar. Tiene que ser
 * idéntica, letra por letra, a la que está cargada en Google Cloud: con la
 * variable escrita con barra al final ('https://x.vercel.app/') salía
 * 'https://x.vercel.app//api/email/callback', y Google contestaba
 * redirect_uri_mismatch. Por eso se le saca la barra, como en Telegram.
 */
export function direccionDeRegreso(): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '')}/api/email/callback`;
}

export function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    direccionDeRegreso(),
  );
}

export function getGmailAuthUrl(): string {
  const client = getOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });
}

export async function exchangeCodeForTokens(code: string) {
  const client = getOAuthClient();
  const { tokens } = await client.getToken(code);
  return tokens;
}

/**
 * La dirección de la cuenta que se conectó, sacada del perfil de Gmail.
 *
 * Antes se pedía a `oauth2.userinfo`, que exige el permiso de ver el correo
 * ('email' o 'userinfo.email'). La app solo pide `gmail.readonly`, así que
 * Google contestaba 401 y conectar terminaba siempre en "Error al autenticar".
 * El perfil de Gmail viene con el mismo permiso de lectura: no hay que pedir
 * nada más.
 */
export async function getUserEmail(accessToken: string): Promise<string> {
  const client = getOAuthClient();
  client.setCredentials({ access_token: accessToken });
  const gmail = google.gmail({ version: 'v1', auth: client });
  const { data } = await gmail.users.getProfile({ userId: 'me' });
  return data.emailAddress ?? '';
}

/** Un correo tal como lo necesita el lector: remitente, asunto, cuerpo en texto y cuándo llegó. */
export interface CorreoDeGmail {
  id: string;
  de: string;
  asunto: string;
  texto: string;
  recibido: string;
}

/**
 * Los avisos de los bancos, sin la publicidad.
 *
 * Los tres bancos que se leen con reglas van por remitente; el resto, por las
 * palabras del asunto, para que la IA de respaldo tenga qué leer de un banco
 * nuevo. Sin las promociones de Gmail: ahí van las ofertas, nunca un aviso.
 */
const CONSULTA_DE_AVISOS = [
  '-category:promotions',
  '{from:popularenlinea.com from:banreservas.com from:qik.do from:qik.com.do',
  'subject:consumo subject:transacción subject:transaccion subject:retiro subject:depósito',
  'subject:deposito subject:transferencia subject:compra subject:cargo}',
].join(' ');

/** Google dejó de aceptar el permiso: hay que volver a conectar. */
export class PermisoVencido extends Error {}

/**
 * Los avisos de los últimos `dias` que todavía no se guardaron.
 *
 * Primero solo los ids, que son baratos, y se descartan los ya vistos: así
 * revisar cada pocas horas no vuelve a bajar entero cada correo del mes.
 * `alRenovar` recibe el token nuevo cuando Google lo renueva, para guardarlo.
 */
export async function buscarAvisos(
  conexion: { access_token: string; refresh_token: string | null },
  dias: number,
  yaVistos: (ids: string[]) => Promise<Set<string>>,
  alRenovar?: (token: string, vence: number | null) => Promise<void>,
  maximo = 60,
): Promise<CorreoDeGmail[]> {
  const client = getOAuthClient();
  client.setCredentials({
    access_token: conexion.access_token,
    refresh_token: conexion.refresh_token ?? undefined,
  });
  if (alRenovar) {
    client.on('tokens', t => {
      if (t.access_token) alRenovar(t.access_token, t.expiry_date ?? null).catch(() => {});
    });
  }
  const gmail = google.gmail({ version: 'v1', auth: client });

  try {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const { data } = await gmail.users.messages.list({
        userId: 'me', q: `newer_than:${dias}d ${CONSULTA_DE_AVISOS}`, maxResults: 100, pageToken,
      });
      ids.push(...(data.messages ?? []).map(m => m.id!).filter(Boolean));
      pageToken = data.nextPageToken ?? undefined;
    } while (pageToken && ids.length < 300);

    const vistos = await yaVistos(ids);
    const nuevos = ids.filter(id => !vistos.has(id)).slice(0, maximo);

    const correos: CorreoDeGmail[] = [];
    for (const id of nuevos) {
      try {
        const { data } = await gmail.users.messages.get({ userId: 'me', id, format: 'full' });
        const headers = data.payload?.headers ?? [];
        const encabezado = (n: string) => headers.find(h => h.name?.toLowerCase() === n)?.value ?? '';
        correos.push({
          id,
          de: encabezado('from'),
          asunto: encabezado('subject'),
          texto: cuerpo(data.payload as Parte | undefined),
          recibido: new Date(Number(data.internalDate ?? Date.now())).toISOString(),
        });
      } catch {
        // Un correo que no se pudo bajar se intenta en la próxima revisión.
      }
    }
    return correos;
  } catch (err) {
    if (/invalid_grant|invalid_token|unauthorized_client/i.test(String((err as Error)?.message ?? err))) {
      throw new PermisoVencido('Google pide volver a conectar el correo.');
    }
    throw err;
  }
}

interface Parte {
  mimeType?: string | null;
  body?: { data?: string | null } | null;
  parts?: Parte[] | null;
}

const decodificar = (data: string) => Buffer.from(data, 'base64url').toString('utf-8');

/**
 * El cuerpo en texto: el text/plain si viene, si no el HTML pasado a texto.
 * Banreservas y Qik mandan solo HTML; el Popular manda los dos.
 */
function cuerpo(parte: Parte | undefined | null): string {
  if (!parte) return '';
  const todas: Parte[] = [];
  const juntar = (p: Parte) => { todas.push(p); (p.parts ?? []).forEach(juntar); };
  juntar(parte);
  const plano = todas.find(p => p.mimeType === 'text/plain' && p.body?.data);
  if (plano) return decodificar(plano.body!.data!);
  const html = todas.find(p => p.mimeType === 'text/html' && p.body?.data);
  if (html) return aTexto(decodificar(html.body!.data!));
  return parte.body?.data ? aTexto(decodificar(parte.body.data)) : '';
}
