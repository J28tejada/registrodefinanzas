import { SupabaseClient } from '@supabase/supabase-js';
import {
  Budget,
  BudgetProgress,
  Card,
  CardBalance,
  CardDetail,
  CardMonth,
  CardPayment,
  CardWithUsage,
  NuevaCard,
  Category,
  CategoryWithUsage,
  Debt,
  DebtPayment,
  DebtProgress,
  EmailConnection,
  Ledger,
  LedgerInvite,
  LedgerMember,
  LedgerRole,
  LedgerWithStats,
  ShoppingItem,
  ShoppingList,
  ShoppingListDetail,
  ShoppingListWithTotals,
  ShoppingTrip,
  ShoppingTripDetail,
  ShoppingTripItem,
  ShoppingTripWithTotals,
  Summary,
  Transaction,
  TransactionFilters,
  Traspaso,
  llevaSaldo,
  UserSettings,
  DEFAULT_SETTINGS,
} from './types';
import { calcularSaldo, desdeElUltimoCorte, sumarDias, TotalesDeTarjeta } from './tarjetas';
import { esPorAsignar, POR_ASIGNAR } from './por-asignar';
import type {
  Aprendido,
  ClaseDeLinea,
  CodigoDeImportacion,
  ContextoDeExtracto,
  DecisionGuardada,
  LineaPrevia,
  MovimientoCandidato,
  PagoCandidato,
  PedidoDeImportacion,
  ResultadoDeImportacion,
} from './extractos/tipos';
import {
  ERRORES_DE_IMPORTACION, ERROR_AL_DESHACER, ERROR_DE_IMPORTACION_GENERICO, FALTA_MIGRACION,
} from './extractos/textos';
import {
  ConsultaDeContexto, esUuid, leerConsultaDeContexto, leerPedidoDeImportacion,
} from './extractos-campos';
import type { MovimientoDeCorreo } from './correos/leer';
import {
  cuentasMasUsadas, posibleRepetido, tarjetaDelAviso, type CorreoGuardado, type CorreoPorConfirmar,
} from './correos/sugerir';
import { categoriaPara } from './extractos/categorizar';
import type { CambioDeCorreo } from './correos-campos';
import {
  aRevisado, cuentaQueMueve, desdeCuando, esDelCuadre, estadoDe, explicar, historialDe, mediosDeLaCuenta, tieneSaldoPropio,
  type AvisoDelCuadre, type Cuadre, type Momento, type MovimientoDeCuenta, type SaldoGuardado,
} from './cuadre';
import { TRASPASO_ERRORES, type PedidoDeSaldos, type PedidoDeTraspaso } from './cuadre-campos';
import {
  avisoDeCorte, leerPedidoDePase, leerPedidoDeVuelta, planDeCategorias,
  type CategoriaPorCrear, type LugarAnterior, type PedidoDePase, type PedidoDeVuelta, type ResultadoDePase, type ResultadoDeVuelta,
} from './pasar-de-cuenta';
import {
  AJUSTES_DE_PUSH_POR_DEFECTO, type AjustesDePush, type SuscripcionDePush,
} from './notificaciones-campos';

/**
 * Contexto de datos de una petición: cliente de Supabase + dueño de los datos.
 *
 * Todas las funciones de acá lo piden. Con la sesión del usuario, RLS ya filtra
 * por sí sola y el `user_id` es redundante; con la service role (el webhook de
 * WhatsApp) es lo único que separa a un usuario de otro. Por eso se filtra
 * siempre en las dos, sin excepción.
 */
export interface Db {
  supabase: SupabaseClient;
  userId: string;
}

function fallar(contexto: string, error: { message: string } | null): never {
  throw new Error(`${contexto}: ${error?.message ?? 'error desconocido'}`);
}

/**
 * ¿Este error es "esa columna no existe todavía"?
 *
 * Vercel despliega apenas se hace push, pero las migraciones las corre una
 * persona a mano y más tarde. En esa ventana el código nuevo le escribe a una
 * columna que aún no está, y lo que se rompe no es la función nueva sino
 * registrar un gasto: lo más usado de la app. Detectarlo permite reintentar sin
 * ese campo en vez de dejar al usuario sin poder anotar nada.
 *
 * PGRST204 es PostgREST ("no encuentro la columna en el cache de esquema") y
 * 42703 es Postgres (undefined_column).
 */
function faltaLaColumna(error: { code?: string; message?: string } | null, columna: string): boolean {
  if (!error) return false;
  const esFaltante = error.code === 'PGRST204' || error.code === '42703';
  return esFaltante && (error.message ?? '').includes(columna);
}

/**
 * Recorta una consulta a lo que el usuario puede ver: suyo, o de una cuenta que
 * comparte. Es el equivalente en código de la política de RLS.
 *
 * Hace falta porque el webhook de WhatsApp usa la service role, que NO pasa por
 * RLS: ahí, una consulta sin filtro devuelve las filas de todos los usuarios.
 *
 * No es `async` a propósito. El builder de PostgREST es "thenable", así que
 * devolverlo desde una función asíncrona lo ejecuta al resolverse y lo que
 * vuelve es el resultado, no la consulta para seguir encadenando.
 */
/** ¿Esta fila es del usuario o de una cuenta que comparte? */
async function puedoVer(db: Db, fila: { user_id?: unknown; ledger_id?: unknown }): Promise<boolean> {
  if (fila.user_id === db.userId) return true;
  if (!fila.ledger_id) return false;
  return (await misCuentas(db)).includes(fila.ledger_id as string);
}

/**
 * ¿El usuario puede tocar la fila hija? Se decide por su padre, que es quien
 * tiene dueño y cuenta. Devuelve false en vez de lanzar para que la ruta
 * responda 404 y no filtre si el id existe.
 */
async function padreVisible(
  db: Db,
  tabla: string,
  columnaPadre: string,
  id: string,
  cargarPadre: (db: Db, id: string) => Promise<unknown | null>,
): Promise<boolean> {
  const { data } = await db.supabase.from(tabla).select(columnaPadre).eq('id', id).maybeSingle();
  const padre = (data as Record<string, unknown> | null)?.[columnaPadre] as string | undefined;
  return padre ? (await cargarPadre(db, padre)) !== null : false;
}

/** Lo mismo para un presupuesto, que no tiene padre pero sí dueño y cuenta. */
async function budgetVisible(db: Db, id: string): Promise<boolean> {
  const { data } = await db.supabase
    .from('budgets').select('user_id, ledger_id').eq('id', id).maybeSingle();
  return data ? puedoVer(db, data) : false;
}

function soloVisibles<T extends {
  or(f: string): T;
  eq(c: string, v: string): T;
}>(q: T, userId: string, cuentas: string[]): T {
  return cuentas.length === 0
    ? q.eq('user_id', userId)
    : q.or(`user_id.eq.${userId},ledger_id.in.(${cuentas.join(',')})`);
}

// ─── Configuración del usuario ────────────────────────────────────────────────

function rowToSettings(row: Record<string, unknown> | null, userId: string): UserSettings {
  if (!row) return { user_id: userId, ...DEFAULT_SETTINGS };
  return {
    user_id: userId,
    currency: (row.currency as string) || DEFAULT_SETTINGS.currency,
    locale: (row.locale as string) || DEFAULT_SETTINGS.locale,
    timezone: (row.timezone as string) || DEFAULT_SETTINGS.timezone,
  };
}

/** Si el usuario todavía no guardó nada, devuelve los valores por defecto. */
export async function getSettings(db: Db): Promise<UserSettings> {
  const { data, error } = await db.supabase
    .from('user_settings')
    .select('currency, locale, timezone')
    .eq('user_id', db.userId)
    .maybeSingle();
  if (error) fallar('No se pudo leer la configuración', error);
  return rowToSettings(data, db.userId);
}

export async function saveSettings(
  db: Db,
  cambios: Partial<Omit<UserSettings, 'user_id'>>,
): Promise<UserSettings> {
  const actual = await getSettings(db);
  const nuevo = { ...actual, ...cambios };
  const { error } = await db.supabase.from('user_settings').upsert(
    {
      user_id: db.userId,
      currency: nuevo.currency,
      locale: nuevo.locale,
      timezone: nuevo.timezone,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );
  if (error) fallar('No se pudo guardar la configuración', error);
  return nuevo;
}

// ─── Cuentas ──────────────────────────────────────────────────────────────────

function rowToLedger(row: Record<string, unknown>): Ledger {
  return {
    id: row.id as string,
    name: row.name as string,
    color: row.color as Ledger['color'],
    type: row.type as Ledger['type'],
    description: (row.description as string) ?? '',
    created_at: row.created_at as string,
  };
}

/**
 * Las cuentas propias y aquellas donde el usuario fue invitado.
 *
 * No filtra por `user_id`: eso dejaría fuera las compartidas, donde el dueño es
 * otro. El recorte lo hace la membresía, que es lo que RLS también exige.
 */
export async function getAllLedgersWithStats(db: Db): Promise<LedgerWithStats[]> {
  const { data: misMembresias, error: memberError } = await db.supabase
    .from('ledger_members')
    .select('ledger_id, role')
    .eq('user_id', db.userId);
  if (memberError) fallar('No se pudieron leer las cuentas', memberError);

  const ids = (misMembresias ?? []).map(m => m.ledger_id as string);
  if (ids.length === 0) return [];

  const rolePorCuenta = new Map<string, LedgerRole>(
    (misMembresias ?? []).map(m => [m.ledger_id as string, (m.role as LedgerRole) ?? 'member']),
  );

  const [ledgersRes, statsRes, miembrosRes] = await Promise.all([
    db.supabase.from('ledgers').select('*').in('id', ids).order('created_at'),
    db.supabase.rpc('ledger_stats', { p_user: db.userId }),
    db.supabase.from('ledger_members').select('ledger_id').in('ledger_id', ids),
  ]);
  if (ledgersRes.error) fallar('No se pudieron leer las cuentas', ledgersRes.error);
  if (statsRes.error) fallar('No se pudieron calcular los totales de las cuentas', statsRes.error);
  if (miembrosRes.error) fallar('No se pudieron contar los miembros', miembrosRes.error);

  const stats = new Map<string, { tx_count: number; balance: number }>(
    ((statsRes.data ?? []) as Record<string, unknown>[]).map(r => [
      r.ledger_id as string,
      { tx_count: Number(r.tx_count ?? 0), balance: Number(r.balance ?? 0) },
    ]),
  );

  const conteo = new Map<string, number>();
  for (const fila of miembrosRes.data ?? []) {
    const id = fila.ledger_id as string;
    conteo.set(id, (conteo.get(id) ?? 0) + 1);
  }

  return (ledgersRes.data ?? []).map(row => ({
    ...rowToLedger(row),
    transactionCount: stats.get(row.id as string)?.tx_count ?? 0,
    balance: stats.get(row.id as string)?.balance ?? 0,
    role: rolePorCuenta.get(row.id as string) ?? 'member',
    memberCount: conteo.get(row.id as string) ?? 1,
  }));
}

export async function getLedgerById(db: Db, id: string): Promise<Ledger | null> {
  // Sin `.eq('user_id')`: eso escondería las cuentas compartidas, donde el dueño
  // es otro. El recorte lo hace la membresía, comprobada abajo.
  const { data, error } = await db.supabase
    .from('ledgers').select('*').eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la cuenta', error);
  if (!data) return null;

  // Con la sesión del usuario RLS ya filtró, pero con la service role (el
  // webhook de WhatsApp) no filtra nada: sin este chequeo, un número vinculado
  // podría leer la cuenta de cualquiera pasando su id.
  if (data.user_id !== db.userId && !(await getLedgerRole(db, id))) return null;

  return rowToLedger(data);
}

/** El rol del usuario en la cuenta, o null si no tiene acceso. */
export async function getLedgerRole(db: Db, ledgerId: string): Promise<LedgerRole | null> {
  const { data, error } = await db.supabase
    .from('ledger_members')
    .select('role')
    .eq('ledger_id', ledgerId)
    .eq('user_id', db.userId)
    .maybeSingle();
  if (error) fallar('No se pudo verificar el acceso a la cuenta', error);
  return data ? ((data.role as LedgerRole) ?? 'member') : null;
}

export async function createLedger(
  db: Db,
  datos: Omit<Ledger, 'id' | 'created_at'>,
): Promise<Ledger> {
  const { data, error } = await db.supabase
    .from('ledgers')
    .insert({
      user_id: db.userId,
      name: datos.name,
      color: datos.color,
      type: datos.type,
      description: datos.description ?? '',
    })
    .select()
    .single();
  if (error) fallar('No se pudo crear la cuenta', error);

  // Quien la crea queda como dueño. Sin esta fila la cuenta no aparecería:
  // el listado se arma desde las membresías, no desde `ledgers.user_id`.
  const { error: memberError } = await db.supabase
    .from('ledger_members')
    .insert({ ledger_id: data.id, user_id: db.userId, role: 'owner' });
  if (memberError) fallar('No se pudo registrar el dueño de la cuenta', memberError);

  return rowToLedger(data);
}

export async function updateLedger(
  db: Db,
  id: string,
  datos: Partial<Omit<Ledger, 'id' | 'created_at'>>,
): Promise<Ledger | null> {
  const campos: Record<string, unknown> = {};
  if (datos.name !== undefined) campos.name = datos.name;
  if (datos.color !== undefined) campos.color = datos.color;
  if (datos.type !== undefined) campos.type = datos.type;
  if (datos.description !== undefined) campos.description = datos.description;
  if (Object.keys(campos).length === 0) return getLedgerById(db, id);

  const { data, error } = await db.supabase
    .from('ledgers').update(campos).eq('user_id', db.userId).eq('id', id).select().maybeSingle();
  if (error) fallar('No se pudo actualizar la cuenta', error);
  return data ? rowToLedger(data) : null;
}

export async function deleteLedger(db: Db, id: string): Promise<{ ok: boolean; error?: string }> {
  if ((await getLedgerRole(db, id)) !== 'owner') {
    return { ok: false, error: 'Solo el dueño puede eliminar la cuenta.' };
  }

  // Sin filtrar por user_id: si la cuenta está compartida también cuentan los
  // movimientos de la otra persona, que se perderían al borrarla.
  const { count, error: countError } = await db.supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('ledger_id', id);
  if (countError) fallar('No se pudo verificar la cuenta', countError);
  if ((count ?? 0) > 0) {
    return { ok: false, error: `La cuenta tiene ${count} transacciones. Elimínalas primero.` };
  }

  const { error } = await db.supabase
    .from('ledgers').delete().eq('user_id', db.userId).eq('id', id);
  if (error) fallar('No se pudo eliminar la cuenta', error);
  return { ok: true };
}

// ─── Miembros e invitaciones ──────────────────────────────────────────────────

export async function getLedgerMembers(db: Db, ledgerId: string): Promise<LedgerMember[]> {
  const { data, error } = await db.supabase
    .from('ledger_members')
    .select('user_id, ledger_id, role, joined_at, profiles(email, display_name, avatar_url)')
    .eq('ledger_id', ledgerId)
    .order('joined_at');
  if (error) fallar('No se pudieron leer los miembros', error);

  return (data ?? []).map(fila => {
    const perfil = fila.profiles as unknown as
      { email?: string; display_name?: string; avatar_url?: string } | null;
    const email = perfil?.email ?? '';
    return {
      user_id: fila.user_id as string,
      ledger_id: fila.ledger_id as string,
      role: (fila.role as LedgerRole) ?? 'member',
      email,
      name: perfil?.display_name || email.split('@')[0] || 'Sin nombre',
      avatar_url: perfil?.avatar_url ?? null,
      joined_at: fila.joined_at as string,
    };
  }).sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : 0));
}

/** Quita a alguien de la cuenta. Al dueño no se lo puede quitar. */
export async function removeLedgerMember(
  db: Db,
  ledgerId: string,
  targetUserId: string,
): Promise<{ ok: boolean; error?: string }> {
  const miRol = await getLedgerRole(db, ledgerId);
  if (!miRol) return { ok: false, error: 'Sin acceso a esta cuenta.' };

  const esSalidaPropia = targetUserId === db.userId;
  if (miRol !== 'owner' && !esSalidaPropia) {
    return { ok: false, error: 'Solo el dueño puede quitar a otros miembros.' };
  }

  const { data: objetivo, error: lookupError } = await db.supabase
    .from('ledger_members')
    .select('role')
    .eq('ledger_id', ledgerId)
    .eq('user_id', targetUserId)
    .maybeSingle();
  if (lookupError) fallar('No se pudo leer el miembro', lookupError);
  if (!objetivo) return { ok: false, error: 'Esa persona no está en la cuenta.' };
  if (objetivo.role === 'owner') {
    return { ok: false, error: 'No se puede quitar al dueño de la cuenta.' };
  }

  const { error } = await db.supabase
    .from('ledger_members').delete().eq('ledger_id', ledgerId).eq('user_id', targetUserId);
  if (error) fallar('No se pudo quitar al miembro', error);
  return { ok: true };
}

/** Sin 0/O ni 1/I: el código se dicta y se tipea a mano. */
const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generarCodigo(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, b => ALFABETO_CODIGO[b % ALFABETO_CODIGO.length]).join('');
}

/**
 * Crea un código nuevo y borra los anteriores de esa cuenta: así un código que
 * se compartió de más deja de servir en cuanto se genera otro.
 */
export async function createInvite(db: Db, ledgerId: string): Promise<LedgerInvite | { error: string }> {
  if ((await getLedgerRole(db, ledgerId)) !== 'owner') {
    return { error: 'Solo el dueño puede invitar.' };
  }

  const cuenta = await getLedgerById(db, ledgerId);
  if (!cuenta) return { error: 'Cuenta no encontrada.' };

  const { error: delError } = await db.supabase
    .from('ledger_invites').delete().eq('ledger_id', ledgerId);
  if (delError) fallar('No se pudieron limpiar las invitaciones anteriores', delError);

  const expires = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const code = generarCodigo();

  const { error } = await db.supabase.from('ledger_invites').insert({
    code,
    ledger_id: ledgerId,
    created_by: db.userId,
    expires_at: expires,
  });
  if (error) fallar('No se pudo crear la invitación', error);

  return { code, ledger_id: ledgerId, ledger_name: cuenta.name, expires_at: expires };
}

/** A qué cuenta invita un código, sin unirse todavía. */
export async function peekInvite(
  db: Db,
  code: string,
): Promise<{ ledger_name: string; expires_at: string } | null> {
  const { data, error } = await db.supabase.rpc('ver_invitacion', { p_code: code });
  if (error) fallar('No se pudo leer la invitación', error);
  const fila = (data ?? [])[0] as { ledger_name: string; expires_at: string } | undefined;
  return fila ?? null;
}

export async function acceptInvite(
  db: Db,
  code: string,
): Promise<{ ok: true; ledger_id: string; ledger_name: string } | { ok: false; error: string }> {
  const { data, error } = await db.supabase.rpc('aceptar_invitacion', { p_code: code });
  if (error) {
    if (error.message.includes('CODIGO_INVALIDO')) return { ok: false, error: 'Código de invitación inválido.' };
    if (error.message.includes('CODIGO_EXPIRADO')) return { ok: false, error: 'Esta invitación ya expiró. Pedí una nueva.' };
    if (error.message.includes('NO_AUTENTICADO')) return { ok: false, error: 'Tenés que iniciar sesión.' };
    // Cualquier otra cosa es un error nuestro, no del código que ingresó. Sin
    // este log el motivo real queda invisible detrás del mensaje genérico:
    // así se escondió un 42702 por ambigüedad de columna en la función.
    console.error('[invites] fallo inesperado al aceptar:', error);
    return { ok: false, error: 'No se pudo aceptar la invitación.' };
  }
  const fila = (data ?? [])[0] as { ledger_id: string; ledger_name: string } | undefined;
  if (!fila) return { ok: false, error: 'Código de invitación inválido.' };
  return { ok: true, ledger_id: fila.ledger_id, ledger_name: fila.ledger_name };
}

// ─── Movimientos ──────────────────────────────────────────────────────────────

/** Postgres devuelve '14:05:00'; la app usa '14:05'. */
function aHora(valor: unknown): string | null {
  return typeof valor === 'string' && /^\d{2}:\d{2}/.test(valor) ? valor.slice(0, 5) : null;
}

function rowToTransaction(row: Record<string, unknown>): Transaction {
  return {
    id: row.id as string,
    ledger_id: (row.ledger_id as string) ?? null,
    type: row.type as Transaction['type'],
    scope: row.scope as Transaction['scope'],
    amount: Number(row.amount),
    category: row.category as string,
    subcategory: (row.subcategory as string) ?? null,
    description: row.description as string,
    date: row.date as string,
    hora: aHora(row.hora),
    createdAt: row.created_at as string,
    source: ((row.source as string) || 'manual') as Transaction['source'],
    receipt_url: (row.receipt_url as string) ?? null,
    payment_method: (row.payment_method as string) ?? null,
    card_id: (row.card_id as string) ?? null,
    author_id: (row.user_id as string) ?? null,
    author_name: nombreDePerfil(row.profiles),
  };
}

/**
 * El nombre de quien registró, cuando la consulta trajo su perfil.
 *
 * PostgREST devuelve la relación como objeto o como lista de uno según cómo
 * infiera la cardinalidad, así que se contemplan las dos.
 */
function nombreDePerfil(rel: unknown): string | null {
  const perfil = (Array.isArray(rel) ? rel[0] : rel) as
    { preferred_name?: string; display_name?: string; email?: string } | null | undefined;
  if (!perfil) return null;
  return perfil.preferred_name
    || perfil.display_name
    || perfil.email?.split('@')[0]
    || null;
}

/** Ids de las cuentas donde el usuario es dueño o miembro. */
async function misCuentas(db: Db): Promise<string[]> {
  const { data, error } = await db.supabase
    .from('ledger_members').select('ledger_id').eq('user_id', db.userId);
  if (error) fallar('No se pudieron leer las cuentas del usuario', error);
  return (data ?? []).map(m => m.ledger_id as string);
}

