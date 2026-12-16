/**
 * Lo que entra a la base desde la pantalla del correo, revisado igual en la
 * web (la ruta) y en el teléfono (que llama a `marcarCorreo` directo). RLS ya
 * impide tocar avisos ajenos; esto impide mandar un estado que no existe o un
 * "anotado" sin el movimiento que lo anotó.
 */
import { esUuid } from './extractos-campos';

export type CambioDeCorreo =
  | { estado: 'descartado' }
  | { estado: 'anotado'; transaction_id: string };

export function leerCambioDeCorreo(b: Record<string, unknown>):
  { ok: true; cambio: CambioDeCorreo } | { ok: false; error: string } {
  if (b.estado === 'descartado') return { ok: true, cambio: { estado: 'descartado' } };
  if (b.estado === 'anotado') {
    if (!esUuid(b.transaction_id)) return { ok: false, error: 'Falta el movimiento que lo anotó.' };
    return { ok: true, cambio: { estado: 'anotado', transaction_id: b.transaction_id } };
  }
  return { ok: false, error: 'Ese cambio no se entiende.' };
}
