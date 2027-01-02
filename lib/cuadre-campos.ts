/**
 * Lo que entra al cuadre, revisado igual en la web (las rutas de `app/api`) y en
 * el teléfono, que escribe contra la base sin ruta en el medio.
 *
 * De quién es cada cuenta no se mira acá: lo miran `lib/db.ts` y las políticas
 * de la base. Esto frena lo mal escrito con un mensaje que diga qué está mal.
 */
import { esFechaIso } from './extractos-campos';
import { ES_HORA } from './tarjetas-campos';
import { esUuid } from './uuid';

type Resultado<T> = { ok: true } & T | { ok: false; error: string };

/** Más que esto no es la billetera de nadie. */
const MAX_CUENTAS = 50;
/** El tope de la columna, numeric(14,2). */
const MONTO_MAXIMO = 999_999_999_999;
const MAX_NOTA = 200;

const nota = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, MAX_NOTA) : '');

/** Una plata escrita a mano, al centavo. Null si no es un número. */
function monto(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= MONTO_MAXIMO ? Math.round(n * 100) / 100 : null;
}

export interface PedidoDeSaldos {
  fecha: string;
  hora: string | null;
  nota: string;
  saldos: { card_id: string; saldo: number }[];
}

/**
 * Los saldos de varias cuentas mirados en un mismo momento: los que dijo el
 * banco en un cuadre, o con los que se empieza.
 *
 * `hoy` corta las fechas del futuro: un saldo de mañana no lo dijo nadie, y
 * quedaría como "el último" tapando a los de verdad.
 */
export function leerSaldos(b: Record<string, unknown>, hoy: string): Resultado<{ pedido: PedidoDeSaldos }> {
  if (!esFechaIso(b.fecha)) return { ok: false, error: 'La fecha es inválida.' };
  if (b.fecha > hoy) return { ok: false, error: 'Esa fecha todavía no llegó.' };
  const hora = b.hora === undefined || b.hora === null || b.hora === '' ? null : String(b.hora);
  if (hora !== null && !ES_HORA.test(hora)) return { ok: false, error: 'La hora es inválida.' };

  if (!Array.isArray(b.saldos) || b.saldos.length === 0) {
    return { ok: false, error: 'Poné el saldo de al menos una cuenta.' };
  }
  if (b.saldos.length > MAX_CUENTAS) return { ok: false, error: 'Son demasiadas cuentas.' };

  const saldos: PedidoDeSaldos['saldos'] = [];
  for (const s of b.saldos as Record<string, unknown>[]) {
    if (!s || typeof s !== 'object' || !esUuid(s.card_id)) return { ok: false, error: 'Esa cuenta no existe.' };
    const saldo = monto(s.saldo);
    if (saldo === null) return { ok: false, error: 'Hay un saldo que no es un número.' };
    if (saldos.some(x => x.card_id === s.card_id)) return { ok: false, error: 'Hay una cuenta repetida.' };
    saldos.push({ card_id: s.card_id, saldo });
  }
  return { ok: true, pedido: { fecha: b.fecha, hora, nota: nota(b.nota), saldos } };
}

/** Un traspaso nuevo o la corrección de uno, listo para `anotarTraspaso`. */
export interface PedidoDeTraspaso {
  from_card_id: string;
  to_card_id: string;
  amount: number;
  date: string;
  hora: string | null;
  notes: string;
  source: 'manual' | 'email' | 'ai';
  /** El gasto o ingreso que en realidad era esto: se reemplaza. */
  transaction_id?: string;
  /** El que se está corrigiendo. */
  previo?: { clase: 'traspaso' | 'pago'; id: string };
  /** El aviso del correo que queda anotado con él. */
  email_id?: string;
}

export function leerTraspaso(b: Record<string, unknown>): Resultado<{ pedido: PedidoDeTraspaso }> {
  if (!esUuid(b.from_card_id)) return { ok: false, error: TRASPASO_ERRORES.FALTA_ORIGEN };
  if (!esUuid(b.to_card_id)) return { ok: false, error: TRASPASO_ERRORES.FALTA_DESTINO };
  if (b.from_card_id === b.to_card_id) return { ok: false, error: TRASPASO_ERRORES.MISMA_CUENTA };
  const n = monto(b.amount);
  if (n === null || n <= 0) return { ok: false, error: 'El monto tiene que ser mayor que cero.' };
  if (!esFechaIso(b.date)) return { ok: false, error: 'La fecha es inválida.' };

  const pedido: PedidoDeTraspaso = {
    from_card_id: b.from_card_id, to_card_id: b.to_card_id, amount: n, date: b.date,
    // La hora es opcional y nadie la ve si falta: una mal escrita se descarta, igual que en un gasto.
    hora: typeof b.hora === 'string' && ES_HORA.test(b.hora) ? b.hora : null,
    notes: nota(b.notes),
    source: b.source === 'email' || b.source === 'ai' ? b.source : 'manual',
  };
  if (b.transaction_id !== undefined && b.transaction_id !== null) {
    if (!esUuid(b.transaction_id)) return { ok: false, error: TRASPASO_ERRORES.NO_EXISTE };
    pedido.transaction_id = b.transaction_id;
  }
  if (b.previo !== undefined && b.previo !== null) {
    const p = b.previo as Record<string, unknown>;
    if (!esUuid(p.id) || (p.clase !== 'traspaso' && p.clase !== 'pago')) return { ok: false, error: TRASPASO_ERRORES.NO_EXISTE };
    pedido.previo = { clase: p.clase, id: p.id };
  }
  if (b.email_id !== undefined && b.email_id !== null && b.email_id !== '') {
    if (!esUuid(b.email_id)) return { ok: false, error: 'Ese aviso no existe.' };
    pedido.email_id = b.email_id;
  }
  return { ok: true, pedido };
}

/** Lo que contesta la función de la base cuando no puede, dicho para la persona. */
export const TRASPASO_ERRORES = {
  FALTA_ORIGEN: 'Elegí de qué cuenta sale.',
  FALTA_DESTINO: 'Elegí a qué cuenta entra.',
  CUENTA_INVALIDA: 'Una de las dos cuentas no existe.',
  MISMA_CUENTA: 'Las dos son la misma cuenta: la de débito gasta la plata de su cuenta de banco.',
  DATOS_INVALIDOS: 'Falta el monto o la fecha.',
  NO_EXISTE: 'Ese movimiento ya no está.',
  AVISO_YA_RESUELTO: 'Ese aviso ya se había anotado.',
  NO_AUTENTICADO: 'No tenés acceso a esa cuenta.',
} as const;