export async function getAllTransactions(
  db: Db,
  filters?: TransactionFilters,
): Promise<Transaction[]> {
  let q = db.supabase.from('transactions').select('*');

  if (filters?.ledger_id) {
    // Pidió una cuenta puntual: alcanza con comprobar que tenga acceso.
    if (!(await getLedgerRole(db, filters.ledger_id))) return [];
    q = q.eq('ledger_id', filters.ledger_id);
  } else {
    // Vista global: lo propio más lo que cargaron otros en cuentas compartidas.
    // Sin esto, con la service role (que salta RLS) se verían movimientos ajenos.
    const cuentas = await misCuentas(db);
    q = cuentas.length > 0
      ? q.or(`user_id.eq.${db.userId},ledger_id.in.(${cuentas.join(',')})`)
      : q.eq('user_id', db.userId);
  }
  if (filters?.type) q = q.eq('type', filters.type);
  if (filters?.scope) q = q.eq('scope', filters.scope);
  if (filters?.category) q = q.eq('category', filters.category);
  if (filters?.card_id) q = q.eq('card_id', filters.card_id);
  if (filters?.card_ids) q = q.in('card_id', filters.card_ids);
  if (filters?.startDate) q = q.gte('date', filters.startDate);
  if (filters?.endDate) q = q.lte('date', filters.endDate);
  if (filters?.search) {
    const patron = `%${filters.search.replace(/[%,()]/g, '')}%`;
    q = q.or(`description.ilike.${patron},category.ilike.${patron}`);
  }
  if (filters?.limit) q = q.limit(filters.limit);

  const { data, error } = await q.order('date', { ascending: false }).order('created_at', { ascending: false });
  if (error) fallar('No se pudieron leer los movimientos', error);

  const movimientos = (data ?? []).map(rowToTransaction);
  await ponerleNombreAlAutor(db, movimientos);
  return movimientos;
}

/**
 * Completa `author_name` en una tanda de movimientos.
 *
 * Va en una consulta aparte y no como join porque `transactions.user_id`
 * referencia `auth.users`, no `profiles`: sin una FK entre esas dos tablas,
 * PostgREST no sabe relacionarlas. Una consulta por tanda, no por fila.
 */
async function ponerleNombreAlAutor(db: Db, movimientos: Transaction[]): Promise<void> {
  const ids = [...new Set(movimientos.map(m => m.author_id).filter(Boolean))] as string[];
  if (ids.length === 0) return;

  const { data, error } = await db.supabase
    .from('profiles').select('id, preferred_name, display_name, email').in('id', ids);
  // Quedarse sin el nombre no puede tumbar la lista de movimientos.
  if (error) return;

  const nombres = new Map<string, string | null>(
    (data ?? []).map(p => [p.id as string, nombreDePerfil(p)]),
  );
  for (const m of movimientos) {
    if (m.author_id) m.author_name = nombres.get(m.author_id) ?? null;
  }
}

/**
 * Un movimiento es alcanzable si es propio o si vive en una cuenta compartida
 * del usuario. Lo segundo es lo que permite corregir lo que cargó la pareja.
 */
async function puedeTocarMovimiento(db: Db, tx: Transaction | null): Promise<boolean> {
  if (!tx) return false;
  if (!tx.ledger_id) return true; // sin cuenta solo lo ve su dueño, y RLS ya filtró
  return (await getLedgerRole(db, tx.ledger_id)) !== null;
}

export async function getTransactionById(db: Db, id: string): Promise<Transaction | null> {
  const { data, error } = await db.supabase
    .from('transactions').select('*').eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer el movimiento', error);
  if (!data) return null;

  const tx = rowToTransaction(data);
  // Con la service role RLS no filtra: el chequeo de acceso va acá.
  if (data.user_id !== db.userId && !(await puedeTocarMovimiento(db, tx))) return null;
  return tx;
}

export async function createTransaction(
  db: Db,
  datos: Omit<Transaction, 'id' | 'createdAt'>,
): Promise<Transaction> {
  // Con la service role RLS no valida nada: sin esto, el webhook podría anotar
  // un gasto en la cuenta de otra persona.
  if (datos.ledger_id && !(await getLedgerRole(db, datos.ledger_id))) {
    throw new Error('No tenés acceso a esa cuenta');
  }

  const fila: Record<string, unknown> = {
    user_id: db.userId,
    ledger_id: datos.ledger_id ?? null,
    type: datos.type,
    scope: datos.scope,
    amount: datos.amount,
    category: datos.category,
    subcategory: datos.subcategory ?? null,
    description: datos.description,
    date: datos.date,
    source: datos.source ?? 'manual',
    receipt_url: datos.receipt_url ?? null,
    payment_method: datos.payment_method ?? null,
    card_id: datos.card_id ?? null,
  };
  // Solo si la hay: así lo que se anota sin hora no depende de la migración 0026.
  if (datos.hora) fila.hora = datos.hora;

  let { data, error } = await db.supabase.from('transactions').insert(fila).select().single();

  // Sin la migración 0026 la columna no existe: la hora se pierde, el movimiento no.
  if (faltaLaColumna(error, 'hora')) {
    delete fila.hora;
    ({ data, error } = await db.supabase.from('transactions').insert(fila).select().single());
  }

  // Sin la migración de tarjetas corrida, `card_id` no existe. Anotar el gasto
  // importa mucho más que enlazarlo con la tarjeta: se guarda igual, y el medio
  // de pago queda en `payment_method`, que sí está desde el principio.
  if (faltaLaColumna(error, 'card_id')) {
    delete fila.card_id;
    ({ data, error } = await db.supabase.from('transactions').insert(fila).select().single());
  }

  // Igual con la subcategoría: anotar el gasto importa más que su detalle.
  if (faltaLaColumna(error, 'subcategory')) {
    delete fila.subcategory;
    ({ data, error } = await db.supabase.from('transactions').insert(fila).select().single());
  }

  if (error) fallar('No se pudo guardar el movimiento', error);
  return rowToTransaction(data);
}

export async function updateTransaction(
  db: Db,
  id: string,
  datos: Partial<Omit<Transaction, 'id' | 'createdAt'>>,
): Promise<Transaction | null> {
  const campos: Record<string, unknown> = {};
  for (const clave of ['ledger_id', 'type', 'scope', 'amount', 'category', 'subcategory', 'description', 'date', 'source', 'receipt_url', 'payment_method', 'card_id', 'hora'] as const) {
    if (datos[clave] !== undefined) campos[clave] = datos[clave];
  }
  if (Object.keys(campos).length === 0) return getTransactionById(db, id);

  // getTransactionById ya valida el acceso, incluso con la service role.
  const actual = await getTransactionById(db, id);
  if (!actual) return null;

  // Mover un movimiento a otra cuenta exige acceso también al destino.
  if (datos.ledger_id !== undefined && datos.ledger_id !== null) {
    if (!(await getLedgerRole(db, datos.ledger_id))) return null;
  }

  const guardar = async () => {
    const { data, error } = await db.supabase
      .from('transactions').update(campos).eq('id', id).select().maybeSingle();
    if (error) fallar('No se pudo actualizar el movimiento', error);
    return data ? rowToTransaction(data) : null;
  };
  if (!datos.ledger_id || datos.ledger_id === actual.ledger_id) return guardar();

  // Cambia de cuenta: la categoría va con él y, si allá no existe, se crea. Es
  // la misma regla que `pasarDeCuenta`, para que dé igual por dónde se pase.
  const destino = await getLedgerById(db, datos.ledger_id);
  if (!destino) return null;
  const queda = {
    type: datos.type ?? actual.type,
    ledger_id: actual.ledger_id,
    category: datos.category ?? actual.category,
    // La subcategoría es de su categoría: si vino otra sin decir cuál, ninguna.
    subcategory: datos.subcategory !== undefined ? datos.subcategory
      : (datos.category ?? actual.category) === actual.category ? actual.subcategory : null,
  };
  const { lugares: [lugar], porCrear } = planDeCategorias(
    [queda], {}, ...await categoriasParaPasar(db, destino.id, [actual.ledger_id]));
  Object.assign(campos, lugar, { scope: destino.type });
  return conCategoriasNuevas(db, destino.id, porCrear, async () => {
    const tx = await guardar();
    return { resultado: tx, sirvio: tx !== null };
  }).then(r => r.resultado);
}

/**
 * Cuántos ids van en una consulta. Viajan en la dirección, y con unos cientos
 * de uuid el servidor la rechaza por larga.
 */
const IDS_POR_CONSULTA = 100;

function enTandas<T>(lista: T[]): T[][] {
  const tandas: T[][] = [];
  for (let i = 0; i < lista.length; i += IDS_POR_CONSULTA) tandas.push(lista.slice(i, i + IDS_POR_CONSULTA));
  return tandas;
}

/**
 * De estos ids, los movimientos que el usuario puede cambiar: los de sus
 * cuentas, y los suyos sin cuenta. Los demás no vienen, sin decir por qué.
 */
async function movimientosPorId(db: Db, ids: string[], cuentas: Set<string>): Promise<Transaction[]> {
  const paginas = await Promise.all(enTandas(ids).map(tanda =>
    db.supabase.from('transactions').select('*').in('id', tanda)));
  return paginas.flatMap(({ data, error }) => {
    if (error) fallar('No se pudieron leer los movimientos', error);
    return ((data ?? []) as Record<string, unknown>[]).map(rowToTransaction);
  }).filter(m => (m.ledger_id ? cuentas.has(m.ledger_id) : m.author_id === db.userId));
}

/** Un mismo cambio para varios movimientos. */
interface CambioDeLugar {
  campos: Record<string, unknown>;
  ids: string[];
}

/** Junta los que quedan igual, para cambiarlos de una vez y no de a uno. */
function agruparPorCambio(cambios: { id: string; campos: Record<string, unknown> }[]): CambioDeLugar[] {
  const grupos = new Map<string, CambioDeLugar>();
  for (const { id, campos } of cambios) {
    const clave = JSON.stringify(campos);
    const grupo = grupos.get(clave);
    if (grupo) grupo.ids.push(id);
    else grupos.set(clave, { campos, ids: [id] });
  }
  return [...grupos.values()];
}

/**
 * Aplica los cambios tanda por tanda y devuelve los ids que sí cambiaron.
 *
 * Si una tanda falla se corta ahí. Lo ya cambiado no se deshace solo: cada
 * tanda deja a sus movimientos enteros en una cuenta o en la otra, nunca a
 * medias, y quien llama le dice a la persona cuántos faltaron. Solo si no
 * cambió ninguno el fallo sube tal cual.
 */
async function cambiarDeLugar(db: Db, cambios: CambioDeLugar[], soloEn?: string): Promise<Set<string>> {
  const hechos = new Set<string>();
  for (const { campos, ids } of cambios) {
    for (const tanda of enTandas(ids)) {
      let q = db.supabase.from('transactions').update(campos).in('id', tanda);
      if (soloEn) q = q.eq('ledger_id', soloEn);
      const { data, error } = await q.select('id');
      if (error) {
        if (hechos.size === 0) fallar('No se pudieron cambiar de cuenta', error);
        return hechos;
      }
      for (const f of (data ?? []) as { id: string }[]) hechos.add(f.id);
    }
  }
  return hechos;
}

/** Las categorías de la cuenta a donde van y las de las cuentas de donde salen. */
async function categoriasParaPasar(
  db: Db, destino: string, origenes: (string | null | undefined)[],
): Promise<[Category[], Category[]]> {
  const ids = [...new Set(origenes.filter((o): o is string => !!o && o !== destino))];
  const [delDestino, ...delOrigen] = await Promise.all([destino, ...ids].map(id => getCategories(db, id)));
  return [delDestino, delOrigen.flat()];
}

/**
 * Crea las categorías que faltan, hace el trabajo y, si no sirvió, las saca.
 *
 * Van antes que los movimientos y no después: al revés, un corte en el medio
 * dejaría movimientos con una categoría que no existe, que no entra en ningún
 * presupuesto ni se puede elegir. Así, lo peor que puede quedar es una categoría
 * vacía, y también eso se deshace: se sacan las que nadie llegó a usar.
 */
async function conCategoriasNuevas<T>(
  db: Db, cuentaId: string, porCrear: CategoriaPorCrear[],
  trabajo: () => Promise<{ resultado: T; sirvio: boolean }>,
): Promise<{ resultado: T; creadas: Category[] }> {
  const creadas: Category[] = [];
  const quitarSobrantes = async () => {
    // Limpiar no puede tapar lo que pasó: si falla, queda una categoría vacía.
    const quitadas = await quitarCategoriasSinUso(db, cuentaId, creadas.map(c => c.id)).catch((): string[] => []);
    return creadas.filter(c => !quitadas.includes(c.id));
  };

  try {
    // De la que inventó el plan a la que quedó en la base.
    const deVerdad = new Map<string, string>();
    for (const nueva of porCrear) {
      const parent_id = nueva.parent_id ? deVerdad.get(nueva.parent_id) ?? nueva.parent_id : null;
      const { type, name, icon, color } = nueva;
      const res = await createCategory(db, { ledger_id: cuentaId, type, name, icon, color, parent_id });
      if (!('error' in res)) {
        creadas.push(res);
        deVerdad.set(nueva.id, res.id);
        continue;
      }
      // Ya está: la creó mientras tanto otra persona de la cuenta, u otra
      // pantalla. Sirve esa, que además no es nuestra para sacarla después.
      const ya = (await getCategories(db, cuentaId))
        .find(c => c.type === type && c.name === name && (c.parent_id ?? null) === parent_id);
      if (!ya) throw new Error(res.error);
      deVerdad.set(nueva.id, ya.id);
    }
    const { resultado, sirvio } = await trabajo();
    return { resultado, creadas: sirvio ? creadas : await quitarSobrantes() };
  } catch (err) {
    await quitarSobrantes();
    throw err;
  }
}

/**
 * Saca, de estas categorías, las que no usa nadie: ni un movimiento, ni un
 * presupuesto, ni una subcategoría que no esté también en la lista. Devuelve
 * los ids de las que sacó.
 */
async function quitarCategoriasSinUso(db: Db, cuentaId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const todas = await getCategories(db, cuentaId);
  const candidatas = todas.filter(c => ids.includes(c.id) && c.origen === 'usuario');
  const quitadas: string[] = [];

  // Las subcategorías primero: borrar una principal se las lleva por la FK, con
  // las que haya agregado otra persona incluidas.
  for (const c of [...candidatas.filter(x => x.parent_id), ...candidatas.filter(x => !x.parent_id)]) {
    if (!c.parent_id) {
      if (todas.some(h => h.parent_id === c.id && !quitadas.includes(h.id))) continue;
      const { data, error } = await db.supabase
        .from('budgets').select('id').eq('ledger_id', cuentaId).eq('category', c.name).limit(1);
      if (error) fallar('No se pudo verificar el presupuesto de la categoría', error);
      if ((data ?? []).length > 0) continue;
    }
    if ((await deleteCategory(db, c.id)).ok) quitadas.push(c.id);
  }
  return quitadas;
}

/**
 * Pasa movimientos ya anotados a otra cuenta del usuario.
 *
 * Es el mismo movimiento con la misma categoría: cambia de cuenta y de ámbito
 * (lo decide la cuenta). Si la categoría no existe allá se crea, salvo que se
 * haya elegido otra para todos. La fecha, la hora, el monto, el tipo, la
 * tarjeta, la descripción y el origen no se tocan, así que el aviso del correo
 * o la línea del banco que lo anotó lo sigue reconociendo. Los saldos, el mes y
 * los presupuestos de las dos cuentas se calculan de los movimientos: no hay
 * nada más que actualizar.
 *
 * Primero se revisa todo y después se escribe: si un movimiento ya no está, o
 * la categoría elegida no existe allá, no se pasa ninguno.
 *
 * El acceso se comprueba acá y también en RLS: el teléfono llama directo, y con
 * la service role RLS no filtra.
 */
export async function pasarDeCuenta(
  db: Db, pedido: PedidoDePase,
): Promise<({ ok: true } & ResultadoDePase) | { ok: false; error: string }> {
  const leido = leerPedidoDePase(pedido as unknown as Record<string, unknown>);
  if (!leido.ok) return leido;
  const { ids, ledger_id, categorias } = leido.pedido;

  const cuentas = new Set(await misCuentas(db));
  const destino = cuentas.has(ledger_id) ? await getLedgerById(db, ledger_id) : null;
  if (!destino) return { ok: false, error: 'No tenés acceso a esa cuenta.' };

  const movimientos = await movimientosPorId(db, ids, cuentas);
  if (movimientos.length !== ids.length) {
    return { ok: false, error: 'Algunos de esos movimientos ya no están. Recargá la lista y elegilos de nuevo.' };
  }
  const aPasar = movimientos.filter(m => m.ledger_id !== destino.id);
  if (aPasar.length === 0) return { ok: false, error: `Ya están en ${destino.name}.` };

  // En una cuenta compartida hay movimientos de otra persona. Llevárselos a una
  // cuenta donde ella no está se los sacaría de la vista sin avisarle.
  const autores = [...new Set(aPasar.map(m => m.author_id).filter(a => a && a !== db.userId))] as string[];
  if (autores.length > 0) {
    const { data, error } = await db.supabase
      .from('ledger_members').select('user_id').eq('ledger_id', destino.id).in('user_id', autores);
    if (error) fallar('No se pudo verificar el acceso a la cuenta', error);
    if (new Set((data ?? []).map(m => m.user_id as string)).size < autores.length) {
      return { ok: false, error: `Hay movimientos que anotó otra persona y que no podría ver en ${destino.name}. Sacalos de la selección.` };
    }
  }

  const { lugares, porCrear } = planDeCategorias(
    aPasar, categorias, ...await categoriasParaPasar(db, destino.id, aPasar.map(m => m.ledger_id)));
  const cambios: { id: string; campos: { ledger_id: string; scope: string; category: string; subcategory: string | null } }[] = [];
  for (const [i, m] of aPasar.entries()) {
    const lugar = lugares[i];
    if (!lugar) return { ok: false, error: `Esa categoría no existe en ${destino.name}. Elegí otra.` };
    cambios.push({ id: m.id, campos: { ledger_id: destino.id, scope: destino.type, ...lugar } });
  }

  const { resultado: hechos, creadas } = await conCategoriasNuevas(db, destino.id, porCrear, async () => {
    const pasados = await cambiarDeLugar(db, agruparPorCambio(cambios));
    // Cortado por la mitad, algunas pueden haber quedado sin ningún movimiento.
    return { resultado: pasados, sirvio: pasados.size === cambios.length };
  });
  return {
    ok: true,
    pasados: hechos.size,
    creadas: creadas.map(({ id, name, parent_id }) => ({ id, name, parent_id })),
    porAsignar: cambios.filter(c => hechos.has(c.id) && esPorAsignar(c.campos.category)).length,
    anteriores: aPasar.filter(m => hechos.has(m.id)).map(m => ({
      id: m.id, ledger_id: m.ledger_id, category: m.category, subcategory: m.subcategory ?? null,
    } satisfies LugarAnterior)),
    aviso: hechos.size < aPasar.length ? avisoDeCorte(hechos.size, aPasar.length) : '',
  };
}

/**
 * Deshace un pase: cada movimiento vuelve a su cuenta con la categoría que tenía,
 * y las categorías que el pase creó se sacan si nadie más las usó.
 *
 * Solo los que siguen en la cuenta a la que se pasaron: uno que después se
 * borró o se llevó a otra parte ya lo decidió alguien, y no se pisa.
 */
export async function devolverDeCuenta(
  db: Db, pedido: PedidoDeVuelta,
): Promise<({ ok: true } & ResultadoDeVuelta) | { ok: false; error: string }> {
  const leido = leerPedidoDeVuelta(pedido as unknown as Record<string, unknown>);
  if (!leido.ok) return leido;
  const { ledger_id, anteriores, creadas = [] } = leido.pedido;

  const cuentas = new Set(await misCuentas(db));
  if (!cuentas.has(ledger_id) || anteriores.some(a => a.ledger_id !== null && !cuentas.has(a.ledger_id))) {
    return { ok: false, error: 'No tenés acceso a esa cuenta.' };
  }

  const ids = [...new Set(anteriores.map(a => a.ledger_id).filter(Boolean))] as string[];
  const { data: filas, error } = await db.supabase.from('ledgers').select('id, type').in('id', ids);
  if (error) fallar('No se pudieron leer las cuentas', error);
  const ambito = new Map((filas ?? []).map(f => [f.id as string, f.type as string]));

  const enSuLugar = (await movimientosPorId(db, anteriores.map(a => a.id), cuentas))
    .filter(m => m.ledger_id === ledger_id);
  const siguen = new Map(enSuLugar.map(m => [m.id, m]));
  const cambios = anteriores.flatMap(a => {
    const m = siguen.get(a.id);
    if (!m) return [];
    return [{
      id: a.id,
      campos: {
        ledger_id: a.ledger_id,
        scope: (a.ledger_id && ambito.get(a.ledger_id)) || m.scope,
        category: a.category,
        subcategory: a.subcategory,
      },
    }];
  });
  if (cambios.length === 0) return { ok: false, error: 'Esos movimientos ya no están en esa cuenta.' };

  const hechos = await cambiarDeLugar(db, agruparPorCambio(cambios), ledger_id);
  // Los movimientos ya volvieron, que es lo que se pidió: si esto falla, lo que
  // queda es una categoría vacía y no un error.
  const quitadas = await quitarCategoriasSinUso(db, ledger_id, creadas).catch((): string[] => []);
  return {
    ok: true,
    devueltos: hechos.size,
    categoriasQuitadas: quitadas.length,
    aviso: hechos.size < cambios.length ? avisoDeCorte(hechos.size, cambios.length) : '',
  };
}

export async function deleteTransaction(db: Db, id: string): Promise<boolean> {
  // Valida el acceso antes de borrar: propio, o de una cuenta compartida.
  if (!(await getTransactionById(db, id))) return false;

  const { data, error } = await db.supabase
    .from('transactions').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar el movimiento', error);
  return (data ?? []).length > 0;
}

