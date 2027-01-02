import { NuevaCard } from './types';
import { esUuid } from './uuid';

/**
 * Valida los campos del ciclo y del cupo, compartidos por el alta y la edición.
 *
 * Vive en `lib/` y no adentro de una ruta porque son las mismas seis reglas en
 * cuatro lugares: el alta y la edición de la web, que pasan por `app/api`, y
 * las dos del teléfono, que escriben contra la base sin ruta en el medio.
 * Duplicadas, tarde o temprano una se corrige y las otras no, y el día que eso
 * pase el teléfono va a dejar guardar un día de corte 32.
 */
export type CamposDeCiclo = Partial<Pick<NuevaCard,
  'credit_limit' | 'statement_day' | 'due_day' | 'opening_balance' | 'opening_date' | 'opening_time'
  | 'account_id' | 'alerts'>>;

/** 'HH:MM' de 24 horas, que es como viaja una hora en toda la app. */
export const ES_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export function leerCamposDeCiclo(
  b: Record<string, unknown>,
): { ok: true; campos: CamposDeCiclo } | { ok: false; error: string } {
  const campos: CamposDeCiclo = {};

  // Vaciar el campo tiene que poder deshacerse: null es "sin configurar", y no
  // lo mismo que no mandar la clave, que es "no lo toques".
  if (b.credit_limit !== undefined) {
    if (b.credit_limit === null || b.credit_limit === '') {
      campos.credit_limit = null;
    } else {
      const n = Number(b.credit_limit);
      if (!Number.isFinite(n) || n <= 0) {
        return { ok: false, error: 'El límite tiene que ser mayor que cero.' };
      }
      campos.credit_limit = n;
    }
  }

  for (const clave of ['statement_day', 'due_day'] as const) {
    if (b[clave] === undefined) continue;
    if (b[clave] === null || b[clave] === '') { campos[clave] = null; continue; }
    const n = Number(b[clave]);
    if (!Number.isInteger(n) || n < 1 || n > 31) {
      return {
        ok: false,
        error: clave === 'statement_day'
          ? 'El día de corte tiene que estar entre 1 y 31.'
          : 'El día de pago tiene que estar entre 1 y 31.',
      };
    }
    campos[clave] = n;
  }

  if (b.opening_balance !== undefined) {
    const n = Number(b.opening_balance === '' || b.opening_balance === null ? 0 : b.opening_balance);
    if (!Number.isFinite(n) || n < 0) {
      return { ok: false, error: 'El saldo inicial no puede ser negativo.' };
    }
    campos.opening_balance = n;
  }

  if (b.opening_date !== undefined) {
    if (b.opening_date === null || b.opening_date === '') {
      campos.opening_date = null;
    } else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.opening_date))) {
      return { ok: false, error: 'La fecha del saldo inicial es inválida.' };
    } else {
      campos.opening_date = String(b.opening_date);
    }
  }

  if (b.opening_time !== undefined) {
    if (b.opening_time === null || b.opening_time === '') {
      campos.opening_time = null;
    } else if (!ES_HORA.test(String(b.opening_time))) {
      return { ok: false, error: 'La hora del saldo inicial es inválida.' };
    } else {
      campos.opening_time = String(b.opening_time);
    }
  }

  // De quién es esa cuenta y que sea de banco lo mira la base de la app
  // (`lib/db.ts`): acá no hay con qué saberlo.
  if (b.account_id !== undefined) {
    if (b.account_id === null || b.account_id === '') campos.account_id = null;
    else if (!esUuid(b.account_id)) return { ok: false, error: 'Esa cuenta no existe.' };
    else campos.account_id = b.account_id;
  }

  if (b.alerts !== undefined) campos.alerts = Boolean(b.alerts);

  return { ok: true, campos };
}
