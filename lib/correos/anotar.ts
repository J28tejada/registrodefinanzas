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
 * La plata entre cuentas propias —el retiro del cajero, lo que se pasa de un
 * banco a otro— se anota como traspaso: mueve las dos cuentas y no cuenta como
 * gasto ni como ingreso. Si la avisan los dos bancos, el segundo aviso se une al
 * traspaso que ya hay.
 *
 * Se queda esperando, sin anotarse:
 *   - Lo que leyó la IA: puede haber leído mal el monto o la fecha.
 *   - Lo que parece un traspaso pero no se sabe entre cuáles cuentas.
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
  anotarTraspaso, createTransaction, cuentaDelCorreo, deleteTransaction, getAllTransactions, getAprendidoDelCorreo,
  getCards, getCategories, getTraspasos, marcarCorreo, recibidasPorUnir,
} from '../db';
import { sumarDias } from '../tarjetas';
import { POR_ASIGNAR } from '../por-asignar';
import type { Card, Transaction, Traspaso } from '../types';
import {
  borradorDelCorreo, posibleRepetido, seAnotaSolo, seLeyoBien, tipoDeMovimiento, traspasoDelCorreo, traspasoYaAnotado,
  type CorreoGuardado,
} from './sugerir';

/** Anota los avisos claros de los recién guardados y devuelve los ids de los que anotó. */
export async function anotarSolos(db: Db, nuevos: CorreoGuardado[]): Promise<Set<string>> {
  const hechos = new Set<string>();
  const leidos = nuevos.filter(seLeyoBien);
  if (leidos.length === 0) return hechos;

  const fechas = leidos.map(c => c.fecha).sort();
  const desde = sumarDias(fechas[0], -3);
  const hasta = sumarDias(fechas[fechas.length - 1], 3);
  const [cards, yaAnotados] = await Promise.all([
    getCards(db), getAllTransactions(db, { startDate: desde, endDate: hasta }),
  ]);
  // Lo que se va anotando se suma a la lista: así el aviso repetido de esta
  // misma tanda se ve como repetido y queda esperando.
  const anotados: Pick<Transaction, 'type' | 'amount' | 'date' | 'description'>[] = [...yaAnotados];

  // Primero los traspasos: la transferencia que salió de un banco tiene que
  // estar antes de mirar la que llegó al otro.
  const sonTraspaso = leidos.filter(c => traspasoDelCorreo(c, cards) !== null);
  if (sonTraspaso.length > 0) {
    await anotarLosTraspasos(db, sonTraspaso, cards, anotados, { desde, hasta }, hechos);
  }

  const claros = leidos.filter(c => seAnotaSolo(c) && !sonTraspaso.includes(c));
  if (claros.length === 0) return hechos;
  const cuenta = await cuentaDelCorreo(db);
  if (!cuenta) return hechos;
  const [categorias, aprendido] = await Promise.all([getCategories(db, cuenta.id), getAprendidoDelCorreo(db)]);

  for (const c of claros) {
    if (posibleRepetido(c, anotados)) continue;
    try {
      const { borrador } = borradorDelCorreo(c, categorias, aprendido, cards);
      const tx = await createTransaction(db, {
        ledger_id: cuenta.id,
        type: tipoDeMovimiento(c),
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

async function anotarLosTraspasos(
  db: Db, avisos: CorreoGuardado[], cards: Card[],
  anotados: Pick<Transaction, 'type' | 'amount' | 'date' | 'description'>[],
  entre: { desde: string; hasta: string }, hechos: Set<string>,
): Promise<void> {
  const traspasos = await getTraspasos(db, entre);
  for (const c of avisos) {
    const t = traspasoDelCorreo(c, cards);
    if (!t?.seguro || !t.from_card_id || !t.to_card_id) continue;
    // Un gasto igual puede ser este mismo retiro, anotado a mano.
    if (posibleRepetido(c, anotados) || traspasoYaAnotado(c, cards, traspasos)) continue;
    try {
      const r = await anotarTraspaso(db, {
        from_card_id: t.from_card_id, to_card_id: t.to_card_id, amount: c.centavos / 100,
        date: c.fecha, hora: c.hora, notes: c.descripcion, source: 'email', email_id: c.id,
      });
      if (!r.ok) continue;
      traspasos.push({
        clase: r.clase, id: r.id, from_card_id: t.from_card_id, to_card_id: t.to_card_id, amount: c.centavos / 100,
        date: c.fecha, hora: c.hora, notes: c.descripcion, created_at: '',
      });
      hechos.add(c.id);
    } catch {
      // Queda esperando, igual que los otros.
    }
  }

  // Lo que llegó de uno mismo se une al traspaso que lo mandó. También los de
  // revisiones anteriores: el otro banco pudo avisar horas después.
  const { avisos: recibidas, unidos } = await recibidasPorUnir(db, entre);
  const libres: Traspaso[] = traspasos.filter(t => t.clase === 'traspaso' && !unidos.has(t.id));
  for (const c of recibidas) {
    const t = traspasoYaAnotado(c, cards, libres);
    if (!t) continue;
    try {
      if (!(await marcarCorreo(db, c.id, { estado: 'anotado', traspaso_id: t.id }))) continue;
      libres.splice(libres.indexOf(t), 1);
      hechos.add(c.id);
    } catch {
      // Sigue pendiente: se vuelve a mirar en la próxima revisión.
    }
  }
}