export async function getSummary(
  db: Db,
  ledgerId?: string,
  startDate?: string,
  endDate?: string,
): Promise<Summary> {
  const { data, error } = await db.supabase.rpc('summary_by_category', {
    p_user: db.userId,
    p_ledger: ledgerId ?? null,
    p_start: startDate ?? null,
    p_end: endDate ?? null,
  });
  if (error) fallar('No se pudo calcular el resumen', error);

  const byCategory = ((data ?? []) as Record<string, unknown>[]).map(r => ({
    category: r.category as string,
    type: r.type as 'income' | 'expense',
    total: Number(r.total ?? 0),
    count: Number(r.tx_count ?? 0),
  }));

  const totalIncome = byCategory.filter(c => c.type === 'income').reduce((s, c) => s + c.total, 0);
  const totalExpenses = byCategory.filter(c => c.type === 'expense').reduce((s, c) => s + c.total, 0);

  return {
    totalIncome,
    totalExpenses,
    totalBalance: totalIncome - totalExpenses,
    byCategory,
  };
}

// ─── Categorías ───────────────────────────────────────────────────────────────

function rowToCategory(row: Record<string, unknown>): Category {
  return {
    id: row.id as string,
    ledger_id: row.ledger_id as string,
    name: row.name as string,
    type: row.type as Category['type'],
    origen: (row.origen as Category['origen']) ?? 'usuario',
    // Sin la migración de subcategorías corrida la columna no existe: todas se
    // leen como principales, que es exactamente lo que eran.
    parent_id: (row.parent_id as string) ?? null,
    // Sin la migración del ícono corrida las columnas no existen: la categoría
    // se lee igual y se dibuja con el genérico.
    icon: (row.icon as string) ?? null,
    color: (row.color as string) ?? null,
    created_at: row.created_at as string,
  };
}

/**
 * Las categorías de una cuenta.
 *
 * Colgaban del usuario y se separaban por ámbito, así que dos cuentas
 * personales veían la misma lista y una categoría del hogar aparecía también en
 * la personal. Ahora son de la cuenta: en una compartida, la lista es una sola
 * para sus miembros.
 */
export async function getCategories(
  db: Db,
  ledgerId: string,
  filtros?: { type?: Category['type'] },
): Promise<Category[]> {
  let q = db.supabase.from('categories').select('*').eq('ledger_id', ledgerId);
  if (filtros?.type) q = q.eq('type', filtros.type);

  const { data, error } = await q.order('name');
  if (error) fallar('No se pudieron leer las categorías', error);
  return (data ?? []).map(rowToCategory);
}

/** Igual, pero contando en cuántos movimientos de esa cuenta se usa cada una. */
export async function getCategoriesWithUsage(db: Db, ledgerId: string): Promise<CategoryWithUsage[]> {
  // El acceso se comprueba acá: con la service role RLS no filtra, y sin esto
  // bastaría pasar el id de una cuenta ajena.
  if (!(await getLedgerRole(db, ledgerId))) return [];

  const [cats, movs] = await Promise.all([
    getCategories(db, ledgerId),
    db.supabase.from('transactions').select('category, type').eq('ledger_id', ledgerId),
  ]);
  if (movs.error) fallar('No se pudieron contar los usos', movs.error);

  const clave = (tipo: string, nombre: string) => `${tipo}|${nombre.toLowerCase()}`;

  const conteo = new Map<string, number>();
  for (const m of movs.data ?? []) {
    const k = clave(m.type as string, (m.category as string) ?? '');
    conteo.set(k, (conteo.get(k) ?? 0) + 1);
  }

  return cats.map(c => ({ ...c, usos: conteo.get(clave(c.type, c.name)) ?? 0 }));
}

/**
 * "Por asignar" es de la app (`lib/por-asignar.ts`): una categoría propia con
 * ese nombre haría que sus movimientos se vieran como pendientes y que asignar
 * uno no se distinguiera de dejarlo como estaba.
 */
const NOMBRE_RESERVADO = `"${POR_ASIGNAR}" ya lo usa la app para lo que falta asignar. Elegí otro nombre.`;

export async function createCategory(
  db: Db,
  datos: {
    ledger_id: string; name: string; type: Category['type'];
    icon?: string | null; color?: string | null; parent_id?: string | null;
  },
): Promise<Category | { error: string }> {
  const name = datos.name.trim();
  if (!name) return { error: 'El nombre no puede estar vacío.' };
  if (name.length > 40) return { error: 'El nombre es demasiado largo.' };
  if (esPorAsignar(name)) return { error: NOMBRE_RESERVADO };
  if (!(await getLedgerRole(db, datos.ledger_id))) {
    return { error: 'No tenés acceso a esa cuenta.' };
  }

  const fila: Record<string, unknown> = {
    user_id: db.userId, ledger_id: datos.ledger_id, name, type: datos.type,
    icon: datos.icon ?? null, color: datos.color ?? null,
    parent_id: datos.parent_id ?? null,
  };

  let { data, error } = await db.supabase.from('categories').insert(fila).select().single();

  // Sin la migración del ícono corrida esas dos columnas no existen. Poder
  // crear la categoría importa más que su dibujo: se guarda sin él.
  if (faltaLaColumna(error, 'icon') || faltaLaColumna(error, 'color')) {
    delete fila.icon;
    delete fila.color;
    ({ data, error } = await db.supabase.from('categories').insert(fila).select().single());
  }
  if (faltaLaColumna(error, 'parent_id')) {
    delete fila.parent_id;
    ({ data, error } = await db.supabase.from('categories').insert(fila).select().single());
  }

  // 23505: ya existe una igual en esta cuenta. Es lo esperable, no un fallo.
  if (error?.code === '23505') return { error: 'Esta cuenta ya tiene una categoría con ese nombre.' };
  if (error) fallar('No se pudo crear la categoría', error);
  return rowToCategory(data);
}

/** Lee una categoría verificando que el usuario tenga acceso a su cuenta. */
async function leerCategoria(db: Db, id: string) {
  const { data, error } = await db.supabase
    .from('categories').select('*').eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la categoría', error);
  if (!data) return null;
  return (await getLedgerRole(db, data.ledger_id as string)) ? data : null;
}

/**
 * Cambia nombre, ícono o color, y arrastra lo anotado con el nombre viejo.
 *
 * `transactions.category` guarda el texto, no una referencia. Si solo se
 * cambiara la fila de `categories`, los movimientos anteriores quedarían con un
 * nombre que ya no existe: desaparecerían de los totales por categoría y de su
 * presupuesto, sin que nada avise.
 *
 * El arrastre se limita a SU cuenta: otra cuenta puede tener una categoría con
 * el mismo nombre y no tiene por qué cambiar.
 *
 * El ícono y el color no arrastran nada: no están copiados en ningún lado, se
 * leen de acá cada vez que se dibuja la categoría.
 */
export async function updateCategory(
  db: Db,
  id: string,
  cambios: { name?: string; icon?: string | null; color?: string | null },
): Promise<Category | { error: string }> {
  const actual = await leerCategoria(db, id);
  if (!actual) return { error: 'Esa categoría no existe.' };

  const anterior = actual.name as string;
  const cuenta = actual.ledger_id as string;

  const campos: Record<string, unknown> = {};
  if (cambios.name !== undefined) {
    const name = cambios.name.trim();
    if (!name) return { error: 'El nombre no puede estar vacío.' };
    if (name.length > 40) return { error: 'El nombre es demasiado largo.' };
    if (esPorAsignar(name)) return { error: NOMBRE_RESERVADO };
    if (name !== anterior) campos.name = name;
  }
  // `null` es una elección —"sin ícono"—, distinta de no mandar la clave.
  if (cambios.icon !== undefined) campos.icon = cambios.icon;
  if (cambios.color !== undefined) campos.color = cambios.color;

  if (Object.keys(campos).length === 0) return rowToCategory(actual);

  let { data, error } = await db.supabase
    .from('categories').update(campos).eq('id', id).select().single();

  // Sin la migración del ícono corrida se guarda al menos el nombre.
  if (faltaLaColumna(error, 'icon') || faltaLaColumna(error, 'color')) {
    delete campos.icon;
    delete campos.color;
    if (Object.keys(campos).length === 0) return rowToCategory(actual);
    ({ data, error } = await db.supabase
      .from('categories').update(campos).eq('id', id).select().single());
  }

  if (error?.code === '23505') return { error: 'Esta cuenta ya tiene una categoría con ese nombre.' };
  if (error) fallar('No se pudo actualizar la categoría', error);

  const nombreNuevo = campos.name as string | undefined;
  if (!nombreNuevo) return rowToCategory(data);

  const padreId = (actual.parent_id as string) ?? null;

  // El arrastre va después de que el renombre salió bien: si fallara antes,
  // quedarían movimientos apuntando a un nombre que no llegó a existir.
  if (padreId) {
    // Es una subcategoría: lo que se arrastra es `subcategory`, y solo dentro de
    // su propia categoría. "Otros" puede existir bajo dos padres distintos, y
    // renombrar uno no tiene por qué tocar al otro.
    const padre = await db.supabase
      .from('categories').select('name').eq('id', padreId).maybeSingle();
    const { error: errSub } = await db.supabase
      .from('transactions')
      .update({ subcategory: nombreNuevo })
      .eq('ledger_id', cuenta)
      .eq('category', (padre.data?.name as string) ?? '')
      .eq('subcategory', anterior)
      .eq('type', actual.type);
    // Sin la migración de subcategorías corrida no hay nada que arrastrar.
    if (errSub && !faltaLaColumna(errSub, 'subcategory')) {
      fallar('Se renombró la subcategoría pero no sus movimientos', errSub);
    }
    return rowToCategory(data);
  }

  const { error: errMovs } = await db.supabase
    .from('transactions')
    .update({ category: nombreNuevo })
    .eq('ledger_id', cuenta)
    .eq('category', anterior)
    .eq('type', actual.type);
  if (errMovs) fallar('Se renombró la categoría pero no sus movimientos', errMovs);

  // Los presupuestos también la referencian por nombre.
  const { error: errPres } = await db.supabase
    .from('budgets').update({ category: nombreNuevo }).eq('ledger_id', cuenta).eq('category', anterior);
  if (errPres) fallar('Se renombró la categoría pero no su presupuesto', errPres);

  return rowToCategory(data);
}

/**
 * Borra una categoría que no esté en uso EN SU CUENTA.
 *
 * Con movimientos anotados no se borra: quedarían con un nombre huérfano y sin
 * forma de volver a elegirlo. Renombrarla sí se puede siempre.
 */
export async function deleteCategory(db: Db, id: string): Promise<{ ok: boolean; error?: string }> {
  const actual = await leerCategoria(db, id);
  if (!actual) return { ok: false, error: 'Esa categoría no existe.' };

  const cuenta = actual.ledger_id as string;
  const padreId = (actual.parent_id as string) ?? null;

  let consulta = db.supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('ledger_id', cuenta)
    .eq('type', actual.type as string);

  if (padreId) {
    // Una subcategoría se usa dentro de su categoría: contar solo por el nombre
    // de la subcategoría mezclaría el "Otros" de Alimentación con el de
    // Transporte y bloquearía borrar uno por culpa del otro.
    const padre = await db.supabase
      .from('categories').select('name').eq('id', padreId).maybeSingle();
    consulta = consulta
      .eq('category', (padre.data?.name as string) ?? '')
      .eq('subcategory', actual.name as string);
  } else {
    consulta = consulta.eq('category', actual.name as string);
  }

  const { count, error: errUso } = await consulta;
  if (errUso && !faltaLaColumna(errUso, 'subcategory')) {
    fallar('No se pudo verificar el uso de la categoría', errUso);
  }

  if ((count ?? 0) > 0) {
    return {
      ok: false,
      error: `La usan ${count} movimiento${count === 1 ? '' : 's'} de esta cuenta. Podés renombrarla, pero no borrarla.`,
    };
  }

  // Borrar una principal se lleva sus subcategorías por la FK. No hace falta
  // comprobarlas aparte: un movimiento con subcategoría tiene SIEMPRE puesta la
  // categoría padre, así que si alguna estuviera en uso, el conteo de arriba ya
  // habría dado mayor que cero.
  if (!padreId) {
    await db.supabase.from('budgets').delete().eq('ledger_id', cuenta).eq('category', actual.name as string);
  }
  const { error } = await db.supabase.from('categories').delete().eq('id', id);
  if (error) fallar('No se pudo eliminar la categoría', error);
  return { ok: true };
}

// ─── Deudas ───────────────────────────────────────────────────────────────────

function rowToDebt(row: Record<string, unknown>): Debt {
  return {
    id: row.id as string,
    ledger_id: (row.ledger_id as string) ?? null,
    name: row.name as string,
    creditor: (row.creditor as string) ?? '',
    total_amount: Number(row.total_amount),
    installment_amount: Number(row.installment_amount),
    installments: Number(row.installments),
    start_date: row.start_date as string,
    category: row.category as string,
    archived: Boolean(row.archived),
    notes: (row.notes as string) ?? '',
    created_at: row.created_at as string,
  };
}

/**
 * Las deudas con sus números al día, para el mes que se pida.
 *
 * Todo se deriva de lo pagado y nada de cuotas tildadas: si un mes se pagó de
 * más, ese excedente adelanta la cuota siguiente sin que haya que tocar nada.
 */
export async function getDebtsProgress(
  db: Db,
  startDate: string,
  endDate: string,
  opciones?: { incluirArchivadas?: boolean },
): Promise<DebtProgress[]> {
  const [deudasRes, progresoRes] = await Promise.all([
    db.supabase.from('debts').select('*').eq('user_id', db.userId).order('created_at'),
    db.supabase.rpc('debt_progress', { p_user: db.userId, p_start: startDate, p_end: endDate }),
  ]);
  if (deudasRes.error) fallar('No se pudieron leer las deudas', deudasRes.error);
  if (progresoRes.error) fallar('No se pudo calcular el avance de las deudas', progresoRes.error);

  const pagos = new Map<string, { total: number; periodo: number }>(
    ((progresoRes.data ?? []) as Record<string, unknown>[]).map(r => [
      r.debt_id as string,
      { total: Number(r.paid_total ?? 0), periodo: Number(r.paid_period ?? 0) },
    ]),
  );

  return (deudasRes.data ?? [])
    .map(rowToDebt)
    .filter(d => opciones?.incluirArchivadas || !d.archived)
    .map(d => {
      const p = pagos.get(d.id) ?? { total: 0, periodo: 0 };
      // Pagar de más no debe mostrar 120% ni un restante negativo.
      const paid = Math.min(p.total, d.total_amount);
      const remaining = Math.max(d.total_amount - p.total, 0);
      const dueThisMonth = Math.max(d.installment_amount - p.periodo, 0);

      return {
        ...d,
        paid: p.total,
        remaining,
        percent: d.total_amount > 0 ? Math.round((paid / d.total_amount) * 100) : 0,
        installmentsPaid: d.installment_amount > 0
          ? Math.min(p.total / d.installment_amount, d.installments)
          : 0,
        paidThisMonth: p.periodo,
        dueThisMonth,
        monthPercent: d.installment_amount > 0
          ? Math.min(Math.round((p.periodo / d.installment_amount) * 100), 100)
          : 0,
        monthCovered: p.periodo >= d.installment_amount,
        settled: remaining <= 0,
      };
    });
}

export async function getDebtById(db: Db, id: string): Promise<Debt | null> {
  const { data, error } = await db.supabase
    .from('debts').select('*').eq('user_id', db.userId).eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la deuda', error);
  return data ? rowToDebt(data) : null;
}

export async function createDebt(
  db: Db,
  datos: Omit<Debt, 'id' | 'created_at' | 'archived'>,
): Promise<Debt> {
  const { data, error } = await db.supabase
    .from('debts')
    .insert({
      user_id: db.userId,
      ledger_id: datos.ledger_id ?? null,
      name: datos.name,
      creditor: datos.creditor ?? '',
      total_amount: datos.total_amount,
      installment_amount: datos.installment_amount,
      installments: datos.installments,
      start_date: datos.start_date,
      category: datos.category,
      notes: datos.notes ?? '',
    })
    .select()
    .single();
  if (error) fallar('No se pudo crear la deuda', error);
  return rowToDebt(data);
}

export async function updateDebt(
  db: Db,
  id: string,
  datos: Partial<Omit<Debt, 'id' | 'created_at'>>,
): Promise<Debt | null> {
  const campos: Record<string, unknown> = {};
  for (const c of ['ledger_id', 'name', 'creditor', 'total_amount', 'installment_amount',
                   'installments', 'start_date', 'category', 'archived', 'notes'] as const) {
    if (datos[c] !== undefined) campos[c] = datos[c];
  }
  if (Object.keys(campos).length === 0) return getDebtById(db, id);

  const { data, error } = await db.supabase
    .from('debts').update(campos).eq('user_id', db.userId).eq('id', id).select().maybeSingle();
  if (error) fallar('No se pudo actualizar la deuda', error);
  return data ? rowToDebt(data) : null;
}

export async function deleteDebt(db: Db, id: string): Promise<boolean> {
  // Los pagos se van con ella por la FK, pero los movimientos que generaron
  // quedan: son gastos que de verdad ocurrieron.
  const { data, error } = await db.supabase
    .from('debts').delete().eq('user_id', db.userId).eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar la deuda', error);
  return (data ?? []).length > 0;
}

export async function getDebtPayments(db: Db, debtId: string): Promise<DebtPayment[]> {
  const { data, error } = await db.supabase
    .from('debt_payments').select('*')
    .eq('user_id', db.userId).eq('debt_id', debtId)
    .order('date', { ascending: false });
  if (error) fallar('No se pudieron leer los pagos', error);
  return (data ?? []).map(r => ({
    id: r.id as string,
    debt_id: r.debt_id as string,
    amount: Number(r.amount),
    date: r.date as string,
    transaction_id: (r.transaction_id as string) ?? null,
    created_at: r.created_at as string,
  }));
}

/**
 * Registra un pago y, con él, el gasto correspondiente.
 *
 * Las dos cosas juntas y no por separado: si el pago viviera solo en la deuda,
 * el dinero saldría del bolsillo sin aparecer en los movimientos ni en el
 * presupuesto. Y si hubiera que anotarlo dos veces, tarde o temprano una de las
 * dos falta.
 */
export async function registrarPagoDeuda(
  db: Db,
  debtId: string,
  datos: { amount: number; date: string; ledger_id?: string | null },
): Promise<{ ok: true; pago: DebtPayment } | { ok: false; error: string }> {
  const deuda = await getDebtById(db, debtId);
  if (!deuda) return { ok: false, error: 'Esa deuda no existe.' };
  if (!(datos.amount > 0)) return { ok: false, error: 'El monto tiene que ser mayor que cero.' };

  const ledgerId = datos.ledger_id ?? deuda.ledger_id;
  if (!ledgerId) return { ok: false, error: 'Elegí en qué cuenta registrar el pago.' };

  const rol = await getLedgerRole(db, ledgerId);
  if (!rol) return { ok: false, error: 'No tenés acceso a esa cuenta.' };

  const cuenta = await getLedgerById(db, ledgerId);

  const movimiento = await createTransaction(db, {
    ledger_id: ledgerId,
    type: 'expense',
    scope: cuenta?.type ?? 'personal',
    amount: datos.amount,
    category: deuda.category,
    description: `Cuota de ${deuda.name}`,
    date: datos.date,
    source: 'manual',
    receipt_url: null,
    payment_method: null,
  });

  const { data, error } = await db.supabase
    .from('debt_payments')
    .insert({
      debt_id: debtId,
      user_id: db.userId,
      amount: datos.amount,
      date: datos.date,
      transaction_id: movimiento.id,
    })
    .select()
    .single();
  if (error) fallar('Se registró el gasto pero no el pago de la deuda', error);

  return {
    ok: true,
    pago: {
      id: data.id as string,
      debt_id: debtId,
      amount: Number(data.amount),
      date: data.date as string,
      transaction_id: movimiento.id,
      created_at: data.created_at as string,
    },
  };
}

/** Borra el pago y el gasto que había generado: si no, quedaría duplicado. */
export async function borrarPagoDeuda(db: Db, pagoId: string): Promise<boolean> {
  const { data, error } = await db.supabase
    .from('debt_payments').select('*').eq('user_id', db.userId).eq('id', pagoId).maybeSingle();
  if (error) fallar('No se pudo leer el pago', error);
  if (!data) return false;

  if (data.transaction_id) {
    await deleteTransaction(db, data.transaction_id as string);
  }
  const { error: errBorrar } = await db.supabase
    .from('debt_payments').delete().eq('user_id', db.userId).eq('id', pagoId);
  if (errBorrar) fallar('No se pudo eliminar el pago', errBorrar);
  return true;
}

// ─── Presupuestos ─────────────────────────────────────────────────────────────

function rowToBudget(row: Record<string, unknown>): Budget {
  return {
    id: row.id as string,
    ledger_id: (row.ledger_id as string) ?? null,
    category: row.category as string,
    amount: Number(row.amount),
    created_at: row.created_at as string,
  };
}

/**
 * Los topes visibles. Con `ledgerId` se limita a los de esa cuenta; sin él
 * vienen todos, incluidos los globales.
 *
 * RLS ya deja pasar los de las cuentas compartidas, así que no se filtra por
 * `user_id`: el tope del hogar lo puso uno de los dos y lo ven ambos.
 */
export async function getBudgets(db: Db, ledgerId?: string | null): Promise<Budget[]> {
  let q = db.supabase.from('budgets').select('*').order('category');
  if (ledgerId !== undefined) {
    q = ledgerId === null ? q.is('ledger_id', null) : q.eq('ledger_id', ledgerId);
  }
  // El recorte va acá y no solo en RLS: `getBudgetProgress` lo llama el agente
  // de WhatsApp, que corre con la service role y ve la tabla entera.
  q = soloVisibles(q, db.userId, await misCuentas(db));
  const { data, error } = await q;
  if (error) fallar('No se pudieron leer los presupuestos', error);
  return (data ?? []).map(rowToBudget);
}

