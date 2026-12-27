/**
 * Lo criptográfico del conector, en un solo lugar y con Web Crypto.
 *
 * Web Crypto y no `node:crypto` para que corra igual en Node, en el runtime
 * de borde de Vercel y en las pruebas, sin depender de dónde lo despliegue
 * Next. Solo servidor: el secreto nunca sale de acá.
 */

const codificador = new TextEncoder();

export function aBase64Url(bytes: Uint8Array): string {
  let binario = '';
  for (const b of bytes) binario += String.fromCharCode(b);
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function deBase64Url(texto: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(texto)) return null;
  const normal = texto.replace(/-/g, '+').replace(/_/g, '/');
  try {
    const binario = atob(normal + '='.repeat((4 - (normal.length % 4)) % 4));
    return Uint8Array.from(binario, c => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** SHA-256 en base64url: así se guardan los códigos y los tokens de renovación. */
export async function sha256(texto: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', codificador.encode(texto));
  return aBase64Url(new Uint8Array(hash));
}

/** 32 bytes al azar: lo que se le entrega a Claude como código o como token. */
export function alAzar(prefijo: string): string {
  return prefijo + aBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

async function clave(secreto: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw', codificador.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
  );
}

/**
 * Firma un objeto para un uso concreto.
 *
 * El uso entra en lo firmado: un token de acceso no sirve como `client_id` ni
 * como permiso de la pantalla de consentimiento aunque compartan el secreto,
 * porque la firma de uno no valida para otro.
 */
export async function firmar(secreto: string, uso: string, datos: object): Promise<string> {
  const cuerpo = aBase64Url(codificador.encode(JSON.stringify(datos)));
  const firma = await crypto.subtle.sign('HMAC', await clave(secreto), codificador.encode(`${uso}.${cuerpo}`));
  return `${cuerpo}.${aBase64Url(new Uint8Array(firma))}`;
}

/** Lo contrario: el objeto si la firma es buena y para ese uso, o null. */
export async function verificar<T>(secreto: string, uso: string, token: string): Promise<T | null> {
  const partes = token.split('.');
  if (partes.length !== 2) return null;
  const [cuerpo, firmaTexto] = partes;
  const firma = deBase64Url(firmaTexto);
  const bytes = deBase64Url(cuerpo);
  if (!firma || !bytes) return null;
  // `verify` compara en tiempo constante: no deja adivinar la firma por cuánto tarda.
  const ok = await crypto.subtle.verify('HMAC', await clave(secreto), firma, codificador.encode(`${uso}.${cuerpo}`));
  if (!ok) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}
