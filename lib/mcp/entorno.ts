/** La configuración del conector a partir de `process.env` y la petición. Solo servidor. */
import { ConfigOAuth, leerConfig } from './oauth';

export function configDelConector(req: Request): { ok: true; config: ConfigOAuth } | { ok: false; error: string } {
  return leerConfig(process.env, new URL(req.url).origin);
}

/** Respuesta JSON que ningún proxy ni navegador guarda: lleva tokens. */
export function json(cuerpo: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...extra },
  });
}

/** Una referencia corta para el log, que se le puede dictar a quien revise. */
export function registrar(contexto: string, err: unknown): string {
  const ref = Math.random().toString(36).slice(2, 8).toUpperCase();
  // Solo el mensaje: nunca lo que se estaba anotando ni los argumentos.
  console.error(`[${contexto}] error ${ref}:`, err instanceof Error ? err.message : String(err));
  return ref;
}