/**
 * Presupuestos con lo gastado en el período, listo para pintar la barra.
 *
 * Conviven dos clases de tope y no se miden igual: el de una cuenta se compara
 * contra lo que gastaron todos sus miembros ahí —el gasto del hogar lo hacen
 * los dos—, y el global contra lo que gastó uno solo en todas sus cuentas.
 */
export async function getBudgetProgress(
  db: Db,
  startDate: string,
  endDate: string,
  ledgerId?: string | null,
): Promise<BudgetProgress[]> {
  const [budgets, gastoRes] = await Promise.all([
    getBudgets(db, ledgerId),
    db.supabase.rpc('spent_by_category', { p_user: db.userId, p_start: startDate, p_end: endDate }),
  ]);
  if (gastoRes.error) fallar('No se pudo calcular lo gastado', gastoRes.error);

  const filas = (gastoRes.data ?? []) as Record<string, unknown>[];

  // Solo los nombres de las cuentas que aparecen: pedir todas para etiquetar
  // dos filas sería traer de más.
  const idsCuentas = [...new Set(budgets.map(b => b.ledger_id).filter(Boolean))] as string[];
  const nombres = new Map<string, string>();
  if (idsCuentas.length > 0) {
    const { data } = await db.supabase.from('ledgers').select('id, name').in('id', idsCuentas);
    for (const c of data ?? []) nombres.set(c.id as string, c.name as string);
  }

  // Por cuenta+categoría para los topes de una cuenta; por categoría, sumando
  // solo lo propio, para los globales.
  const porCuenta = new Map<string, number>();
  const propioPorCategoria = new Map<string, number>();
  for (const f of filas) {
    const categoria = f.category as string;
    const cuenta = (f.ledger_id as string) ?? '';
    porCuenta.set(`${cuenta}|${categoria}`, Number(f.spent_all ?? 0));
    propioPorCategoria.set(
      categoria,
      (propioPorCategoria.get(categoria) ?? 0) + Number(f.spent_mine ?? 0),
    );
  }

  return budgets.map(b => {
    const spent = b.ledger_id
      ? porCuenta.get(`${b.ledger_id}|${b.category}`) ?? 0
      : propioPorCategoria.get(b.category) ?? 0;
    return {
      ...b,
      spent,
      remaining: b.amount - spent,
      percent: b.amount > 0 ? Math.round((spent / b.amount) * 100) : 0,
      ledger_name: b.ledger_id ? nombres.get(b.ledger_id) ?? null : null,
      compartido: b.ledger_id !== null,
    };
  });
}

export async function upsertBudget(
  db: Db,
  category: string,
  amount: number,
  ledgerId: string | null = null,
): Promise<Budget> {
  // Sin `on conflict`: los dos índices únicos de `budgets` son PARCIALES
  // (uno para topes con cuenta, otro para los globales) y Postgres no puede
  // inferir un índice parcial en un ON CONFLICT sin repetir su predicado, que
  // es algo que PostgREST no sabe expresar. Con el upsert, crear cualquier
  // presupuesto fallaba con 42P10.
  //
  // Así que se busca primero y se decide después. Dos viajes en vez de uno, en
  // una operación que pasa una vez por categoría y por mes.
  const clave = ledgerId
    ? db.supabase.from('budgets').select('id').eq('ledger_id', ledgerId).eq('category', category)
    : db.supabase.from('budgets').select('id').is('ledger_id', null).eq('user_id', db.userId).eq('category', category);

  const { data: existente, error: errBuscar } = await clave.maybeSingle();
  if (errBuscar) fallar('No se pudo guardar el presupuesto', errBuscar);

  if (existente) {
    const { data, error } = await db.supabase
      .from('budgets')
      .update({ amount, updated_at: new Date().toISOString() })
      .eq('id', existente.id)
      .select()
      .single();
    if (error) fallar('No se pudo guardar el presupuesto', error);
    return rowToBudget(data);
  }

  const fila = { user_id: db.userId, ledger_id: ledgerId, category, amount, updated_at: new Date().toISOString() };
  const { data, error } = await db.supabase.from('budgets').insert(fila).select().single();

  // Dos personas creando el mismo tope a la vez: el índice único frena al
  // segundo y acá se resuelve como lo que era, una actualización.
  if (error?.code === '23505') return upsertBudget(db, category, amount, ledgerId);

  // Sin la migración corrida no existe `ledger_id`: el tope se guarda como
  // global, que es exactamente lo que era antes de la 0011.
  if (faltaLaColumna(error, 'ledger_id')) {
    const { ledger_id: _sinUsar, ...sinCuenta } = fila;
    const reintento = await db.supabase.from('budgets').insert(sinCuenta).select().single();
    if (reintento.error) fallar('No se pudo guardar el presupuesto', reintento.error);
    return rowToBudget(reintento.data);
  }

  if (error) fallar('No se pudo guardar el presupuesto', error);
  return rowToBudget(data);
}

/**
 * Cambia el monto de un tope, la cuenta a la que pertenece, o las dos cosas.
 *
 * La categoría no se toca: cambiarla es en realidad otro tope, y sale más
 * claro borrando este y creando el que corresponde.
 */
export async function updateBudget(
  db: Db,
  id: string,
  cambios: { amount?: number; ledger_id?: string | null },
): Promise<{ ok: true; budget: Budget } | { ok: false; error: string }> {
  const campos: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (cambios.amount !== undefined) campos.amount = cambios.amount;
  if (cambios.ledger_id !== undefined) {
    if (cambios.ledger_id && !(await getLedgerRole(db, cambios.ledger_id))) {
      return { ok: false, error: 'No tenés acceso a esa cuenta.' };
    }
    campos.ledger_id = cambios.ledger_id;
  }

  // Igual que arriba: sin RLS, `.eq('id')` a secas alcanza cualquier fila.
  if (!(await budgetVisible(db, id))) return { ok: false, error: 'Ese presupuesto no existe.' };

  const { data, error } = await db.supabase
    .from('budgets')
    .update(campos)
    .eq('id', id)
    .select()
    .maybeSingle();

  // Ya hay un tope de esa categoría en el destino. Decirlo con nombre y
  // apellido, en vez del error de índice único de Postgres.
  if (error?.code === '23505') {
    return {
      ok: false,
      error: cambios.ledger_id
        ? 'Esa cuenta ya tiene un presupuesto para esta categoría. Borrá uno de los dos.'
        : 'Ya tenés un presupuesto sin cuenta para esta categoría. Borrá uno de los dos.',
    };
  }
  if (error) fallar('No se pudo actualizar el presupuesto', error);
  if (!data) return { ok: false, error: 'Ese presupuesto no existe.' };
  return { ok: true, budget: rowToBudget(data) };
}

export async function deleteBudget(db: Db, id: string): Promise<boolean> {
  // Sin filtrar por `user_id`: en una cuenta compartida el tope es del hogar y
  // cualquiera de los dos puede sacarlo. Pero el recorte tiene que estar igual,
  // porque con la service role RLS no interviene.
  if (!(await budgetVisible(db, id))) return false;

  const { data, error } = await db.supabase
    .from('budgets').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar el presupuesto', error);
  return (data ?? []).length > 0;
}

// ─── Gmail ────────────────────────────────────────────────────────────────────

function rowToEmailConnection(row: Record<string, unknown>): EmailConnection {
  return {
    id: row.id as string,
    email: row.email as string,
    access_token: row.access_token as string,
    refresh_token: (row.refresh_token as string) ?? null,
    token_expiry: row.token_expiry != null ? Number(row.token_expiry) : null,
    created_at: row.created_at as string,
  };
}

export async function getEmailConnection(db: Db): Promise<EmailConnection | null> {
  const { data, error } = await db.supabase
    .from('email_connections').select('*').eq('user_id', db.userId).maybeSingle();
  if (error) fallar('No se pudo leer la conexión de correo', error);
  return data ? rowToEmailConnection(data) : null;
}

export async function saveEmailConnection(
  db: Db,
  datos: Omit<EmailConnection, 'id' | 'created_at'>,
): Promise<EmailConnection> {
  const { data, error } = await db.supabase
    .from('email_connections')
    .upsert(
      {
        user_id: db.userId,
        email: datos.email,
        access_token: datos.access_token,
        refresh_token: datos.refresh_token ?? null,
        token_expiry: datos.token_expiry ?? null,
      },
      { onConflict: 'user_id' },
    )
    .select()
    .single();
  if (error) fallar('No se pudo guardar la conexión de correo', error);
  return rowToEmailConnection(data);
}

export async function updateEmailTokens(
  db: Db,
  id: string,
  accessToken: string,
  tokenExpiry: number | null,
): Promise<void> {
  const { error } = await db.supabase
    .from('email_connections')
    .update({ access_token: accessToken, token_expiry: tokenExpiry })
    .eq('user_id', db.userId)
    .eq('id', id);
  if (error) fallar('No se pudieron actualizar los tokens de correo', error);
}

export async function deleteEmailConnection(db: Db): Promise<void> {
  const { error } = await db.supabase
    .from('email_connections').delete().eq('user_id', db.userId);
  if (error) fallar('No se pudo desconectar el correo', error);
}

// ─── Avisos del correo por confirmar ──────────────────────────────────────────
//
// La revisión del correo (servidor) los guarda; las dos apps los leen y los
// confirman con estas mismas funciones. El teléfono va directo, como con todo
// lo demás: el único paso que necesita el servidor es leer Gmail.

/** Lo que dice la pantalla del correo de un vistazo. */
export interface EstadoDelCorreo {
  conectado: boolean;
  email: string | null;
  ultimoEscaneo: string | null;
  necesitaReconectar: boolean;
  /** Null si la base todavía no tiene la migración 0025. */
  pendientes: number | null;
}

export async function getEstadoDelCorreo(db: Db): Promise<EstadoDelCorreo> {
  const { data, error } = await db.supabase
    .from('email_connections').select('*').eq('user_id', db.userId).maybeSingle();
  if (error) fallar('No se pudo leer la conexión de correo', error);
  const fila = data as Record<string, unknown> | null;
  const { count, error: errCuenta } = await db.supabase
    .from('email_movimientos').select('id', { count: 'exact', head: true })
    .eq('user_id', db.userId).eq('estado', 'pendiente');
  if (errCuenta && !faltaLaTabla(errCuenta, 'email_movimientos')) fallar('No se pudieron contar los avisos', errCuenta);
  return {
    conectado: !!fila,
    email: (fila?.email as string) ?? null,
    ultimoEscaneo: (fila?.ultimo_escaneo as string) ?? null,
    necesitaReconectar: fila?.necesita_reconectar === true,
    pendientes: errCuenta ? null : count ?? 0,
  };
}

function filaACorreo(f: Record<string, unknown>): CorreoGuardado {
  return {
    id: f.id as string,
    gmail_id: f.gmail_id as string,
    banco: f.banco as CorreoGuardado['banco'],
    tipo: f.tipo as CorreoGuardado['tipo'],
    centavos: Number(f.centavos),
    moneda: f.moneda as CorreoGuardado['moneda'],
    fecha: f.fecha as string,
    hora: aHora(f.hora),
    comercio: (f.comercio as string) ?? '',
    descripcion: (f.descripcion as string) ?? '',
    matchKey: (f.match_key as string) ?? '',
    ultimos4: (f.ultimos4 as string) ?? null,
    propia: f.propia === true,
    leido_por: f.leido_por as CorreoGuardado['leido_por'],
    estado: f.estado as CorreoGuardado['estado'],
    transaction_id: (f.transaction_id as string) ?? null,
    traspaso_id: (f.traspaso_id as string) ?? null,
    card_payment_id: (f.card_payment_id as string) ?? null,
    cargos: f.cargos_centavos == null ? null : Number(f.cargos_centavos),
    recibido: f.recibido as string,
  };
}

/**
 * Los avisos que esperan, del más nuevo al más viejo, cada uno con lo ya
 * anotado que se le parece. Sin la migración 0025 no hay ninguno.
 */
export async function getCorreosPorConfirmar(db: Db): Promise<CorreoPorConfirmar[]> {
  const { data, error } = await db.supabase
    .from('email_movimientos').select('*')
    .eq('user_id', db.userId).eq('estado', 'pendiente')
    .order('fecha', { ascending: false }).order('recibido', { ascending: false })
    .limit(200);
  if (error) {
    if (faltaLaTabla(error, 'email_movimientos')) return [];
    fallar('No se pudieron leer los avisos del correo', error);
  }
  const correos = ((data ?? []) as Record<string, unknown>[]).map(filaACorreo);
  if (correos.length === 0) return [];

  const fechas = correos.map(c => c.fecha).sort();
  const anotados = await getAllTransactions(db, {
    startDate: sumarDias(fechas[0], -3), endDate: sumarDias(fechas[fechas.length - 1], 3),
  });
  return correos.map(c => ({ ...c, posibleRepetido: posibleRepetido(c, anotados) }));
}

/** Lo que enseñaron los avisos ya anotados: comercio → la categoría que tiene HOY su movimiento. */
export async function getAprendidoDelCorreo(db: Db): Promise<Aprendido[]> {
  const { data, error } = await db.supabase
    .from('email_movimientos')
    .select('match_key, created_at, transactions(type, category, subcategory, ledger_id)')
    .eq('user_id', db.userId).eq('estado', 'anotado').neq('match_key', '')
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) {
    if (faltaLaTabla(error, 'email_movimientos')) return [];
    fallar('No se pudo leer lo aprendido del correo', error);
  }
  return ((data ?? []) as Record<string, unknown>[]).flatMap(f => {
    const tx = (Array.isArray(f.transactions) ? f.transactions[0] : f.transactions) as
      Record<string, unknown> | null | undefined;
    if (!tx) return [];
    return [{
      match_key: f.match_key as string,
      decision: tx.type === 'income' ? 'income' : 'expense',
      type: tx.type as Aprendido['type'],
      category: (tx.category as string) ?? null,
      subcategory: (tx.subcategory as string) ?? null,
      ledger_id: (tx.ledger_id as string) ?? null,
      created_at: f.created_at as string,
    } satisfies Aprendido];
  });
}

/**
 * Confirma o descarta un aviso. Solo cambia uno que sigue pendiente: si el
 * otro teléfono ya lo confirmó, este no lo pisa y devuelve false.
 */
export async function marcarCorreo(
  db: Db, id: string, cambio: CambioDeCorreo | { estado: 'anotado'; traspaso_id: string },
): Promise<boolean> {
  const { data, error } = await db.supabase
    .from('email_movimientos')
    .update(cambio)
    .eq('user_id', db.userId).eq('id', id).eq('estado', 'pendiente')
    .select('id');
  if (error) fallar('No se pudo actualizar el aviso', error);
  if ((data ?? []).length === 0) return false;
  // El que se une a un traspaso es el aviso del banco que recibió: no cobra nada.
  if ('transaction_id' in cambio) await anotarCargoDelAviso(db, id, cambio.transaction_id);
  return true;
}

/**
 * Las transferencias que llegaron de uno mismo y siguen sin anotarse, y los
 * traspasos de esas fechas que ya tienen su aviso de llegada.
 */
export async function recibidasPorUnir(
  db: Db, entre: { desde: string; hasta: string },
): Promise<{ avisos: CorreoGuardado[]; unidos: Set<string> }> {
  const { data, error } = await db.supabase
    .from('email_movimientos').select('*')
    .eq('user_id', db.userId).eq('tipo', 'transferencia_recibida').eq('propia', true)
    .gte('fecha', entre.desde).lte('fecha', entre.hasta);
  if (error) fallar('No se pudieron leer las transferencias entre cuentas', error);
  const filas = ((data ?? []) as Record<string, unknown>[]).map(filaACorreo);
  return {
    avisos: filas.filter(c => c.estado === 'pendiente'),
    unidos: new Set(filas.flatMap(c => c.traspaso_id ?? [])),
  };
}

/**
 * El impuesto y la comisión de una transferencia, como un gasto aparte. El banco
 * también los cobra aparte: sumados al monto, la transferencia dejaría de
 * coincidir con la línea del estado de cuenta.
 *
 * Va después de anotar el aviso y no puede deshacerlo: si falla, la
 * transferencia igual quedó bien, y el cuadre muestra el impuesto que falta.
 *
 * `transactionId` es el gasto de la transferencia, para anotarlo en el mismo
 * libro. Null = fue un traspaso, que no está en ninguno: va donde va el correo.
 */
async function anotarCargoDelAviso(db: Db, avisoId: string, transactionId: string | null): Promise<void> {
  try {
    const { data, error } = await db.supabase
      .from('email_movimientos').select('*').eq('user_id', db.userId).eq('id', avisoId).maybeSingle();
    if (error) throw new Error(error.message);
    const aviso = data ? filaACorreo(data as Record<string, unknown>) : null;
    if (!aviso?.cargos || aviso.moneda !== 'DOP') return;

    const tx = transactionId ? await getTransactionById(db, transactionId) : null;
    const libro = tx?.ledger_id ? await getLedgerById(db, tx.ledger_id) : await cuentaDelCorreo(db);
    if (!libro) return;
    const descripcion = aviso.tipo === 'retiro' ? 'Comisión del retiro' : 'Impuesto de la transferencia';
    const categoria = categoriaPara(
      { clase: 'fee', comercio: '', descripcion, matchKey: '' },
      'expense', (await getCategories(db, libro.id)).filter(c => c.type === 'expense'), [], [],
    );
    const medio = tx?.card_id ?? tarjetaDelAviso(aviso, await getCards(db, true))?.id ?? null;
    await createTransaction(db, {
      ledger_id: libro.id, type: 'expense', scope: libro.type,
      amount: aviso.cargos / 100,
      category: categoria?.categoria ?? POR_ASIGNAR,
      subcategory: categoria?.subcategoria ?? null,
      description: descripcion, date: aviso.fecha, hora: aviso.hora,
      source: 'ai', card_id: medio,
    });
  } catch {
    // Sin el motivo: puede traer el monto, y los logs no dicen lo leído.
    console.error('[correo] no se pudo anotar el cargo de una transferencia');
  }
}

/** De estos ids de Gmail, los que ya se guardaron (pendientes, anotados o descartados). */
export async function correosYaVistos(db: Db, ids: string[]): Promise<Set<string>> {
  const vistos = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.supabase
      .from('email_movimientos').select('gmail_id')
      .eq('user_id', db.userId).in('gmail_id', ids.slice(i, i + 100));
    if (error) fallar('No se pudieron leer los avisos ya vistos', error);
    for (const f of (data ?? []) as { gmail_id: string }[]) vistos.add(f.gmail_id);
  }
  return vistos;
}

/**
 * Guarda los avisos leídos. Los repetidos se ignoran: la clave es el id del correo.
 *
 * Devuelve solo los que entraron recién, ya como filas: son los únicos que la
 * revisión puede anotar sola. Si dos revisiones se pisan, cada aviso lo
 * devuelve una sola de las dos, y así no se anota dos veces.
 */
export async function guardarCorreosLeidos(
  db: Db,
  leidos: { gmail_id: string; recibido: string; leido_por: 'regla' | 'ia'; movimiento: MovimientoDeCorreo }[],
): Promise<CorreoGuardado[]> {
  if (leidos.length === 0) return [];
  const filas: Record<string, unknown>[] = leidos.map(l => ({
    user_id: db.userId,
    gmail_id: l.gmail_id,
    banco: l.movimiento.banco,
    tipo: l.movimiento.tipo,
    centavos: l.movimiento.centavos,
    moneda: l.movimiento.moneda,
    fecha: l.movimiento.fecha,
    hora: l.movimiento.hora,
    comercio: l.movimiento.comercio.slice(0, 60),
    descripcion: l.movimiento.descripcion.slice(0, 120),
    match_key: l.movimiento.matchKey.slice(0, 60),
    ultimos4: l.movimiento.ultimos4,
    propia: l.movimiento.propia,
    cargos_centavos: l.movimiento.cargos,
    leido_por: l.leido_por,
    recibido: l.recibido,
  }));
  const guardar = () => db.supabase
    .from('email_movimientos')
    .upsert(filas, { onConflict: 'user_id,gmail_id', ignoreDuplicates: true })
    .select('*');
  let { data, error } = await guardar();
  // Sin la migración 0026 no hay columna para la hora: se guarda el aviso sin ella.
  if (faltaLaColumna(error, 'hora')) {
    for (const f of filas) delete f.hora;
    ({ data, error } = await guardar());
  }
  // Ni sin la 0030 para el impuesto de la transferencia.
  if (faltaLaColumna(error, 'cargos_centavos')) {
    for (const f of filas) delete f.cargos_centavos;
    ({ data, error } = await guardar());
  }
  if (error) fallar('No se pudieron guardar los avisos del correo', error);
  return ((data ?? []) as Record<string, unknown>[]).map(filaACorreo);
}

/** Cuántos avisos anotados se miran para saber en qué cuenta se anotan los próximos. */
const AVISOS_PARA_ELEGIR_CUENTA = 30;

/**
 * La cuenta donde caen los avisos que se anotan solos.
 *
 * Primero, donde está la mayoría de los últimos avisos anotados: si los
 * confirmaba en "Personal", siguen yendo a "Personal" aunque tenga cinco
 * cuentas. La mayoría y no el último: los movimientos se pueden pasar de cuenta,
 * y con el último solo, pasar uno al negocio mandaba al negocio todo lo que
 * llegara después.
 *
 * Si todavía no anotó ninguno, la cuenta personal suya más vieja, que es la que
 * la app le creó al entrar. Una compartida no: ahí lo ven otros, y eso lo decide
 * la persona. Sin ninguna de las dos, null, y los avisos esperan como siempre.
 */
