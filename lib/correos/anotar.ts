/**
 * Anotar solos los avisos del correo que no dejan dudas. SOLO SERVIDOR: lo
 * llama la revisión del correo, con la sesión o con la service role.
 *
 * Antes cada aviso esperaba que alguien tocara "Anotar". Con veinte avisos por
 * semana eso es otro trámite más, y el saldo queda atrasado hasta que se hace.
 * Ahora el aviso claro se anota apenas llega, con la misma categoría y la misma
 * tarjeta que el formulario hubiera traído puestas (`borradorDelCorreo`), y
 * el resto sigue esperando en la pantalla del correo, como siempre.
 *
 * Se queda esperando, sin anotarse:
 *   - Lo que leyó la IA: puede haber leído mal el monto o la fecha.
 *   - Lo que parece plata entre cuentas propias: no entra ni sale.
 *   - Lo que viene en dólares: el movimiento no guarda la moneda, y anotar
 *     US$50 como RD$50 es peor que no anotarlo.
 *   - Lo que se parece a algo ya anotado (mismo tipo, monto y fecha cercana),
 *     incluido otro aviso de esta misma tanda: el banco a veces manda el mismo
 *     aviso dos veces.
 *
 * Lo que no tiene categoría clara va a "Por asignar": ya pasó y suma al saldo,
 * y se clasifica después.
 *
 * Los logs dicen cuántos, nunca qué.
 */
import type { Db } from '../db';
import {
  createTransaction, cuentaDelCorreo, deleteTransaction, getAllTransactions, getAprendidoDelCorreo,
  getCards, getCategories, marcarCorreo,
} from '../db';
import { sumarDias } from '../tarjetas';
import { POR_ASIGNAR } from '../por-asignar';
import type { Transaction } from '../types';
import { borradorDelCorreo, posibleRepetido, seAnotaSolo, type CorreoGuardado } from './sugerir';

/** Anota los avisos claros de los recién guardados y devuelve los ids de los que anotó. */
export async function anotarSolos(db: Db, nuevos: CorreoGuardado[]): Promise<Set<string>> {
  const hechos = new Set<string>();
  const claros = nuevos.filter(seAnotaSolo);
  if (claros.length === 0) return hechos;

  const cuenta = await cuentaDelCorreo(db);
  if (!cuenta) return hechos;

  const fechas = claros.map(c => c.fecha).sort();
  const [categorias, aprendido, cards, yaAnotados] = await Promise.all([
    getCategories(db, cuenta.id),
    getAprendidoDelCorreo(db),
    getCards(db),
    getAllTransactions(db, {
      startDate: sumarDias(fechas[0], -3), endDate: sumarDias(fechas[fechas.length - 1], 3),
    }),
  ]);
  // Lo que se va anotando se suma a la lista: así el aviso repetido de esta
  // misma tanda se ve como repetido y queda esperando.
  const anotados: Pick<Transaction, 'type' | 'amount' | 'date' | 'description'>[] = [...yaAnotados];

  for (const c of claros) {
    if (posibleRepetido(c, anotados)) continue;
    try {
      const { tipo, borrador } = borradorDelCorreo(c, categorias, aprendido, cards);
      const tx = await createTransaction(db, {
        ledger_id: cuenta.id,
        type: tipo,
        scope: cuenta.type,
        amount: c.centavos / 100,
        category: borrador.category || POR_ASIGNAR,
        subcategory: borrador.category ? (borrador.subcategory || null) : null,
        description: c.descripcion,
        date: c.fecha,
        hora: c.hora,
        source: 'ai',
        card_id: borrador.card_id || null,
      });
      // Si alguien lo confirmó o lo descartó a mano en este mismo momento, gana
      // lo que hizo esa persona: el movimiento recién creado se borra para no
      // dejarlo doble.
      if (!(await marcarCorreo(db, c.id, { estado: 'anotado', transaction_id: tx.id }))) {
        await deleteTransaction(db, tx.id);
        continue;
      }
      anotados.push(tx);
      hechos.add(c.id);
    } catch {
      // Uno que falla queda esperando en la pantalla del correo; los demás siguen.
    }
  }
  return hechos;
}
