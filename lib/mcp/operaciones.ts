/**
 * `Operaciones` de verdad: las funciones de `lib/db.ts`, con el usuario del
 * token. Corren con la service role (no hay cookie ni sesión de Supabase),
 * igual que el webhook de WhatsApp, así que el recorte por usuario lo hacen
 * esas funciones —que filtran siempre por `userId`— y los chequeos de acceso a
 * la cuenta que se agregan acá donde `lib/db` no los hace.
 */
import {
  createTransaction, Db, getAllLedgersWithStats, getAllTransactions, getCardBalances, getCards,
  getCategories, getLedgerRole, getSettings, getSummary, getTransactionById, updateTransaction,
} from '@/lib/db';
import { hoyEnZona } from '@/lib/format';
import type { UserSettings } from '@/lib/types';
import type { Operaciones } from './herramientas';

export function operacionesDe(db: Db): Operaciones {
  let ajustes: Promise<UserSettings> | null = null;
  const config = () => (ajustes ??= getSettings(db));

  return {
    hoy: async () => hoyEnZona((await config()).timezone),
    moneda: async () => (await config()).currency,
    cuentas: () => getAllLedgersWithStats(db),
    categorias: async ledgerId => {
      // `getCategories` filtra solo por cuenta: con la service role, sin este
      // chequeo bastaría el id de una cuenta ajena para leer sus categorías.
      if (!(await getLedgerRole(db, ledgerId))) return null;
      return getCategories(db, ledgerId);
    },
    tarjetas: incluirArchivadas => getCards(db, incluirArchivadas),
    saldosDeTarjetas: (cards, hoy) => getCardBalances(db, cards, hoy),
    movimientos: filtros => getAllTransactions(db, filtros),
    movimiento: id => getTransactionById(db, id),
    crear: datos => createTransaction(db, datos),
    actualizar: (id, datos) => updateTransaction(db, id, datos),
    resumen: (ledgerId, desde, hasta) => getSummary(db, ledgerId, desde, hasta),
  };
}