export async function cuentaDelCorreo(db: Db): Promise<Ledger | null> {
  const { data: ultimos, error } = await db.supabase
    .from('email_movimientos')
    .select('created_at, transactions(ledger_id)')
    .eq('user_id', db.userId).eq('estado', 'anotado').not('transaction_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(AVISOS_PARA_ELEGIR_CUENTA);
  if (error && !faltaLaTabla(error, 'email_movimientos')) fallar('No se pudieron leer los últimos avisos anotados', error);
  const deCadaUno = ((ultimos ?? []) as Record<string, unknown>[]).map(f => {
    const tx = (Array.isArray(f.transactions) ? f.transactions[0] : f.transactions) as
      { ledger_id?: string | null } | null | undefined;
    return tx?.ledger_id ?? null;
  });
  for (const id of cuentasMasUsadas(deCadaUno)) {
    // getLedgerById comprueba el acceso: si ya no es miembro, se busca otra.
    const cuenta = await getLedgerById(db, id);
    if (cuenta) return cuenta;
  }

  const { data: propias, error: errPropias } = await db.supabase
    .from('ledger_members').select('ledger_id')
    .eq('user_id', db.userId).eq('role', 'owner');
  if (errPropias) fallar('No se pudieron leer las cuentas', errPropias);
  const ids = (propias ?? []).map(m => m.ledger_id as string);
  if (ids.length === 0) return null;

  const { data: cuentas, error: errCuentas } = await db.supabase
    .from('ledgers').select('*')
    .in('id', ids).eq('type', 'personal')
    .order('created_at', { ascending: true });
  if (errCuentas) fallar('No se pudieron leer las cuentas', errCuentas);
  const { data: miembros } = await db.supabase
    .from('ledger_members').select('ledger_id').in('ledger_id', ids);
  const compartidas = new Set<string>();
  const vistos = new Map<string, number>();
  for (const m of (miembros ?? []) as { ledger_id: string }[]) {
    const n = (vistos.get(m.ledger_id) ?? 0) + 1;
    vistos.set(m.ledger_id, n);
    if (n > 1) compartidas.add(m.ledger_id);
  }
  const personal = ((cuentas ?? []) as Record<string, unknown>[]).find(c => !compartidas.has(c.id as string));
  return personal ? rowToLedger(personal) : null;
}

/** Anota cuándo se revisó y si Google pide reconectar. */
export async function marcarEscaneoDelCorreo(
  db: Db, datos: { ultimo_escaneo?: string; necesita_reconectar?: boolean },
): Promise<void> {
  const { error } = await db.supabase
    .from('email_connections').update(datos).eq('user_id', db.userId);
  // Sin la migración 0025 estas columnas no existen: la revisión sigue igual.
  if (error && !/ultimo_escaneo|necesita_reconectar/.test(error.message)) {
    fallar('No se pudo anotar la revisión del correo', error);
  }
}

// ─── Tarjetas y medios de pago ────────────────────────────────────────────────

function rowToCard(row: Record<string, unknown>): Card {
  return {
    id: row.id as string,
    name: row.name as string,
    kind: row.kind as Card['kind'],
    last4: (row.last4 as string) ?? '',
    issuer: (row.issuer as string) ?? '',
    color: (row.color as Card['color']) ?? 'blue',
    archived: Boolean(row.archived),
    // Sin la migración del saldo corrida, estas columnas no existen: la tarjeta
    // tiene que poder leerse igual, sin ciclo y sin límite.
    credit_limit: row.credit_limit != null ? Number(row.credit_limit) : null,
    statement_day: row.statement_day != null ? Number(row.statement_day) : null,
    due_day: row.due_day != null ? Number(row.due_day) : null,
    opening_balance: Number(row.opening_balance ?? 0),
    opening_date: (row.opening_date as string) ?? null,
    opening_time: aHora(row.opening_time),
    account_id: (row.account_id as string) ?? null,
    alerts: row.alerts === undefined ? true : Boolean(row.alerts),
    // Sin la 0027 corrida la columna no existe: ningún pago está marcado.
    paid_due_date: (row.paid_due_date as string) ?? null,
    created_at: row.created_at as string,
  };
}

/**
 * El estado de cuenta de cada tarjeta de crédito que se le pase.
 *
 * Las fechas de corte se calculan acá y viajan a la función SQL en un arreglo
 * paralelo: el recorte del día 31 a los meses cortos vive en `lib/tarjetas.ts`
 * y no se repite en SQL, que es como las dos versiones se desincronizarían.
 *
 * Devuelve un mapa por id. Las que no son de crédito no entran: una tarjeta de
 * débito o el efectivo no deben nada.
 */
export async function getCardBalances(
  db: Db, cards: Card[], hoy: string,
): Promise<Map<string, CardBalance>> {
  const deCredito = cards.filter(llevaSaldo);
  const saldos = new Map<string, CardBalance>();
  if (deCredito.length === 0) return saldos;

  const { data, error } = await db.supabase.rpc('card_balances', {
    p_user: db.userId,
    p_cards: deCredito.map(c => c.id),
    p_cuts: deCredito.map(c => desdeElUltimoCorte(c, hoy)),
  });
  // Sin la migración corrida la función no existe todavía. La sección se ve
  // igual, sin saldo, en vez de quedar en pantalla de error.
  if (error) {
    if (faltaLaFuncion(error, 'card_balances')) return saldos;
    fallar('No se pudo calcular el saldo de las tarjetas', error);
  }

  const crudos = new Map<string, TotalesDeTarjeta>(
    ((data ?? []) as Record<string, unknown>[]).map(r => [r.card_id as string, {
      charged: Number(r.charged ?? 0),
      credited: Number(r.credited ?? 0),
      paid: Number(r.paid ?? 0),
      cycleCharged: Number(r.cycle_charged ?? 0),
    }]),
  );

  for (const card of deCredito) {
    const totales = crudos.get(card.id) ?? { charged: 0, credited: 0, paid: 0, cycleCharged: 0 };
    saldos.set(card.id, calcularSaldo(card, totales, hoy));
  }
  return saldos;
}

/** Si el error es "esa función no existe": la migración todavía no se corrió. */
function faltaLaFuncion(error: { code?: string; message?: string }, nombre: string): boolean {
  return (error.code === 'PGRST202' || error.code === '42883')
    || Boolean(error.message?.includes(nombre) && error.message?.includes('does not exist'));
}

export async function getCards(db: Db, incluirArchivadas = false): Promise<Card[]> {
  let q = db.supabase.from('cards').select('*').eq('user_id', db.userId).order('name');
  if (!incluirArchivadas) q = q.eq('archived', false);
  const { data, error } = await q;
  if (error) fallar('No se pudieron leer las tarjetas', error);
  return (data ?? []).map(rowToCard);
}

/**
 * Las tarjetas con su uso y el gasto del período.
 *
 * El uso decide si borrarla se puede; el gasto es lo que se viene a ver. Los dos
 * salen de una consulta cada uno en vez de una por tarjeta.
 */
export async function getCardsWithUsage(
  db: Db,
  startDate: string,
  endDate: string,
  incluirArchivadas = false,
  /**
   * El día de hoy en la zona del usuario, para el ciclo de las de crédito.
   *
   * Va aparte del período: el gasto es del mes que se esté mirando, pero el
   * saldo es el de hoy. Navegar a marzo no cambia cuánto se debe ahora.
   */
  hoy?: string,
): Promise<CardWithUsage[]> {
  const [cards, gastoRes, usosRes] = await Promise.all([
    getCards(db, incluirArchivadas),
    db.supabase.rpc('spent_by_card', { p_user: db.userId, p_start: startDate, p_end: endDate }),
    db.supabase.from('transactions').select('card_id').eq('user_id', db.userId).not('card_id', 'is', null),
  ]);
  if (gastoRes.error) fallar('No se pudo calcular el gasto por tarjeta', gastoRes.error);
  if (usosRes.error) fallar('No se pudo contar el uso de las tarjetas', usosRes.error);

  const gasto = new Map<string, number>(
    ((gastoRes.data ?? []) as Record<string, unknown>[])
      .map(r => [r.card_id as string, Number(r.spent ?? 0)]),
  );
  const usos = new Map<string, number>();
  for (const fila of usosRes.data ?? []) {
    const id = fila.card_id as string;
    usos.set(id, (usos.get(id) ?? 0) + 1);
  }

  const conPlata = cards.filter(c => tieneSaldoPropio(c) && !llevaSaldo(c));
  const [saldos, plata] = hoy
    ? await Promise.all([
      getCardBalances(db, cards, hoy),
      getSaldosDeCuentas(db, conPlata.map(c => ({ card_id: c.id, fecha: null, hora: null }))),
    ])
    : [new Map<string, CardBalance>(), null];
  const saldoDe = new Map(conPlata.map((c, i) => [c.id, plata?.[i] ?? null]));

  return cards.map(c => ({
    ...c,
    usos: usos.get(c.id) ?? 0,
    // Lo que se paga con la débito sale de su cuenta, pero se muestra en la
    // débito: sumarlo también acá lo contaría dos veces en la misma pantalla.
    gastoDelMes: gasto.get(c.id) ?? 0,
    balance: saldos.get(c.id) ?? null,
    saldo: saldoDe.get(c.id) ?? null,
  }));
}

/** Cuántos meses de historia acompañan al detalle de una tarjeta. */
const MESES_DE_SERIE = 6;

/** El primer día del mes que está `delta` meses de `iso`. */
function mesCorrido(iso: string, delta: number): string {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * El detalle de una tarjeta para un período: lo de esos días, lo de siempre y
 * la serie de los últimos meses.
 *
 * La serie termina en el período pedido y no en el mes actual: mirando un mes
 * viejo, la tendencia que importa es la de ese momento.
 *
 * Las filas de la serie se piden una sola vez y de ahí sale también el gasto
 * del período y su reparto por categoría, porque el período es el último tramo
 * de esa misma ventana. Una consulta en lugar de tres.
 */
export async function getCardDetail(
  db: Db,
  id: string,
  startDate: string,
  endDate: string,
  /** Hoy en la zona del usuario, para el ciclo. Sin él no se calcula el saldo. */
  hoy?: string,
): Promise<CardDetail | null> {
  const card = await getCardById(db, id);
  if (!card) return null;

  const desdeSerie = mesCorrido(startDate, -(MESES_DE_SERIE - 1));
  // Una cuenta de banco incluye lo que se pagó con sus débitos: es su plata.
  const ids = await mediosDeCuenta(db, card);

  const [filasRes, historicoRes, usosRes] = await Promise.all([
    db.supabase
      .from('transactions')
      .select('date, amount, category')
      .eq('user_id', db.userId)
      .in('card_id', ids)
      .eq('type', 'expense')
      .gte('date', desdeSerie)
      .lte('date', endDate),
    // Rango abierto a propósito: es el total de siempre, y la función de gasto
    // por tarjeta ya existe. Ver `spent_by_card` en 0012_tarjetas.sql.
    db.supabase.rpc('spent_by_card', {
      p_user: db.userId, p_start: '1900-01-01', p_end: '2999-12-31',
    }),
    // Sin filtrar por tipo, igual que el uso que mira `deleteCard`: lo que
    // decide si se puede borrar es cuántos movimientos quedarían sin enlace.
    db.supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', db.userId)
      .eq('card_id', id),
  ]);
  if (filasRes.error) fallar('No se pudieron leer los movimientos de la tarjeta', filasRes.error);
  if (historicoRes.error) fallar('No se pudo calcular el gasto de la tarjeta', historicoRes.error);
  if (usosRes.error) fallar('No se pudo contar el uso de la tarjeta', usosRes.error);

  const filas = (filasRes.data ?? []) as { date: string; amount: number; category: string }[];

  // Los meses se arman vacíos y después se llenan: un mes sin gastos tiene que
  // aparecer en la serie como cero, no faltar y desplazar a los demás.
  const meses = new Map<string, CardMonth>();
  for (let i = MESES_DE_SERIE - 1; i >= 0; i--) {
    const month = mesCorrido(startDate, -i).slice(0, 7);
    meses.set(month, { month, total: 0, count: 0 });
  }

  const categorias = new Map<string, { category: string; total: number; count: number }>();
  let spent = 0;
  let count = 0;

  for (const fila of filas) {
    const monto = Number(fila.amount ?? 0);

    const mes = meses.get(fila.date.slice(0, 7));
    if (mes) { mes.total += monto; mes.count += 1; }

    if (fila.date < startDate) continue;
    spent += monto;
    count += 1;
    const acumulada = categorias.get(fila.category);
    if (acumulada) { acumulada.total += monto; acumulada.count += 1; }
    else categorias.set(fila.category, { category: fila.category, total: monto, count: 1 });
  }

  const historico = ((historicoRes.data ?? []) as Record<string, unknown>[])
    .filter(r => ids.includes(r.card_id as string))
    .reduce((suma, r) => suma + Number(r.spent ?? 0), 0);
  const conPlata = tieneSaldoPropio(card) && !llevaSaldo(card);

  return {
    card,
    spent,
    count,
    average: count > 0 ? spent / count : 0,
    spentAllTime: historico,
    countAllTime: usosRes.count ?? 0,
    byCategory: [...categorias.values()].sort((a, b) => b.total - a.total),
    monthly: [...meses.values()],
    balance: hoy ? (await getCardBalances(db, [card], hoy)).get(card.id) ?? null : null,
    saldo: hoy && conPlata
      ? (await getSaldosDeCuentas(db, [{ card_id: card.id, fecha: null, hora: null }]))?.[0] ?? null : null,
    payments: llevaSaldo(card) ? await getCardPayments(db, card.id) : [],
    traspasos: tieneSaldoPropio(card)
      ? await getTraspasos(db, { cuentas: ids, desde: startDate, hasta: endDate }) : [],
  };
}

/** La cuenta y las de débito que salen de ella. En cualquier otro medio, él solo. */
export async function mediosDeCuenta(db: Db, card: Card): Promise<string[]> {
  if (!tieneSaldoPropio(card) || llevaSaldo(card)) return [card.id];
  return mediosDeLaCuenta(card.id, await getCards(db, true));
}

export async function createCard(
  db: Db,
  datos: NuevaCard,
): Promise<{ ok: true; card: Card } | { ok: false; error: string }> {
  const errorDeCuenta = await revisarCuentaDeDebito(db, datos.kind, datos.account_id);
  if (errorDeCuenta) return { ok: false, error: errorDeCuenta };

  const fila: Record<string, unknown> = {
    user_id: db.userId,
    name: datos.name,
    kind: datos.kind,
    last4: datos.last4 ?? '',
    issuer: datos.issuer ?? '',
    color: datos.color ?? 'blue',
    credit_limit: datos.credit_limit ?? null,
    statement_day: datos.statement_day ?? null,
    due_day: datos.due_day ?? null,
    opening_balance: datos.opening_balance ?? 0,
    opening_date: datos.opening_date ?? null,
    alerts: datos.alerts ?? true,
  };
  // Solo si vienen: así dar de alta una tarjeta no depende de la migración 0030.
  if (datos.opening_time) fila.opening_time = datos.opening_time;
  if (datos.account_id) fila.account_id = datos.account_id;

  let { data, error } = await db.supabase.from('cards').insert(fila).select().single();

  // Sin la migración del saldo corrida, estas columnas no existen. Poder cargar
  // la tarjeta importa mucho más que su ciclo: se guarda igual, y las fechas se
  // completan después de correr la migración.
  if (COLUMNAS_DEL_SALDO.some(c => faltaLaColumna(error, c))) {
    for (const c of COLUMNAS_DEL_SALDO) delete fila[c];
    ({ data, error } = await db.supabase.from('cards').insert(fila).select().single());
  }

  if (error?.code === '23505') {
    return { ok: false, error: 'Ya tenés una con ese nombre.' };
  }
  if (error) fallar('No se pudo crear la tarjeta', error);
  return { ok: true, card: rowToCard(data) };
}

/**
 * ¿Esa cuenta puede ser de la que gasta una tarjeta de débito? Devuelve qué está
 * mal, o null. Tiene que ser propia y de banco: unida a otra débito o a una de
 * crédito, la plata bajaría de un lugar que no la tiene.
 */
async function revisarCuentaDeDebito(
  db: Db, kind: Card['kind'], accountId: string | null | undefined, cardId?: string,
): Promise<string | null> {
  if (!accountId) return null;
  if (kind !== 'debit') return 'Solo una tarjeta de débito sale de una cuenta.';
  if (accountId === cardId) return 'Una tarjeta no puede salir de sí misma.';
  const cuenta = await getCardById(db, accountId);
  if (!cuenta || (cuenta.kind !== 'checking' && cuenta.kind !== 'savings')) {
    return 'Elegí una cuenta de banco de la Billetera.';
  }
  return null;
}

/** Lo que agrega la migración del saldo. Se cae sin ellas si no está corrida. */
const COLUMNAS_DEL_SALDO = [
  'credit_limit', 'statement_day', 'due_day', 'opening_balance', 'opening_date', 'alerts',
] as const;

/**
 * Renombrar propaga el nombre a los movimientos, igual que en categorías.
 *
 * `transactions.payment_method` es texto y sigue existiendo para que un
 * movimiento sobreviva a que borren su tarjeta; si no se propaga, la lista
 * seguiría mostrando el nombre viejo al lado del nuevo.
 */
export async function updateCard(
  db: Db,
  id: string,
  cambios: Partial<Omit<Card, 'id' | 'created_at'>>,
): Promise<{ ok: true; card: Card } | { ok: false; error: string }> {
  const anterior = await getCardById(db, id);
  if (!anterior) return { ok: false, error: 'Esa tarjeta no existe.' };

  const campos: Record<string, unknown> = {};
  for (const clave of ['name', 'kind', 'last4', 'issuer', 'color', 'archived',
                       'credit_limit', 'statement_day', 'due_day',
                       'opening_balance', 'opening_date', 'alerts'] as const) {
    if (cambios[clave] !== undefined) campos[clave] = cambios[clave];
  }
  // Los del cuadre (0030), solo si cambian: el formulario los manda siempre, y
  // sin la migración renombrar una tarjeta no puede fallar por una hora vacía.
  for (const clave of ['opening_time', 'account_id'] as const) {
    if (cambios[clave] !== undefined && cambios[clave] !== (anterior[clave] ?? null)) campos[clave] = cambios[clave];
  }
  const tipo = cambios.kind ?? anterior.kind;
  // Dejó de ser de débito: ya no gasta de ninguna cuenta.
  if (tipo !== 'debit' && anterior.account_id) campos.account_id = null;
  const errorDeCuenta = await revisarCuentaDeDebito(db, tipo, campos.account_id as string | null | undefined, id);
  if (errorDeCuenta) return { ok: false, error: errorDeCuenta };
  if (Object.keys(campos).length === 0) return { ok: true, card: anterior };

  let { data, error } = await db.supabase
    .from('cards').update(campos).eq('user_id', db.userId).eq('id', id).select().maybeSingle();

  // Igual que al crearla: sin la migración corrida se guarda lo demás.
  if (COLUMNAS_DEL_SALDO.some(c => faltaLaColumna(error, c))) {
    for (const c of COLUMNAS_DEL_SALDO) delete campos[c];
    if (Object.keys(campos).length === 0) return { ok: true, card: anterior };
    ({ data, error } = await db.supabase
      .from('cards').update(campos).eq('user_id', db.userId).eq('id', id).select().maybeSingle());
  }

  if (error?.code === '23505') return { ok: false, error: 'Ya tenés una con ese nombre.' };
  if (error) fallar('No se pudo actualizar la tarjeta', error);
  if (!data) return { ok: false, error: 'Esa tarjeta no existe.' };

  if (cambios.name !== undefined && cambios.name !== anterior.name) {
    const { error: errProp } = await db.supabase
      .from('transactions')
      .update({ payment_method: cambios.name })
      .eq('user_id', db.userId)
      .eq('card_id', id);
    if (errProp) fallar('Se renombró la tarjeta pero no sus movimientos', errProp);
  }

  return { ok: true, card: rowToCard(data) };
}

/**
 * Marca como pagado el vencimiento `fecha` de una tarjeta, o lo desmarca con
 * null.
 *
 * Aparte de `updateCard` porque no es editar la tarjeta: es el botón del aviso,
 * y tiene que poder decir "falta la migración" en vez de guardar lo demás y
 * callarse, que es lo que hace `updateCard` sin las columnas del saldo.
 *
 * No toca el saldo ni anota un pago. Lo único que cambia es que el aviso de
 * esa fecha deja de aparecer, en la app y en el chat.
 */
export async function marcarPagoHecho(
  db: Db,
  cardId: string,
  fecha: string | null,
): Promise<{ ok: true; card: Card } | { ok: false; error: string }> {
  if (fecha !== null && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { ok: false, error: 'La fecha del pago es inválida.' };
  }
  const { data, error } = await db.supabase
    .from('cards').update({ paid_due_date: fecha })
    .eq('user_id', db.userId).eq('id', cardId).select().maybeSingle();
  if (faltaLaColumna(error, 'paid_due_date')) {
    return {
      ok: false,
      error: 'Falta actualizar la base de datos (migración 0027) para marcar el pago.',
    };
  }
  if (error) fallar('No se pudo marcar el pago', error);
  if (!data) return { ok: false, error: 'Esa tarjeta no existe.' };
  return { ok: true, card: rowToCard(data) };
}

export async function getCardById(db: Db, id: string): Promise<Card | null> {
  const { data, error } = await db.supabase
    .from('cards').select('*').eq('user_id', db.userId).eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la tarjeta', error);
  return data ? rowToCard(data) : null;
}

/**
 * Borra una tarjeta que no esté en uso.
 *
 * Con movimientos anotados no se borra: la FK los dejaría sin enlace y el gasto
 * por tarjeta perdería ese historial sin avisar. Archivarla sí se puede siempre,
 * y es lo que corresponde cuando una tarjeta se vence o se cancela.
 */
export async function deleteCard(db: Db, id: string): Promise<{ ok: boolean; error?: string }> {
  const { count, error: errUso } = await db.supabase
    .from('transactions')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', db.userId)
    .eq('card_id', id);
  if (errUso) fallar('No se pudo verificar el uso de la tarjeta', errUso);

  if ((count ?? 0) > 0) {
    return {
      ok: false,
      error: `La usan ${count} movimiento${count === 1 ? '' : 's'}. Archivala para sacarla de la lista sin perder el historial.`,
    };
  }

  // Y tampoco si tiene pagos anotados: la FK se los llevaría en silencio, y con
  // ellos la única prueba de que ese saldo se pagó.
  const { count: pagos, error: errPagos } = await db.supabase
    .from('card_payments')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', db.userId)
    .eq('card_id', id);
  if (errPagos && !faltaLaTabla(errPagos, 'card_payments')) {
    fallar('No se pudo verificar los pagos de la tarjeta', errPagos);
  }
  if ((pagos ?? 0) > 0) {
    return {
      ok: false,
      error: `Tiene ${pagos} pago${pagos === 1 ? '' : 's'} anotado${pagos === 1 ? '' : 's'}. Archivala para sacarla de la lista sin perder el historial.`,
    };
  }

  // Ni con traspasos: borrar una punta borra el traspaso entero, y la otra
  // cuenta cambiaría de saldo sin que nadie la haya tocado.
  const { count: traspasos, error: errTraspasos } = await db.supabase
    .from('traspasos')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', db.userId)
    .or(`from_card_id.eq.${id},to_card_id.eq.${id}`);
  if (errTraspasos && !faltaLaTabla(errTraspasos, 'traspasos')) {
    fallar('No se pudo verificar los traspasos de la cuenta', errTraspasos);
  }
  if ((traspasos ?? 0) > 0) {
    return {
      ok: false,
      error: `Tiene ${traspasos} traspaso${traspasos === 1 ? '' : 's'}. Archivala para sacarla de la lista sin perder el historial.`,
    };
  }

  const { error } = await db.supabase
    .from('cards').delete().eq('user_id', db.userId).eq('id', id);
  if (error) fallar('No se pudo eliminar la tarjeta', error);
  return { ok: true };
}

// ─── Pagos a la tarjeta ───────────────────────────────────────────────────────
//
// Un pago a la tarjeta NO crea un movimiento, y ahí está toda la gracia: la
// compra que este pago salda ya se anotó como gasto el día que se hizo. Anotar
// también el pago contaría la misma plata dos veces —consumir 5.000 y pagar
// 5.000 daría 10.000 de gasto cuando del bolsillo salieron 5.000—.
//
// Es al revés que en las deudas: la plata de un préstamo nunca entró como
// ingreso ni se anotó en qué se gastó, así que ahí la cuota SÍ es el gasto y
// `registrarPagoDeuda` crea el movimiento.

function rowToCardPayment(row: Record<string, unknown>): CardPayment {
  return {
    id: row.id as string,
    card_id: row.card_id as string,
    amount: Number(row.amount),
    date: row.date as string,
    source_card_id: (row.source_card_id as string) ?? null,
    hora: aHora(row.hora),
    notes: (row.notes as string) ?? '',
    created_at: row.created_at as string,
  };
}

export async function getCardPayments(db: Db, cardId: string): Promise<CardPayment[]> {
  const { data, error } = await db.supabase
    .from('card_payments').select('*')
    .eq('user_id', db.userId).eq('card_id', cardId)
    .order('date', { ascending: false });
  // Sin la migración corrida la tabla no existe todavía: el detalle se muestra
  // igual, sin pagos, en vez de quedar en pantalla de error.
  if (error) {
    if (faltaLaTabla(error, 'card_payments')) return [];
    fallar('No se pudieron leer los pagos de la tarjeta', error);
  }
  return (data ?? []).map(rowToCardPayment);
}

/** Si el error es "esa tabla no existe": la migración todavía no se corrió. */
function faltaLaTabla(error: { code?: string; message?: string }, nombre: string): boolean {
  return error.code === '42P01' || error.code === 'PGRST205'
    || Boolean(error.message?.includes(nombre) && error.message?.includes('does not exist'));
}

export async function registrarPagoTarjeta(
  db: Db,
  cardId: string,
  datos: { amount: number; date: string; source_card_id?: string | null; notes?: string },
): Promise<{ ok: true; pago: CardPayment } | { ok: false; error: string }> {
  const card = await getCardById(db, cardId);
  if (!card) return { ok: false, error: 'Esa tarjeta no existe.' };
  if (!llevaSaldo(card)) {
    return { ok: false, error: 'Solo las tarjetas de crédito llevan saldo que pagar.' };
  }
  if (!(datos.amount > 0)) return { ok: false, error: 'El monto tiene que ser mayor que cero.' };

  // De dónde salió la plata: tiene que ser un medio de pago propio, y no la
  // misma tarjeta —pagarse a sí misma no significa nada—.
  let origen: string | null = null;
  if (datos.source_card_id) {
    if (datos.source_card_id === cardId) {
      return { ok: false, error: 'Una tarjeta no puede pagarse a sí misma.' };
    }
    const desde = await getCardById(db, datos.source_card_id);
    if (!desde) return { ok: false, error: 'Ese medio de pago no existe.' };
    origen = desde.id;
  }

  const { data, error } = await db.supabase
    .from('card_payments')
    .insert({
      card_id: cardId,
      user_id: db.userId,
      amount: datos.amount,
      date: datos.date,
      source_card_id: origen,
      notes: datos.notes?.trim() ?? '',
    })
    .select()
    .single();
  if (error) fallar('No se pudo registrar el pago de la tarjeta', error);

  return { ok: true, pago: rowToCardPayment(data) };
}

/** Borra un pago. No hay movimiento que borrar con él: nunca se creó ninguno. */
export async function borrarPagoTarjeta(db: Db, pagoId: string): Promise<boolean> {
  const { data, error } = await db.supabase
    .from('card_payments').delete()
    .eq('user_id', db.userId).eq('id', pagoId).select('id');
  if (error) fallar('No se pudo eliminar el pago', error);
  return (data ?? []).length > 0;
}

/**
 * Busca una tarjeta por lo que escribió el agente ("visa", "efectivo", …).
 *
 * El agente captura el medio de pago como texto libre, así que sin esto todo lo
 * anotado por WhatsApp quedaría sin enlazar y el gasto por tarjeta solo
 * reflejaría lo cargado a mano — que es la minoría.
 *
 * Coincidencia laxa a propósito: "pagué con la visa" tiene que encontrar
 * "Visa Popular". Si hay varias candidatas gana la de nombre más corto, que es
 * la menos específica y por lo tanto la que el usuario probablemente quiso.
 */
export async function buscarCardPorTexto(db: Db, texto: string | null | undefined): Promise<Card | null> {
  const busca = (texto ?? '').trim().toLowerCase();
  if (!busca) return null;

  const cards = await getCards(db);
  const normal = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const objetivo = normal(busca);

  const candidatas = cards.filter(c => {
    const nombre = normal(c.name);
    return objetivo === nombre || objetivo.includes(nombre) || nombre.includes(objetivo);
  });
  if (candidatas.length === 0) return null;

  return candidatas.sort((a, b) => a.name.length - b.name.length)[0];
}

// ─── El cuadre ────────────────────────────────────────────────────────────────
//
// El saldo de cada cuenta sale de un lugar solo —la función `saldos_de_cuentas`
// de la 0030— y de ahí lo leen la Billetera, el detalle y el cuadre. Las pistas
// de por qué no da se arman en `lib/cuadre.ts`.

/**
 * Cuánto tenía que haber en cada cuenta en cada momento. Null en la lista = a
 * esa cuenta le falta el saldo inicial. Null entero = falta la migración.
 */
export async function getSaldosDeCuentas(
  db: Db, pedidos: { card_id: string; fecha: string | null; hora: string | null }[],
): Promise<(number | null)[] | null> {
  if (pedidos.length === 0) return [];
  const { data, error } = await db.supabase.rpc('saldos_de_cuentas', {
    p_user: db.userId,
    p_cards: pedidos.map(p => p.card_id),
    p_fechas: pedidos.map(p => p.fecha),
    p_horas: pedidos.map(p => p.hora),
  });
  if (error) {
    if (faltaLaFuncion(error, 'saldos_de_cuentas')) return null;
    fallar('No se pudo calcular el saldo de las cuentas', error);
  }
  const saldos: (number | null)[] = pedidos.map(() => null);
  for (const r of (data ?? []) as Record<string, unknown>[]) {
    saldos[Number(r.n) - 1] = r.saldo === null ? null : Number(r.saldo);
  }
  return saldos;
}

function rowToTraspaso(row: Record<string, unknown>): Traspaso {
  return {
    clase: 'traspaso',
    id: row.id as string,
    from_card_id: row.from_card_id as string,
    to_card_id: row.to_card_id as string,
    amount: Number(row.amount),
    date: row.date as string,
    hora: aHora(row.hora),
    notes: (row.notes as string) ?? '',
    created_at: row.created_at as string,
  };
}

/**
 * Los traspasos y los pagos de tarjeta, juntos y del más nuevo al más viejo:
 * son la misma cosa guardada en dos tablas según a dónde va.
 */
export async function getTraspasos(
  db: Db, f: { cuentas?: string[]; desde?: string; hasta?: string; limite?: number } = {},
): Promise<Traspaso[]> {
  if (f.cuentas?.length === 0) return [];
  const lista = f.cuentas?.join(',');

  let t = db.supabase.from('traspasos').select('*').eq('user_id', db.userId);
  let p = db.supabase.from('card_payments').select('*').eq('user_id', db.userId);
  if (lista) {
    t = t.or(`from_card_id.in.(${lista}),to_card_id.in.(${lista})`);
    p = p.or(`card_id.in.(${lista}),source_card_id.in.(${lista})`);
  }
  if (f.desde) { t = t.gte('date', f.desde); p = p.gte('date', f.desde); }
  if (f.hasta) { t = t.lte('date', f.hasta); p = p.lte('date', f.hasta); }
  const tope = f.limite ?? 500;
  const ultimos = { ascending: false } as const;
  const [deCuentas, pagos] = await Promise.all([
    t.order('date', ultimos).order('created_at', ultimos).limit(tope),
    p.order('date', ultimos).order('created_at', ultimos).limit(tope),
  ]);
  if (deCuentas.error && !faltaLaTabla(deCuentas.error, 'traspasos')) {
    fallar('No se pudieron leer los traspasos', deCuentas.error);
  }
  if (pagos.error && !faltaLaTabla(pagos.error, 'card_payments')) {
    fallar('No se pudieron leer los pagos de las tarjetas', pagos.error);
  }
  return [
    ...((deCuentas.data ?? []) as Record<string, unknown>[]).map(rowToTraspaso),
    ...((pagos.data ?? []) as Record<string, unknown>[]).map(rowToCardPayment).map(pagoATraspaso),
  ].sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at)).slice(0, tope);
}

/** Uno solo, para abrirlo desde el cuadre. */
export async function getTraspaso(db: Db, clase: Traspaso['clase'], id: string): Promise<Traspaso | null> {
  const { data, error } = await db.supabase
    .from(clase === 'pago' ? 'card_payments' : 'traspasos').select('*')
    .eq('user_id', db.userId).eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer el traspaso', error);
  if (!data) return null;
  return clase === 'pago' ? pagoATraspaso(rowToCardPayment(data)) : rowToTraspaso(data);
}

const pagoATraspaso = (c: CardPayment): Traspaso => ({
  clase: 'pago', id: c.id, from_card_id: c.source_card_id, to_card_id: c.card_id, amount: c.amount,
  date: c.date, hora: c.hora ?? null, notes: c.notes, created_at: c.created_at,
});

export type ResultadoDeTraspaso =
  | { ok: true; clase: Traspaso['clase']; id: string }
  | { ok: false; error: string; codigo?: keyof typeof TRASPASO_ERRORES };

/**
 * Anota o corrige un traspaso. Todo pasa adentro de la función SQL, en un solo
 * paso: si reemplaza a un gasto o confirma un aviso del correo, o pasa entero o
 * no pasa nada.
 */
export async function anotarTraspaso(db: Db, p: PedidoDeTraspaso): Promise<ResultadoDeTraspaso> {
  const { data, error } = await db.supabase.rpc('anotar_traspaso', {
    p_user: db.userId,
    p: {
      from_card_id: p.from_card_id, to_card_id: p.to_card_id, amount: p.amount, date: p.date,
      hora: p.hora, notes: p.notes, source: p.source,
      transaction_id: p.transaction_id ?? null,
      clase: p.previo?.clase ?? null, id: p.previo?.id ?? null,
      email_id: p.email_id ?? null,
    },
  });
  if (error) {
    if (faltaLaFuncion(error, 'anotar_traspaso')) {
      return { ok: false, error: 'Falta actualizar la base de datos (migración 0030) para anotar traspasos.' };
    }
    const codigo = (error.message ?? '').trim();
    if (Object.prototype.hasOwnProperty.call(TRASPASO_ERRORES, codigo)) {
      return { ok: false, error: TRASPASO_ERRORES[codigo as keyof typeof TRASPASO_ERRORES], codigo: codigo as keyof typeof TRASPASO_ERRORES };
    }
    fallar('No se pudo anotar el traspaso', error);
  }
  const hecho = data as { clase: Traspaso['clase']; id: string };
  if (p.email_id) await anotarCargoDelAviso(db, p.email_id, null);
  return { ok: true, ...hecho };
}

/** Borra un traspaso. Las dos cuentas vuelven a como estaban: nunca hubo gasto ni ingreso. */
export async function borrarTraspaso(db: Db, clase: Traspaso['clase'], id: string): Promise<boolean> {
  if (clase === 'pago') return borrarPagoTarjeta(db, id);
  const { data, error } = await db.supabase
    .from('traspasos').delete().eq('user_id', db.userId).eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar el traspaso', error);
  return (data ?? []).length > 0;
}

/** Las cuentas de la persona que están en el pedido, o el error. */
async function cuentasDelPedido(
  db: Db, p: PedidoDeSaldos,
): Promise<{ ok: true; cards: Map<string, Card> } | { ok: false; error: string }> {
  const cards = new Map((await getCards(db, true)).map(c => [c.id, c]));
  for (const s of p.saldos) {
    const c = cards.get(s.card_id);
    if (!c) return { ok: false, error: 'Esa cuenta no existe.' };
    if (!tieneSaldoPropio(c)) {
      return { ok: false, error: `${c.name} no tiene saldo propio: gasta la plata de su cuenta de banco.` };
    }
  }
  return { ok: true, cards };
}

/**
 * Con cuánto empieza cada cuenta. Desde ese momento cuenta todo lo que entre y
 * salga; lo de antes ya está adentro de ese número.
 *
 * No toca ningún movimiento. Cambiarlo después recalcula los cuadres viejos.
 */
export async function guardarSaldosIniciales(
  db: Db, p: PedidoDeSaldos,
): Promise<{ ok: true; guardados: number } | { ok: false; error: string }> {
  const cuentas = await cuentasDelPedido(db, p);
  if (!cuentas.ok) return cuentas;
  // Antes de escribir la primera: que una mal puesta no deje las otras a medias.
  const negativa = p.saldos.find(s => s.saldo < 0);
  if (negativa) {
    return { ok: false, error: `El saldo inicial de ${cuentas.cards.get(negativa.card_id)?.name} no puede ser negativo.` };
  }
  for (const s of p.saldos) {
    const { data, error } = await db.supabase
      .from('cards')
      .update({ opening_balance: s.saldo, opening_date: p.fecha, opening_time: p.hora })
      .eq('user_id', db.userId).eq('id', s.card_id).select('id');
    if (faltaLaColumna(error, 'opening_time')) {
      return { ok: false, error: 'Falta actualizar la base de datos (migración 0030) para el cuadre.' };
    }
    if (error) fallar('No se pudo guardar el saldo inicial', error);
    if ((data ?? []).length === 0) return { ok: false, error: 'Esa cuenta no existe.' };
  }
  return { ok: true, guardados: p.saldos.length };
}

/**
 * Guarda lo que dijo el banco. Mandar otra vez el mismo día corrige lo de ese
 * día: uno se equivoca escribiendo, y dos saldos de un mismo día no dicen nada.
 */
export async function guardarSaldosReales(
  db: Db, p: PedidoDeSaldos,
): Promise<{ ok: true; guardados: number } | { ok: false; error: string }> {
  const cuentas = await cuentasDelPedido(db, p);
  if (!cuentas.ok) return cuentas;
  const antes = p.saldos.find(s => {
    const inicio = cuentas.cards.get(s.card_id)?.opening_date;
    return !inicio || p.fecha < inicio;
  });
  if (antes) {
    const c = cuentas.cards.get(antes.card_id);
    return {
      ok: false,
      error: c?.opening_date
        ? `${c.name} empieza a contar después de esa fecha.`
        : `A ${c?.name} le falta el saldo inicial.`,
    };
  }

  const app = await getSaldosDeCuentas(db, p.saldos.map(s => ({ card_id: s.card_id, fecha: p.fecha, hora: p.hora })));
  if (app === null) return { ok: false, error: 'Falta actualizar la base de datos (migración 0030) para el cuadre.' };
  const { error } = await db.supabase.from('saldos_reales').upsert(
    p.saldos.map((s, i) => ({
      user_id: db.userId, card_id: s.card_id, fecha: p.fecha, hora: p.hora,
      saldo: s.saldo, saldo_app: app[i], nota: p.nota,
    })),
    { onConflict: 'card_id,fecha' },
  );
  if (error) fallar('No se pudo guardar el cuadre', error);
  return { ok: true, guardados: p.saldos.length };
}

/** Borra el cuadre de un día: lo que dijo el banco, no los movimientos. */
export async function borrarCuadre(db: Db, fecha: string): Promise<boolean> {
  const { data, error } = await db.supabase
    .from('saldos_reales').delete().eq('user_id', db.userId).eq('fecha', fecha).select('id');
  if (error) fallar('No se pudo borrar el cuadre', error);
  return (data ?? []).length > 0;
}

const COLUMNAS_DE_MOVIMIENTO =
  'account_id, card_id, clase, ref_id, fecha, hora, hora_cierta, entra, monto, descripcion, categoria, ledger_id';

function filaAMovimientoDeCuenta(f: Record<string, unknown>): MovimientoDeCuenta {
  return {
    account_id: (f.account_id as string) ?? null,
    card_id: (f.card_id as string) ?? null,
    clase: f.clase as MovimientoDeCuenta['clase'],
    ref_id: f.ref_id as string,
    fecha: f.fecha as string,
    hora: aHora(f.hora),
    hora_cierta: f.hora_cierta === true,
    entra: f.entra === true,
    centavos: centavosDeMonto(f.monto),
    descripcion: (f.descripcion as string) ?? '',
    categoria: (f.categoria as string) ?? null,
    ledger_id: (f.ledger_id as string) ?? null,
  };
}

/**
 * Lo que movió cada cuenta desde un día. Con `sueltos`, al revés: solo lo que no
 * dice de qué cuenta es. Son los que no tienen medio de pago, y los de un medio
 * que no lo aclara (`sueltos` trae sus ids).
 */
async function getMovimientosDeCuentas(db: Db, desde: string, sueltos?: string[]): Promise<MovimientoDeCuenta[]> {
  const { filas, error } = await todasLasPaginas((a, b) => {
    let q = db.supabase
      .from('movimientos_de_cuentas').select(COLUMNAS_DE_MOVIMIENTO)
      .eq('user_id', db.userId).gte('fecha', desde);
    if (sueltos) {
      q = sueltos.length > 0 ? q.or(`account_id.is.null,card_id.in.(${sueltos.join(',')})`) : q.is('account_id', null);
    }
    return q.order('fecha', { ascending: false }).order('ref_id').order('entra').range(a, b);
  });
  if (error) fallar('No se pudieron leer los movimientos de las cuentas', error);
  return filas.map(filaAMovimientoDeCuenta);
}

/** Cuántos cuadres se muestran en el historial: más de un año de quincenas. */
const CUADRES_A_LA_VISTA = 30;

/** Todo lo de la pantalla Cuadre. */
export async function getCuadre(db: Db): Promise<Cuadre> {
  const todas = await getCards(db, true);
  const cuentas = todas.filter(c => !c.archived && tieneSaldoPropio(c));

  const { data, error } = await db.supabase
    .from('saldos_reales').select('card_id, fecha, hora, saldo, saldo_app, nota')
    .eq('user_id', db.userId)
    .order('fecha', { ascending: false })
    .limit(CUADRES_A_LA_VISTA * Math.max(cuentas.length, 1));
  if (error) {
    if (faltaLaTabla(error, 'saldos_reales')) {
      return { faltaMigracion: true, cuentas: [], debitosSinCuenta: [], sinCuenta: [], traspasos: [], historial: [] };
    }
    fallar('No se pudieron leer los cuadres', error);
  }
  const filas = (data ?? []) as Record<string, unknown>[];

  // Los saldos de ahora y los de cada cuadre, en un solo viaje.
  const saldos = await getSaldosDeCuentas(db, [
    ...cuentas.map(c => ({ card_id: c.id, fecha: null, hora: null })),
    ...filas.map(f => ({ card_id: f.card_id as string, fecha: f.fecha as string, hora: aHora(f.hora) })),
  ]);
  const guardados: SaldoGuardado[] = filas.map((f, i) => ({
    card_id: f.card_id as string, fecha: f.fecha as string, hora: aHora(f.hora),
    saldo: Number(f.saldo), saldo_app: f.saldo_app === null ? null : Number(f.saldo_app),
    nota: (f.nota as string) ?? '', app: saldos?.[cuentas.length + i] ?? null,
  }));

  const inicioDe = (c: Card): Momento | null =>
    c.opening_date ? { fecha: c.opening_date, hora: c.opening_time ?? null } : null;
  const deCada = cuentas.map((c, i) => {
    const inicio = inicioDe(c);
    const suyos = guardados.filter(g => g.card_id === c.id).map(aRevisado);
    return { c, inicio, saldo: saldos?.[i] ?? null, ultimo: suyos[0] ?? null, desde: desdeCuando(inicio, suyos) };
  });
  const primero = deCada.map(x => x.inicio).filter((m): m is Momento => m !== null).sort(antesPrimero)[0] ?? null;
  // Lo de las cuentas que dan bien no hace falta bajarlo: no hay nada que explicar.
  const buscarDesde = deCada.filter(x => x.ultimo?.diferencia && x.desde)
    .map(x => x.desde as Momento).sort(antesPrimero)[0] ?? null;

  // Una débito sin unir, o "Transferencia", mueven plata que no se sabe de dónde
  // es: para el cuadre es lo mismo que no haber dicho nada.
  const queNoDicen = todas.filter(c => cuentaQueMueve(c) === null).map(c => c.id);
  const [deCuentas, sueltos, avisos, traspasos] = await Promise.all([
    buscarDesde ? getMovimientosDeCuentas(db, buscarDesde.fecha) : Promise.resolve([]),
    primero ? getMovimientosDeCuentas(db, primero.fecha, queNoDicen) : Promise.resolve([]),
    buscarDesde ? getAvisosDelCuadre(db, buscarDesde.fecha) : Promise.resolve([]),
    getTraspasos(db, { limite: 30 }),
  ]);
  const sinCuenta = sueltos.map((m): MovimientoDeCuenta => ({ ...m, account_id: null }))
    .filter(m => primero !== null && esDelCuadre(m, primero));
  const yaSuelto = new Set(sueltos.map(m => m.ref_id));
  const movimientos = [...deCuentas.filter(m => !yaSuelto.has(m.ref_id)), ...sinCuenta];

  return {
    faltaMigracion: saldos === null,
    cuentas: deCada.map(({ c, inicio, saldo, ultimo, desde }) => {
      const medios = new Set(mediosDeLaCuenta(c.id, todas));
      const digitos = new Set(todas.filter(x => medios.has(x.id) && x.last4).map(x => x.last4));
      return {
        id: c.id, name: c.name, kind: c.kind, last4: c.last4, color: c.color,
        inicio: inicio ? { ...inicio, saldo: centavosDeMonto(c.opening_balance) } : null,
        saldo: saldo === null ? null : centavosDeMonto(saldo),
        ultimo, estado: estadoDe(inicio, ultimo), desde,
        pistas: desde && ultimo?.diferencia
          ? explicar({
            cuenta: { id: c.id, kind: c.kind, inicio }, desde, hasta: ultimo, diferencia: ultimo.diferencia,
            movimientos, avisos: avisos.filter(a => a.ultimos4 !== null && digitos.has(a.ultimos4)),
          })
          : [],
        debitos: todas.filter(x => x.id !== c.id && medios.has(x.id)).map(x => x.name),
      };
    }),
    debitosSinCuenta: todas
      .filter(c => !c.archived && c.kind === 'debit' && !c.account_id)
      .map(c => ({ id: c.id, name: c.name, last4: c.last4 })),
    sinCuenta,
    traspasos,
    historial: historialDe(guardados, todas).slice(0, CUADRES_A_LA_VISTA),
  };
}

const antesPrimero = (a: Momento, b: Momento): number =>
  a.fecha.localeCompare(b.fecha) || (a.hora ?? '').localeCompare(b.hora ?? '');

/** Los avisos del banco desde un día, también los descartados: lo que no se anotó es lo que se busca. */
async function getAvisosDelCuadre(db: Db, desde: string): Promise<AvisoDelCuadre[]> {
  const { filas, error } = await todasLasPaginas((a, b) => db.supabase
    .from('email_movimientos').select('*')
    .eq('user_id', db.userId).gte('fecha', desde)
    .order('fecha', { ascending: false }).order('id')
    .range(a, b));
  if (error) {
    if (faltaLaTabla(error, 'email_movimientos')) return [];
    fallar('No se pudieron leer los avisos del correo', error);
  }
  return filas.map(filaACorreo);
}

// ─── Estados de cuenta del banco ──────────────────────────────────────────────
//
// Leer el PDF es cosa del servidor (`lib/extractos/leer.ts`); todo lo que toca
// la base vive acá y es lo mismo para los dos lados: la web lo llama por
// `/api/statements/*` y el teléfono directo, con su sesión. RLS cuida igual.
//
// La importación en sí es UNA función SQL, `importar_estado_de_cuenta` (0024):
// corre en una sola transacción y vuelve a comprobar todo, así que da lo mismo
// quién la llame. Lo de acá prepara lo que la función no hace —crear la cuenta
// del banco o una categoría que falte— y traduce sus códigos a texto.

/** PostgREST devuelve como mucho mil filas por consulta, y no avisa que cortó. */
const FILAS_POR_PAGINA = 1000;

/**
 * Hasta dónde se pagina antes de dar la consulta por rota. Cien mil
 * movimientos en cuatro meses no son de una persona: es un bucle que no corta.
 */
const MAX_PAGINAS = 100;

type ErrorDeConsulta = { code?: string; message: string };
type Pagina = PromiseLike<{ data: unknown[] | null; error: ErrorDeConsulta | null }>;

/**
 * Todas las filas de una consulta, de a mil.
 *
 * Sin esto la consulta se queda con las primeras mil sin decir nada, y para
 * cotejar eso es lo peor que puede pasar: lo que no vino parece "no anotado" y
 * se ofrece como gasto nuevo. Se pide página tras página hasta que una venga
 * corta. La consulta tiene que venir ordenada por algo único, o dos páginas
 * pueden repetir o saltearse filas.
 */
async function todasLasPaginas(
  pedir: (desde: number, hasta: number) => Pagina,
): Promise<{ filas: Record<string, unknown>[]; error: ErrorDeConsulta | null }> {
  const filas: Record<string, unknown>[] = [];
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina++) {
    const desde = pagina * FILAS_POR_PAGINA;
    const { data, error } = await pedir(desde, desde + FILAS_POR_PAGINA - 1);
    if (error) return { filas, error };
    const lote = (data ?? []) as Record<string, unknown>[];
    filas.push(...lote);
    if (lote.length < FILAS_POR_PAGINA) return { filas, error: null };
  }
  // Cortar callado sería el mismo problema que paginar resuelve.
  throw new Error('La consulta no terminaba de traer filas y se cortó.');
}

/**
 * Pesos a centavos. `amount` es numeric(14,2): llega como número con dos
 * decimales a lo sumo, y el redondeo absorbe el error de la multiplicación
 * (19.99 × 100 da 1998.999…), que en ese rango nunca llega a medio centavo.
 */
function centavosDeMonto(monto: unknown): number {
  return Math.round(Number(monto) * 100);
}

/**
 * Los movimientos entre dos fechas que podrían ser una línea del banco.
 *
 * La misma visibilidad que `getAllTransactions` —lo propio y todo lo de las
 * cuentas compartidas, de cualquier origen—, pero paginado: `getAllTransactions`
 * pide de una vez y PostgREST corta en mil.
 */
async function getMovimientosEntre(db: Db, desde: string, hasta: string): Promise<MovimientoCandidato[]> {
  const cuentas = await misCuentas(db);
  const [res, delSuper] = await Promise.all([
    todasLasPaginas((a, b) => {
      let q = db.supabase.from('transactions').select('*').gte('date', desde).lte('date', hasta);
      q = soloVisibles(q, db.userId, cuentas);
      return q.order('date').order('id').range(a, b);
    }),
    idsDeComprasDelSuper(db, cuentas),
  ]);
  if (res.error) fallar('No se pudieron leer los movimientos', res.error);

  const movimientos = res.filas.map(rowToTransaction);
  await ponerleNombreAlAutor(db, movimientos);

  return movimientos.map(t => ({
    id: t.id,
    type: t.type,
    centavos: centavosDeMonto(t.amount),
    date: t.date,
    description: t.description,
    category: t.category,
    subcategory: t.subcategory ?? null,
    source: t.source,
    ledger_id: t.ledger_id,
    card_id: t.card_id ?? null,
    author_id: t.author_id ?? null,
    author_name: t.author_name ?? null,
    esCompraDelSuper: delSuper.has(t.id),
  }));
}

/**
 * Los movimientos que salieron de cerrar una compra del súper.
 *
 * Se guardan con el total del carrito, que es una estimación: el banco cobra
 * lo del ticket. Por eso el cotejo los busca "parecidos" y no exactos.
 *
 * Todas las compras cerradas, sin recortar por fecha: son una por ida al súper,
 * pocas, y la fecha del movimiento se puede haber editado después.
 */
async function idsDeComprasDelSuper(db: Db, cuentas: string[]): Promise<Set<string>> {
  const { filas, error } = await todasLasPaginas((a, b) => {
    let q = db.supabase.from('shopping_trips').select('*').order('id');
    q = soloVisibles(q, db.userId, cuentas);
    return q.not('transaction_id', 'is', null).range(a, b);
  });
  if (error) {
    // Sin la migración de las compras no hay ninguna: nada que marcar.
    if (faltaLaTabla(error, 'shopping_trips')) return new Set();
    fallar('No se pudieron leer las compras del súper', error);
  }
  return new Set(filas.map(f => f.transaction_id as string));
}

/** Los pagos de tarjeta ya registrados entre dos fechas. Son siempre de quien paga. */
async function getCardPaymentsEntre(db: Db, desde: string, hasta: string): Promise<PagoCandidato[]> {
  const { filas, error } = await todasLasPaginas((a, b) => db.supabase
    .from('card_payments')
    .select('id, card_id, source_card_id, amount, date')
    .eq('user_id', db.userId)
    .gte('date', desde)
    .lte('date', hasta)
    .order('date')
    .order('id')
    .range(a, b));
  if (error) {
    if (faltaLaTabla(error, 'card_payments')) return [];
    fallar('No se pudieron leer los pagos de las tarjetas', error);
  }
  return filas.map(f => ({
    id: f.id as string,
    card_id: f.card_id as string,
    source_card_id: (f.source_card_id as string) ?? null,
    centavos: centavosDeMonto(f.amount),
    date: f.date as string,
  }));
}

/**
 * Las líneas de importaciones anteriores entre dos fechas, de TODAS las
 * cuentas del banco: un movimiento que ya explica una línea de otra cuenta
 * tampoco está libre para esta.
 *
 * Null si la tabla no existe: la migración 0024 todavía no se corrió.
 */
async function getLineasPreviasEntre(db: Db, desde: string, hasta: string): Promise<LineaPrevia[] | null> {
  const { filas, error } = await todasLasPaginas((a, b) => db.supabase
    .from('statement_lines')
    .select('id, line_key, bank, account_last4, decision, kind, match_key, transaction_id, '
      + 'card_payment_id, created_by_import, import_id, date, created_at')
    .eq('user_id', db.userId)
    .gte('date', desde)
    .lte('date', hasta)
    .order('id')
    .range(a, b));
  if (error) {
    if (faltaLaTabla(error, 'statement_lines')) return null;
    fallar('No se pudieron leer las importaciones anteriores', error);
  }
  return filas.map(f => ({
    line_key: f.line_key as string,
    bank: f.bank as string,
    account_last4: f.account_last4 as string,
    decision: f.decision as DecisionGuardada,
    kind: f.kind as ClaseDeLinea,
    match_key: (f.match_key as string) ?? '',
    transaction_id: (f.transaction_id as string) ?? null,
    card_payment_id: (f.card_payment_id as string) ?? null,
    created_by_import: Boolean(f.created_by_import),
    import_id: f.import_id as string,
    date: f.date as string,
    created_at: f.created_at as string,
  }));
}

/** Cuántas decisiones pasadas se miran para aprender. Las de hace años ya no enseñan. */
const LINEAS_PARA_APRENDER = 500;

/**
 * Lo que se decidió antes para cada comercio o contraparte, con la categoría
 * que tiene HOY su movimiento: si la persona lo recategorizó después de
 * importar, la próxima vez se propone la corregida.
 *
 * Null si la tabla no existe.
 */
async function getAprendido(db: Db): Promise<Aprendido[] | null> {
  const { data, error } = await db.supabase
    .from('statement_lines')
    .select('match_key, decision, created_at, transactions(type, category, subcategory, ledger_id)')
    .eq('user_id', db.userId)
    .neq('match_key', '')
    .order('created_at', { ascending: false })
    .limit(LINEAS_PARA_APRENDER);
  if (error) {
    if (faltaLaTabla(error, 'statement_lines')) return null;
    fallar('No se pudo leer lo aprendido de importaciones anteriores', error);
  }

  return ((data ?? []) as Record<string, unknown>[]).map(f => {
    // Objeto o lista de uno, según cómo infiera PostgREST la relación; null si
    // el movimiento se borró o no se ve.
    const tx = (Array.isArray(f.transactions) ? f.transactions[0] : f.transactions) as
      Record<string, unknown> | null | undefined;
    return {
      match_key: f.match_key as string,
      decision: f.decision as DecisionGuardada,
      type: tx ? (tx.type as Aprendido['type']) : null,
      category: tx ? ((tx.category as string) ?? null) : null,
      subcategory: tx ? ((tx.subcategory as string) ?? null) : null,
      ledger_id: tx ? ((tx.ledger_id as string) ?? null) : null,
      created_at: f.created_at as string,
    };
  });
}

/**
 * Todo lo que hace falta para cotejar un estado de cuenta contra lo anotado,
 * en una sola ida a la base.
 *
 * Las ventanas salen de cuánto puede correrse cada cosa respecto de las
 * fechas de entrada del banco: un movimiento del chat se anota el día de la
 * compra (hasta un mes antes de que el banco la asiente) o, si vino del
 * correo, el día en que se leyó (semanas después); un pago de tarjeta, unos
 * días antes o después. Las líneas previas cubren las fechas de transacción
 * de este estado y algo más.
 *
 * Sin la migración 0024 no tira: devuelve `migracionLista: false`, y la
 * pantalla deja leer y revisar pero no importar.
 */
export async function cargarContextoDeExtracto(
  db: Db,
  consulta: ConsultaDeContexto,
): Promise<ContextoDeExtracto> {
  // El teléfono la llama sin ruta en el medio: la validación va acá también.
  // El banco y los 4 no recortan nada —las líneas previas son de todas las
  // cuentas, a propósito—, pero un pedido con ellos mal es un pedido roto.
  const leida = leerConsultaDeContexto(consulta as unknown as Record<string, unknown>);
  if (!leida.ok) throw new Error(leida.error);
  const { desde, hasta } = leida.consulta;

  const [movimientos, pagosDeTarjeta, lineasPrevias, aprendido, cards, settings] = await Promise.all([
    getMovimientosEntre(db, sumarDias(desde, -60), sumarDias(hasta, 35)),
    getCardPaymentsEntre(db, sumarDias(desde, -10), sumarDias(hasta, 10)),
    getLineasPreviasEntre(db, sumarDias(desde, -45), sumarDias(hasta, 45)),
    getAprendido(db),
    // Archivadas incluidas: una cuenta archivada igual puede ser la del estado.
    getCards(db, true),
    getSettings(db),
  ]);

  return {
    migracionLista: lineasPrevias !== null && aprendido !== null,
    movimientos,
    pagosDeTarjeta,
    lineasPrevias: lineasPrevias ?? [],
    aprendido: aprendido ?? [],
    cards,
    moneda: settings.currency,
    yo: db.userId,
  };
}

type FalloDeImportacion = { ok: false; error: string; faltaMigracion?: true };

/**
 * Del error de la función SQL al texto para la persona.
 *
 * La función tira excepciones cuyo mensaje ES el código (`NO_CUADRA`,
 * `YA_ENLAZADO`…): así el texto vive en un solo lugar, `textos.ts`, y no
 * copiado en plpgsql. Lo que no es un código conocido no se muestra crudo: un
 * error de Postgres puede traer la clave de la línea, y la clave tiene el saldo.
 */
function traducirErrorDeImportacion(error: ErrorDeConsulta, funcion: string): FalloDeImportacion {
  if (faltaLaFuncion(error, funcion)) return { ok: false, error: FALTA_MIGRACION, faltaMigracion: true };
  const codigo = (error.message ?? '').trim();
  if (Object.prototype.hasOwnProperty.call(ERRORES_DE_IMPORTACION, codigo)) {
    return { ok: false, error: ERRORES_DE_IMPORTACION[codigo as CodigoDeImportacion] };
  }
  return { ok: false, error: ERROR_DE_IMPORTACION_GENERICO };
}

/**
 * Da de alta la cuenta del banco en la Billetera.
 *
 * Si el nombre ya existe se prueba con los 4 al final ("Ahorro ··3456"). Y si
 * la que choca es ESTA misma cuenta —un reintento después de una importación
 * que falló con la cuenta ya creada—, se usa esa en vez de crear otra igual.
 */
async function crearCuentaDelBanco(
  db: Db, nueva: NuevaCard,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  let error = '';
  for (const name of [nueva.name, `${nueva.name} ··${nueva.last4}`]) {
    const creada = await createCard(db, { ...nueva, name });
    if (creada.ok) return { ok: true, id: creada.card.id };
    error = creada.error;

    const misma = (await getCards(db, true)).find(c =>
      c.name === name && c.last4 === nueva.last4 && (c.kind === 'savings' || c.kind === 'checking'));
    if (misma) return { ok: true, id: misma.id };
  }
  return { ok: false, error };
}

/**
 * Importa un estado de cuenta: todo o nada, y repetible sin duplicar.
 *
 * Primero se arma lo que la función SQL da por hecho —la cuenta del banco, sus
 * últimos 4, las categorías nuevas— y recién después se llama a la función.
 * Si falta la migración se avisa ANTES de crear nada, para no dejar una
 * cuenta o una categoría sueltas de una importación que no se iba a hacer.
 *
 * Nunca cae a anotar los movimientos de a uno con `createTransaction`: sin la
 * tabla de líneas no habría forma de reconocerlos la próxima vez, y subir el
 * mismo PDF los duplicaría.
 */
export async function importarEstadoDeCuenta(
  db: Db,
  pedido: PedidoDeImportacion,
): Promise<{ ok: true; resultado: ResultadoDeImportacion } | FalloDeImportacion> {
  const leido = leerPedidoDeImportacion(pedido as unknown as Record<string, unknown>);
  if (!leido.ok) return { ok: false, error: leido.error };
  const { lineas, cuentaNueva, completarLast4, categoriasNuevas } = leido.pedido;
  const cab = { ...leido.pedido.cab };

  if (cuentaNueva || completarLast4 || categoriasNuevas) {
    const { error } = await db.supabase.from('statement_lines').select('id').limit(1);
    if (error) {
      if (faltaLaTabla(error, 'statement_lines')) return { ok: false, error: FALTA_MIGRACION, faltaMigracion: true };
      fallar('No se pudo preparar la importación', error);
    }
  }

  if (cuentaNueva) {
    const creada = await crearCuentaDelBanco(db, cuentaNueva);
    if (!creada.ok) return creada;
    cab.account_card_id = creada.id;
  }

  if (completarLast4) {
    // Completar, no reemplazar: si la cuenta ya tiene otros 4, no es esta.
    const card = await getCardById(db, completarLast4.card_id);
    if (!card || (card.last4 && card.last4 !== completarLast4.last4)) {
      return { ok: false, error: ERRORES_DE_IMPORTACION.CUENTA_INVALIDA };
    }
    if (!card.last4) {
      const res = await updateCard(db, card.id, { last4: completarLast4.last4 });
      if (!res.ok) return res;
    }
  }

  for (const categoria of categoriasNuevas ?? []) {
    const res = await createCategory(db, categoria);
    // Que ya exista es justo lo que se quería: es un reintento, o alguien de la
    // cuenta compartida la creó mientras se revisaba el estado.
    if ('error' in res && !res.error.includes('ya tiene')) return { ok: false, error: res.error };
  }

  const { data, error } = await db.supabase.rpc('importar_estado_de_cuenta', {
    p_cab: cab,
    p_lineas: lineas,
  });
  if (error) return traducirErrorDeImportacion(error, 'importar_estado_de_cuenta');

  const r = (data ?? {}) as Record<string, unknown>;
  return {
    ok: true,
    resultado: {
      importId: r.import_id as string,
      creados: Number(r.creados ?? 0),
      enlazados: Number(r.enlazados ?? 0),
      pagos: Number(r.pagos ?? 0),
      omitidos: Number(r.omitidos ?? 0),
      yaEstaban: Number(r.ya_estaban ?? 0),
      cardId: cab.account_card_id as string,
    },
  };
}

/**
 * Deshace una importación: borra lo que creó y olvida sus líneas, que vuelven
 * a quedar sin decidir. Lo que solo se enlazó con un movimiento que ya
 * existía no se toca, porque ese lo anotó la persona.
 */
export async function deshacerImportacion(
  db: Db,
  importId: string,
): Promise<{ ok: true; deshechas: number } | { ok: false; error: string }> {
  if (!esUuid(importId)) return { ok: false, error: 'Esa importación no existe.' };

  const { data, error } = await db.supabase.rpc('deshacer_importacion', { p_import: importId });
  if (error) {
    const traducido = traducirErrorDeImportacion(error, 'deshacer_importacion');
    // La función corre en una sola transacción: si falló, no borró nada.
    return {
      ok: false,
      error: traducido.error === ERROR_DE_IMPORTACION_GENERICO ? ERROR_AL_DESHACER : traducido.error,
    };
  }
  return { ok: true, deshechas: Number((data as Record<string, unknown> | null)?.deshechas ?? 0) };
}

// ─── Lista de compras: la plantilla ───────────────────────────────────────────

function rowToShoppingList(row: Record<string, unknown>): ShoppingList {
  return {
    id: row.id as string,
    ledger_id: (row.ledger_id as string) ?? null,
    name: row.name as string,
    created_at: row.created_at as string,
  };
}

function rowToShoppingItem(row: Record<string, unknown>): ShoppingItem {
  return {
    id: row.id as string,
    list_id: row.list_id as string,
    name: row.name as string,
    category: (row.category as string) || 'Otros',
    quantity: Number(row.quantity),
    unit: (row.unit as string) || 'unidad',
    unit_price: Number(row.unit_price),
    created_at: row.created_at as string,
  };
}

export async function getShoppingLists(
  db: Db, ledgerId?: string | null,
): Promise<ShoppingListWithTotals[]> {
  // Sin filtrar por `user_id`: en una cuenta compartida la lista la arma uno y
  // la usa el otro. RLS ya recorta a lo visible.
  let q = db.supabase.from('shopping_lists').select('*').order('created_at', { ascending: false });
  if (ledgerId) q = q.eq('ledger_id', ledgerId);
  q = soloVisibles(q, db.userId, await misCuentas(db));

  const { data, error } = await q;
  if (error) fallar('No se pudieron leer las listas', error);

  const listas = (data ?? []).map(rowToShoppingList);
  if (listas.length === 0) return [];

  const { data: tot, error: errTot } = await db.supabase
    .rpc('shopping_list_totals', { p_list: listas.map(l => l.id) });
  if (errTot) fallar('No se pudieron calcular los totales', errTot);

  const mapa = new Map(
    ((tot ?? []) as Record<string, unknown>[])
      .map(f => [f.list_id as string, { total: Number(f.total ?? 0), items: Number(f.items ?? 0) }]),
  );
  return listas.map(l => ({ ...l, ...(mapa.get(l.id) ?? { total: 0, items: 0 }) }));
}

export async function getShoppingList(db: Db, id: string): Promise<ShoppingListDetail | null> {
  const { data, error } = await db.supabase
    .from('shopping_lists').select('*').eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la lista', error);
  if (!data) return null;
  // RLS ya filtró en la web; con la service role no filtra nada.
  if (!(await puedoVer(db, data))) return null;

  const { data: items, error: errItems } = await db.supabase
    .from('shopping_items').select('*').eq('list_id', id).order('created_at');
  if (errItems) fallar('No se pudieron leer los artículos', errItems);

  const articulos = (items ?? []).map(rowToShoppingItem);
  return {
    ...rowToShoppingList(data),
    articulos,
    total: articulos.reduce((s, a) => s + a.quantity * a.unit_price, 0),
    items: articulos.length,
  };
}

export async function createShoppingList(
  db: Db, datos: { name: string; ledger_id: string | null },
): Promise<ShoppingList> {
  const { data, error } = await db.supabase
    .from('shopping_lists')
    .insert({ user_id: db.userId, name: datos.name, ledger_id: datos.ledger_id })
    .select()
    .single();
  if (error) fallar('No se pudo crear la lista', error);
  return rowToShoppingList(data);
}

export async function updateShoppingList(
  db: Db, id: string, cambios: { name?: string; ledger_id?: string | null },
): Promise<ShoppingList | null> {
  const campos: Record<string, unknown> = {};
  if (cambios.name !== undefined) campos.name = cambios.name;
  if (cambios.ledger_id !== undefined) campos.ledger_id = cambios.ledger_id;
  if (!(await getShoppingList(db, id))) return null;

  const { data, error } = await db.supabase
    .from('shopping_lists').update(campos).eq('id', id).select().maybeSingle();
  if (error) fallar('No se pudo actualizar la lista', error);
  return data ? rowToShoppingList(data) : null;
}

export async function deleteShoppingList(db: Db, id: string): Promise<boolean> {
  if (!(await getShoppingList(db, id))) return false;

  const { data, error } = await db.supabase
    .from('shopping_lists').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar la lista', error);
  return (data ?? []).length > 0;
}

export async function addShoppingItem(
  db: Db,
  listId: string,
  datos: { name: string; category: string; quantity: number; unit: string; unit_price: number },
): Promise<ShoppingItem> {
  // El artículo no tiene dueño propio: hereda el de su lista, así que el
  // permiso se comprueba ahí. Sin esto, con la service role se podría escribir
  // en la lista de cualquiera pasando su id.
  if (!(await getShoppingList(db, listId))) throw new Error('No tenés acceso a esa lista');

  const { data, error } = await db.supabase
    .from('shopping_items').insert({ list_id: listId, ...datos }).select().single();
  if (error) fallar('No se pudo agregar el artículo', error);
  return rowToShoppingItem(data);
}

export async function updateShoppingItem(
  db: Db, id: string, cambios: Partial<Omit<ShoppingItem, 'id' | 'list_id' | 'created_at'>>,
): Promise<ShoppingItem | null> {
  if (!(await padreVisible(db, 'shopping_items', 'list_id', id, getShoppingList))) return null;

  const campos: Record<string, unknown> = {};
  for (const clave of ['name', 'category', 'quantity', 'unit', 'unit_price'] as const) {
    if (cambios[clave] !== undefined) campos[clave] = cambios[clave];
  }
  const { data, error } = await db.supabase
    .from('shopping_items').update(campos).eq('id', id).select().maybeSingle();
  if (error) fallar('No se pudo actualizar el artículo', error);
  return data ? rowToShoppingItem(data) : null;
}

export async function deleteShoppingItem(db: Db, id: string): Promise<boolean> {
  if (!(await padreVisible(db, 'shopping_items', 'list_id', id, getShoppingList))) return false;

  const { data, error } = await db.supabase
    .from('shopping_items').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar el artículo', error);
  return (data ?? []).length > 0;
}

// ─── Lista de compras: la compra real ─────────────────────────────────────────

function rowToTrip(row: Record<string, unknown>): ShoppingTrip {
  return {
    id: row.id as string,
    ledger_id: (row.ledger_id as string) ?? null,
    list_id: (row.list_id as string) ?? null,
    name: row.name as string,
    date: row.date as string,
    closed: Boolean(row.closed),
    paid_amount: row.paid_amount == null ? null : Number(row.paid_amount),
    transaction_id: (row.transaction_id as string) ?? null,
    created_at: row.created_at as string,
  };
}

function rowToTripItem(row: Record<string, unknown>): ShoppingTripItem {
  return {
    id: row.id as string,
    trip_id: row.trip_id as string,
    name: row.name as string,
    category: (row.category as string) || 'Otros',
    quantity: Number(row.quantity),
    unit: (row.unit as string) || 'unidad',
    unit_price: Number(row.unit_price),
    checked: Boolean(row.checked),
    planned_quantity: row.planned_quantity == null ? null : Number(row.planned_quantity),
    planned_unit_price: row.planned_unit_price == null ? null : Number(row.planned_unit_price),
    created_at: row.created_at as string,
  };
}

const SIN_TOTALES = {
  total: 0, checkedTotal: 0, plannedTotal: 0, unplannedTotal: 0,
  items: 0, checkedItems: 0, unplannedItems: 0,
};

async function totalesDeCompras(db: Db, ids: string[]) {
  const mapa = new Map<string, typeof SIN_TOTALES>();
  if (ids.length === 0) return mapa;

  const { data, error } = await db.supabase.rpc('shopping_trip_totals', { p_trip: ids });
  if (error) fallar('No se pudieron calcular los totales de la compra', error);

  for (const f of (data ?? []) as Record<string, unknown>[]) {
    mapa.set(f.trip_id as string, {
      total: Number(f.total ?? 0),
      checkedTotal: Number(f.checked_total ?? 0),
      plannedTotal: Number(f.planned_total ?? 0),
      unplannedTotal: Number(f.unplanned_total ?? 0),
      items: Number(f.items ?? 0),
      checkedItems: Number(f.checked_items ?? 0),
      unplannedItems: Number(f.unplanned_items ?? 0),
    });
  }
  return mapa;
}

export async function getShoppingTrips(
  db: Db, opciones?: { ledgerId?: string | null; incluirCerradas?: boolean },
): Promise<ShoppingTripWithTotals[]> {
  let q = db.supabase.from('shopping_trips').select('*').order('date', { ascending: false });
  if (opciones?.ledgerId) q = q.eq('ledger_id', opciones.ledgerId);
  if (!opciones?.incluirCerradas) q = q.eq('closed', false);
  q = soloVisibles(q, db.userId, await misCuentas(db));

  const { data, error } = await q;
  if (error) fallar('No se pudieron leer las compras', error);

  const compras = (data ?? []).map(rowToTrip);
  const totales = await totalesDeCompras(db, compras.map(c => c.id));
  return compras.map(c => ({ ...c, ...(totales.get(c.id) ?? SIN_TOTALES) }));
}

export async function getShoppingTrip(db: Db, id: string): Promise<ShoppingTripDetail | null> {
  const { data, error } = await db.supabase
    .from('shopping_trips').select('*').eq('id', id).maybeSingle();
  if (error) fallar('No se pudo leer la compra', error);
  if (!data) return null;
  if (!(await puedoVer(db, data))) return null;

  const [itemsRes, totales] = await Promise.all([
    db.supabase.from('shopping_trip_items').select('*').eq('trip_id', id).order('created_at'),
    totalesDeCompras(db, [id]),
  ]);
  if (itemsRes.error) fallar('No se pudieron leer los artículos', itemsRes.error);

  return {
    ...rowToTrip(data),
    ...(totales.get(id) ?? SIN_TOTALES),
    articulos: (itemsRes.data ?? []).map(rowToTripItem),
  };
}

/**
 * Arranca una compra, copiando una lista si se indica.
 *
 * La copia es el punto de todo esto: desde acá los precios y las cantidades son
 * de esta compra y de ninguna otra. La lista queda intacta para la próxima vez,
 * y `planned_*` guarda con qué números se salió de casa.
 */
export async function iniciarCompra(
  db: Db,
  datos: { name: string; date: string; ledger_id: string | null; list_id?: string | null },
): Promise<{ ok: true; compra: ShoppingTrip } | { ok: false; error: string }> {
  if (datos.ledger_id && !(await getLedgerRole(db, datos.ledger_id))) {
    return { ok: false, error: 'No tenés acceso a esa cuenta.' };
  }

  const { data, error } = await db.supabase
    .from('shopping_trips')
    .insert({
      user_id: db.userId,
      ledger_id: datos.ledger_id,
      list_id: datos.list_id ?? null,
      name: datos.name,
      date: datos.date,
    })
    .select()
    .single();
  if (error) fallar('No se pudo iniciar la compra', error);
  const compra = rowToTrip(data);

  if (datos.list_id) {
    const lista = await getShoppingList(db, datos.list_id);
    if (lista && lista.articulos.length > 0) {
      const { error: errCopia } = await db.supabase.from('shopping_trip_items').insert(
        lista.articulos.map(a => ({
          trip_id: compra.id,
          name: a.name,
          category: a.category,
          quantity: a.quantity,
          unit: a.unit,
          unit_price: a.unit_price,
          planned_quantity: a.quantity,
          planned_unit_price: a.unit_price,
        })),
      );
      if (errCopia) fallar('Se creó la compra pero no se copió la lista', errCopia);
    }
  }

  return { ok: true, compra };
}

export async function addTripItem(
  db: Db,
  tripId: string,
  datos: { name: string; category: string; quantity: number; unit: string; unit_price: number },
): Promise<ShoppingTripItem> {
  if (!(await getShoppingTrip(db, tripId))) throw new Error('No tenés acceso a esa compra');

  // Sin `planned_*`: lo que se agrega en el súper no estaba planeado, y eso es
  // justamente lo que después se quiere ver.
  const { data, error } = await db.supabase
    .from('shopping_trip_items').insert({ trip_id: tripId, ...datos }).select().single();
  if (error) fallar('No se pudo agregar el artículo', error);
  return rowToTripItem(data);
}

export async function updateTripItem(
  db: Db,
  id: string,
  cambios: Partial<Pick<ShoppingTripItem, 'name' | 'category' | 'quantity' | 'unit' | 'unit_price' | 'checked'>>,
): Promise<ShoppingTripItem | null> {
  if (!(await padreVisible(db, 'shopping_trip_items', 'trip_id', id, getShoppingTrip))) return null;

  const campos: Record<string, unknown> = {};
  for (const clave of ['name', 'category', 'quantity', 'unit', 'unit_price', 'checked'] as const) {
    if (cambios[clave] !== undefined) campos[clave] = cambios[clave];
  }
  const { data, error } = await db.supabase
    .from('shopping_trip_items').update(campos).eq('id', id).select().maybeSingle();
  if (error) fallar('No se pudo actualizar el artículo', error);
  return data ? rowToTripItem(data) : null;
}

export async function deleteTripItem(db: Db, id: string): Promise<boolean> {
  if (!(await padreVisible(db, 'shopping_trip_items', 'trip_id', id, getShoppingTrip))) return false;

  const { data, error } = await db.supabase
    .from('shopping_trip_items').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar el artículo', error);
  return (data ?? []).length > 0;
}

export async function deleteShoppingTrip(db: Db, id: string): Promise<boolean> {
  if (!(await getShoppingTrip(db, id))) return false;

  const { data, error } = await db.supabase
    .from('shopping_trips').delete().eq('id', id).select('id');
  if (error) fallar('No se pudo eliminar la compra', error);
  return (data ?? []).length > 0;
}

/**
 * Cierra la compra y la convierte en un gasto.
 *
 * Cobra solo lo tildado, salvo que se corrija el monto: en la caja aparecen
 * impuestos, ofertas y precios distintos a los de la góndola, y lo que vale es
 * el ticket.
 */
export async function cerrarCompra(
  db: Db,
  id: string,
  datos: { category: string; card_id?: string | null; amount?: number },
): Promise<{ ok: true; compra: ShoppingTrip; transaction: Transaction } | { ok: false; error: string }> {
  const compra = await getShoppingTrip(db, id);
  if (!compra) return { ok: false, error: 'Esa compra no existe.' };
  if (compra.closed) return { ok: false, error: 'Esa compra ya está cerrada.' };
  if (!compra.ledger_id) return { ok: false, error: 'Elegí en qué cuenta registrar el gasto.' };
  if (compra.checkedItems === 0) {
    return { ok: false, error: 'No tildaste ningún artículo, así que no hay nada que cobrar.' };
  }

  const rol = await getLedgerRole(db, compra.ledger_id);
  if (!rol) return { ok: false, error: 'No tenés acceso a esa cuenta.' };
  const cuenta = await getLedgerById(db, compra.ledger_id);

  const cobrado = datos.amount !== undefined ? datos.amount : compra.checkedTotal;

  // `getCardById` filtra por dueño, así que esto también valida que la tarjeta
  // sea suya. El nombre se guarda junto al id para que el movimiento conserve
  // con qué se pagó aunque después borren la tarjeta.
  const tarjeta = datos.card_id ? await getCardById(db, datos.card_id) : null;
  if (datos.card_id && !tarjeta) return { ok: false, error: 'Esa tarjeta no existe.' };

  const transaction = await createTransaction(db, {
    ledger_id: compra.ledger_id,
    type: 'expense',
    scope: cuenta?.type ?? 'personal',
    amount: cobrado,
    category: datos.category,
    description: compra.name,
    date: compra.date,
    source: 'manual',
    receipt_url: null,
    payment_method: tarjeta?.name ?? null,
    card_id: tarjeta?.id ?? null,
  });

  const { data, error } = await db.supabase
    .from('shopping_trips')
    .update({ closed: true, transaction_id: transaction.id, paid_amount: cobrado })
    .eq('id', id)
    .select()
    .single();
  if (error) fallar('Se registró el gasto pero no se pudo cerrar la compra', error);

  return { ok: true, compra: rowToTrip(data), transaction };
}

/**
 * Guarda los precios de la compra en la lista de la que salió.
 *
 * Es el camino de vuelta, y es explícito a propósito: la lista no se actualiza
 * sola porque uno pagó más caro un día puntual, pero cuando el precio nuevo vino
 * para quedarse, actualizar a mano artículo por artículo no lo hace nadie.
 */
export async function actualizarPreciosDeLista(
  db: Db, tripId: string,
): Promise<{ ok: true; actualizados: number } | { ok: false; error: string }> {
  const compra = await getShoppingTrip(db, tripId);
  if (!compra) return { ok: false, error: 'Esa compra no existe.' };
  if (!compra.list_id) return { ok: false, error: 'Esta compra no salió de ninguna lista.' };

  const lista = await getShoppingList(db, compra.list_id);
  if (!lista) return { ok: false, error: 'La lista de la que salió ya no existe.' };

  // Solo lo tildado y con precio: un artículo que no se compró no dice nada
  // sobre cuánto cuesta hoy.
  let actualizados = 0;
  for (const a of compra.articulos.filter(x => x.checked && x.unit_price > 0)) {
    const enLista = lista.articulos.find(
      l => l.name.trim().toLowerCase() === a.name.trim().toLowerCase(),
    );
    if (!enLista || enLista.unit_price === a.unit_price) continue;
    await updateShoppingItem(db, enLista.id, { unit_price: a.unit_price });
    actualizados++;
  }

  return { ok: true, actualizados };
}

// ─── Notificaciones push ──────────────────────────────────────────────────────
//
// Sin la migración 0029 no hay tablas: las horas valen las de por defecto y no
// hay suscripciones, en vez de romper la pantalla de configuración.

function filaAAjustesDePush(f: Record<string, unknown> | null): AjustesDePush {
  if (!f) return { ...AJUSTES_DE_PUSH_POR_DEFECTO, horas: [...AJUSTES_DE_PUSH_POR_DEFECTO.horas] };
  return {
    horas: Array.isArray(f.horas) ? (f.horas as unknown[]).map(Number).sort((a, b) => a - b) : [...AJUSTES_DE_PUSH_POR_DEFECTO.horas],
    correo: f.correo !== false,
  };
}

export async function getAjustesDePush(db: Db): Promise<AjustesDePush> {
  const { data, error } = await db.supabase
    .from('push_ajustes').select('horas, correo').eq('user_id', db.userId).maybeSingle();
  if (error) {
    if (faltaLaTabla(error, 'push_ajustes')) return filaAAjustesDePush(null);
    fallar('No se pudieron leer los ajustes de las notificaciones', error);
  }
  return filaAAjustesDePush(data as Record<string, unknown> | null);
}

/** Las horas ya vienen revisadas por `leerAjustesDePush`. */
export async function guardarAjustesDePush(db: Db, cambios: Partial<AjustesDePush>): Promise<AjustesDePush> {
  const nuevo = { ...(await getAjustesDePush(db)), ...cambios };
  const { error } = await db.supabase.from('push_ajustes').upsert(
    { user_id: db.userId, horas: nuevo.horas, correo: nuevo.correo, updated_at: new Date().toISOString() },
    { onConflict: 'user_id' },
  );
  if (error) {
    if (faltaLaTabla(error, 'push_ajustes')) throw new Error(FALTA_MIGRACION_PUSH);
    fallar('No se pudieron guardar los ajustes de las notificaciones', error);
  }
  return nuevo;
}

export const FALTA_MIGRACION_PUSH =
  'Falta actualizar la base de datos (migración 0029) para guardar las notificaciones.';

/** Guarda la suscripción de este aparato. Si ya estaba, renueva sus claves. */
export async function guardarSuscripcionDePush(db: Db, s: SuscripcionDePush): Promise<void> {
  const { error } = await db.supabase.from('push_suscripciones').upsert(
    { user_id: db.userId, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth, dispositivo: s.dispositivo },
    { onConflict: 'user_id,endpoint' },
  );
  if (error) {
    if (faltaLaTabla(error, 'push_suscripciones')) throw new Error(FALTA_MIGRACION_PUSH);
    fallar('No se pudo guardar la suscripción', error);
  }
}

export async function borrarSuscripcionDePush(db: Db, endpoint: string): Promise<void> {
  const { error } = await db.supabase
    .from('push_suscripciones').delete().eq('user_id', db.userId).eq('endpoint', endpoint);
  if (error && !faltaLaTabla(error, 'push_suscripciones')) fallar('No se pudo borrar la suscripción', error);
}

export interface SuscripcionGuardada extends SuscripcionDePush {
  id: string;
}

export async function getSuscripcionesDePush(db: Db): Promise<SuscripcionGuardada[]> {
  const { data, error } = await db.supabase
    .from('push_suscripciones').select('id, endpoint, p256dh, auth, dispositivo').eq('user_id', db.userId);
  if (error) {
    if (faltaLaTabla(error, 'push_suscripciones')) return [];
    fallar('No se pudieron leer las suscripciones', error);
  }
  return (data ?? []) as SuscripcionGuardada[];
}

export async function contarSuscripcionesDePush(db: Db): Promise<number> {
  const { count, error } = await db.supabase
    .from('push_suscripciones').select('id', { count: 'exact', head: true }).eq('user_id', db.userId);
  if (error) {
    if (faltaLaTabla(error, 'push_suscripciones')) return 0;
    fallar('No se pudieron contar las suscripciones', error);
  }
  return count ?? 0;
}

/** Una que el servicio de push dio por muerta (el permiso se quitó, la app se borró). */
export async function borrarSuscripcionPorId(db: Db, id: string): Promise<void> {
  await db.supabase.from('push_suscripciones').delete().eq('user_id', db.userId).eq('id', id);
}

export async function marcarEnvioDePush(db: Db, id: string): Promise<void> {
  await db.supabase.from('push_suscripciones')
    .update({ ultimo_envio: new Date().toISOString() }).eq('user_id', db.userId).eq('id', id);
}

/**
 * Reserva un envío. Devuelve false si ya estaba reservado. SOLO SERVIDOR: la
 * tabla no la ve nadie con sesión.
 *
 * El candado es la clave primaria y no una consulta previa: entre mirar y
 * escribir puede meterse otra corrida del cron.
 */
export async function reservarEnvioDePush(db: Db, clave: string): Promise<boolean> {
  const { data, error } = await db.supabase.from('push_enviados')
    .upsert({ user_id: db.userId, clave }, { onConflict: 'user_id,clave', ignoreDuplicates: true })
    .select('clave');
  if (error) fallar('No se pudo reservar el envío', error);
  return (data ?? []).length > 0;
}

export async function liberarEnvioDePush(db: Db, clave: string): Promise<void> {
  await db.supabase.from('push_enviados').delete().eq('user_id', db.userId).eq('clave', clave);
}
