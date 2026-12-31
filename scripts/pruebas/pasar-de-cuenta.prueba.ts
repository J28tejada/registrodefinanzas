/**
 * Pasar movimientos de una cuenta propia a otra, y devolverlos.
 *
 * Dos partes: las reglas (`lib/pasar-de-cuenta.ts`), que son puras, y lo que
 * hace `lib/db.ts` contra una base en memoria que NO aplica RLS, como la service
 * role: lo que frena acá lo frena el código. Que RLS lo frene además, y que los
 * saldos y presupuestos de las dos cuentas cierren, se prueba en Postgres:
 * scripts/pg/pasar-de-cuenta.prueba.sql.
 *
 * Todo inventado: el repo es público.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { crear } from './aserciones';
import { devolverDeCuenta, pasarDeCuenta } from '@/lib/db';
import type { Db } from '@/lib/db';
import { cuentasMasUsadas } from '@/lib/correos/sugerir';
import type { Category, Transaction } from '@/lib/types';
import {
  categoriaAlPasar, eleccionInicial, explicarCategoria, leerPedidoDePase, leerPedidoDeVuelta, losQueSePasan,
  MAX_POR_PASE, PedidoDePase, previaDelPase, textoDeDevueltos, textoDeElegidos, textoDeLoElegido, textoDePasados,
} from '@/lib/pasar-de-cuenta';

const t = crear('pasar-de-cuenta');

const YO = '00000000-0000-4000-8000-00000000000a';
const PAREJA = '00000000-0000-4000-8000-00000000000b';
const PERSONAL = '20000000-0000-4000-8000-000000000001';
const TALLER = '20000000-0000-4000-8000-000000000002';
const CASA = '20000000-0000-4000-8000-000000000003';
const AJENA = '20000000-0000-4000-8000-000000000009';
const idDe = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const cat = (id: string, ledger_id: string, name: string, type: Category['type'], parent_id: string | null = null): Category =>
  ({ id, ledger_id, name, type, origen: 'app', parent_id, icon: null, color: null, created_at: '' });

const DEL_TALLER = [
  cat('t1', TALLER, 'Transporte', 'expense'), cat('t2', TALLER, 'Equipo', 'expense'),
  cat('t3', TALLER, 'Software', 'expense', 't2'), cat('t4', TALLER, 'Ventas', 'income'),
];

// ─── La categoría en la cuenta nueva ──────────────────────────────────────────

const tx = (category: string, subcategory: string | null = null, type: Transaction['type'] = 'expense') =>
  ({ type, category, subcategory });

t.igual('la misma, si allá existe', categoriaAlPasar(tx('Transporte'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Transporte', subcategory: null });
t.igual('con el nombre como está guardado allá', categoriaAlPasar(tx('transporte'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Transporte', subcategory: null });
t.igual('la subcategoría que allá no existe se cae sola', categoriaAlPasar(tx('Transporte', 'Peaje'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Transporte', subcategory: null });
t.igual('la subcategoría que sí existe se queda', categoriaAlPasar(tx('Equipo', 'Software'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Equipo', subcategory: 'Software' });
t.igual('la que allá no existe queda por asignar', categoriaAlPasar(tx('Suscripciones', 'Software'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Por asignar', subcategory: null });
t.igual('el mismo nombre pero de ingreso no sirve para un gasto', categoriaAlPasar(tx('Ventas'), { modo: 'misma' }, DEL_TALLER),
  { category: 'Por asignar', subcategory: null });
t.igual('por asignar sigue por asignar', categoriaAlPasar(tx('Por asignar'), undefined, DEL_TALLER),
  { category: 'Por asignar', subcategory: null });
t.igual('la elegida gana sobre la que tenía',
  categoriaAlPasar(tx('Transporte'), { modo: 'elegida', category: 'Equipo', subcategory: 'Software' }, DEL_TALLER),
  { category: 'Equipo', subcategory: 'Software' });
t.igual('una elegida que no existe allá no se inventa',
  categoriaAlPasar(tx('Transporte'), { modo: 'elegida', category: 'Hogar', subcategory: null }, DEL_TALLER), null);

// ─── La previa y con qué arranca ───
const previa = previaDelPase([tx('Transporte'), tx('Suscripciones'), tx('Por asignar'), tx('Freelance', null, 'income')], DEL_TALLER);
t.igual('cuenta por tipo cuántos conservan la suya', previa, [
  { tipo: 'expense', cantidad: 3, conservan: 1, sinCategoriaAlla: 2 },
  { tipo: 'income', cantidad: 1, conservan: 0, sinCategoriaAlla: 1 },
]);
t.igual('si a alguno le sirve, arranca en la misma', eleccionInicial(previa[0]), { modo: 'misma' });
t.igual('si a ninguno, en por asignar', eleccionInicial(previa[1]), { modo: 'elegida', category: 'Por asignar', subcategory: null });
t.cierto('y avisa cuántos quedan pendientes', explicarCategoria(previa[0], { modo: 'misma' }).startsWith('2 quedan en Por asignar'));
t.igual('los que ya están allá no se pasan', losQueSePasan([{ ledger_id: TALLER }, { ledger_id: PERSONAL }], TALLER).length, 1);

// ─── Los textos ───
const dinero = (n: number) => `$${n.toFixed(2)}`;
t.igual('gastos e ingresos por separado, en centavos',
  textoDeLoElegido([{ type: 'expense', amount: 0.1 }, { type: 'expense', amount: 0.2 }, { type: 'income', amount: 5 }], dinero),
  '3 movimientos · gastos $0.30 · ingresos $5.00');
t.igual('dice cuántos no se ven', textoDeElegidos(5, 2), '5 elegidos, 2 fuera de esta lista');
t.igual('el cartel de uno', textoDePasados({ pasados: 1, porAsignar: 1, aviso: '' }, 'Taller'), '1 movimiento pasó a Taller. Quedó en Por asignar.');
t.igual('el de varios', textoDePasados({ pasados: 3, porAsignar: 1, aviso: '' }, 'Taller'), '3 movimientos pasaron a Taller. 1 quedó en Por asignar.');
t.igual('el de deshacer', textoDeDevueltos({ devueltos: 2, aviso: '' }), '2 movimientos volvieron a su cuenta, con la categoría que tenían.');

// ─── Lo que entra ───
const error = (r: { ok: boolean; error?: string }) => (r.ok ? '' : r.error ?? '');
t.cierto('sin cuenta no', error(leerPedidoDePase({ ids: [idDe(1)] })).includes('cuenta'));
t.cierto('sin movimientos no', error(leerPedidoDePase({ ids: [], ledger_id: TALLER })).includes('al menos un'));
t.cierto('un id que no es un id no', !leerPedidoDePase({ ids: ['1 or 1=1'], ledger_id: TALLER }).ok);
t.cierto('demasiados no', !leerPedidoDePase({ ids: Array.from({ length: MAX_POR_PASE + 1 }, (_, i) => idDe(i)), ledger_id: TALLER }).ok);
t.cierto('una elección rota no', !leerPedidoDePase({ ids: [idDe(1)], ledger_id: TALLER, categorias: { expense: { modo: 'elegida' } } }).ok);
const doble = leerPedidoDePase({ ids: [idDe(1), idDe(1)], ledger_id: TALLER });
t.igual('el mismo dos veces cuenta una', doble.ok && doble.pedido.ids.length, 1);
t.cierto('una vuelta sin categoría no', !leerPedidoDeVuelta({ ledger_id: TALLER, anteriores: [{ id: idDe(1), ledger_id: PERSONAL }] }).ok);

// ─── Dónde caen los avisos del correo ───
// Pasar un aviso al negocio no puede llevarse atrás a los que lleguen después.
t.igual('gana la de la mayoría, no la del último', cuentasMasUsadas([TALLER, PERSONAL, PERSONAL, null]), [PERSONAL, TALLER]);
t.igual('en un empate, la del más reciente', cuentasMasUsadas([TALLER, PERSONAL]), [TALLER, PERSONAL]);
t.igual('sin avisos, ninguna', cuentasMasUsadas([null]), []);

// ─── Contra una base en memoria ───────────────────────────────────────────────

type Fila = Record<string, unknown>;

/** Lo justo de supabase-js para estas funciones, sobre tablas en memoria y SIN RLS. */
function baseEnMemoria(op: { fallarEnLaTanda?: number } = {}) {
  const movimiento = (n: number, campos: Fila): Fila => ({
    id: idDe(n), user_id: YO, ledger_id: PERSONAL, type: 'expense', scope: 'personal', amount: 100, category: 'Transporte',
    subcategory: null, description: `Inventado ${n}`, date: '2026-03-10', hora: '08:15:00', source: 'ai', card_id: 'tj-1',
    payment_method: 'Visa inventada', receipt_url: null, created_at: '2026-03-10T12:00:00Z', ...campos,
  });
  const tablas: Record<string, Fila[]> = {
    ledgers: [
      { id: PERSONAL, user_id: YO, name: 'Personal', color: 'green', type: 'personal' },
      { id: TALLER, user_id: YO, name: 'Taller', color: 'blue', type: 'business' },
      { id: CASA, user_id: YO, name: 'Casa', color: 'purple', type: 'personal' },
      { id: AJENA, user_id: PAREJA, name: 'Ajena', color: 'red', type: 'personal' },
    ],
    ledger_members: [
      { ledger_id: PERSONAL, user_id: YO, role: 'owner' }, { ledger_id: TALLER, user_id: YO, role: 'owner' },
      { ledger_id: CASA, user_id: YO, role: 'owner' }, { ledger_id: CASA, user_id: PAREJA, role: 'member' },
      { ledger_id: AJENA, user_id: PAREJA, role: 'owner' },
    ],
    categories: [...DEL_TALLER, cat('p1', PERSONAL, 'Transporte', 'expense'), cat('c1', CASA, 'Transporte', 'expense')] as unknown as Fila[],
    transactions: [
      movimiento(1, { subcategory: 'Peaje' }),
      movimiento(2, { category: 'Suscripciones', subcategory: 'Software', amount: 250.5 }),
      movimiento(3, { type: 'income', category: 'Freelance', amount: 8000, card_id: null, payment_method: null }),
      movimiento(4, { ledger_id: TALLER, scope: 'business' }),
      movimiento(5, { ledger_id: AJENA, user_id: PAREJA }),
      movimiento(6, { ledger_id: CASA, user_id: PAREJA }),
      ...Array.from({ length: 250 }, (_, i) => movimiento(100 + i, { amount: 1 })),
    ],
  };
  let escrituras = 0;

  const desde = (tabla: string) => {
    const filtros: ((f: Fila) => boolean)[] = [];
    let cambio: Fila | null = null;
    let uno = false;
    const resolver = () => {
      const filas = (tablas[tabla] ?? []).filter(f => filtros.every(ok => ok(f)));
      if (cambio) {
        escrituras++;
        if (op.fallarEnLaTanda === escrituras) return { data: null, error: { message: 'se cortó' } };
        for (const f of filas) Object.assign(f, cambio);
      }
      const data = filas.map(f => ({ ...f }));
      return { data: uno ? data[0] ?? null : data, error: null };
    };
    const q = {
      select: () => q, order: () => q,
      update: (c: Fila) => { cambio = c; return q; },
      eq: (c: string, v: unknown) => { filtros.push(f => f[c] === v); return q; },
      in: (c: string, v: unknown[]) => {
        // Una dirección con cientos de ids la rechaza el servidor de verdad.
        if (v.length > 100) t.falla(`${tabla}: ${v.length} ids en una sola consulta`);
        filtros.push(f => v.includes(f[c])); return q;
      },
      maybeSingle: () => { uno = true; return q; },
      then: (bien: (r: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve().then(resolver).then(bien, mal),
    };
    return q;
  };

  const db: Db = { supabase: { from: desde } as unknown as SupabaseClient, userId: YO };
  const mov = (n: number) => tablas.transactions.find(f => f.id === idDe(n))!;
  const saldo = (cuenta: string) => tablas.transactions.filter(f => f.ledger_id === cuenta)
    .reduce((s, f) => s + (f.type === 'income' ? 1 : -1) * Math.round((f.amount as number) * 100), 0) / 100;
  return { db, tablas, mov, saldo, foto: () => JSON.stringify(tablas.transactions) };
}

const pedido = (ns: number[], ledger_id = TALLER, categorias: PedidoDePase['categorias'] = {}): PedidoDePase =>
  ({ ids: ns.map(idDe), ledger_id, categorias });

async function probarLaBase() {
  const b = baseEnMemoria();
  const antes = b.foto();
  const [personal, taller] = [b.saldo(PERSONAL), b.saldo(TALLER)];
  const viejo = { ...b.mov(2) };

  const r = await pasarDeCuenta(b.db, pedido([1, 2, 3, 4], TALLER, {
    income: { modo: 'elegida', category: 'Ventas', subcategory: null },
  }));
  if (!r.ok) { t.falla(`no pasó: ${r.error}`); return; }
  t.igual('pasan los tres; el que ya estaba no cuenta', [r.pasados, r.porAsignar, r.aviso], [3, 1, '']);
  t.igual('la categoría que existe allá se queda, sin el detalle que no', [b.mov(1).category, b.mov(1).subcategory], ['Transporte', null]);
  t.igual('la que no existe queda por asignar', [b.mov(2).category, b.mov(2).subcategory], ['Por asignar', null]);
  t.igual('la elegida para los ingresos', b.mov(3).category, 'Ventas');
  t.igual('el ámbito lo decide la cuenta', [b.mov(1).scope, b.mov(3).scope], ['business', 'business']);
  const { ledger_id: _l, scope: _s, category: _c, subcategory: _d, ...resto } = b.mov(2);
  const { ledger_id: _l2, scope: _s2, category: _c2, subcategory: _d2, ...restoViejo } = viejo;
  t.igual('fecha, hora, monto, tarjeta, descripción y origen no se tocan', resto, restoViejo);
  t.igual('lo que deja una cuenta entra en la otra',
    [b.saldo(PERSONAL), b.saldo(TALLER)], [personal + 350.5 - 8000, taller - 350.5 + 8000]);

  const vuelta = await devolverDeCuenta(b.db, { ledger_id: TALLER, anteriores: r.anteriores });
  t.cierto('se deshace', vuelta.ok && vuelta.devueltos === 3);
  t.igual('y queda exactamente como estaba', b.foto(), antes);

  // Uno que después se llevó a otra parte ya lo decidió alguien.
  const otra = await pasarDeCuenta(b.db, pedido([1, 2]));
  b.mov(1).ledger_id = CASA;
  const parcial = await devolverDeCuenta(b.db, { ledger_id: TALLER, anteriores: otra.ok ? otra.anteriores : [] });
  t.igual('deshacer no pisa al que ya no está ahí', [parcial.ok && parcial.devueltos, b.mov(1).ledger_id, b.mov(2).ledger_id], [1, CASA, PERSONAL]);
}

async function probarLoQueFrena() {
  const b = baseEnMemoria();
  const antes = b.foto();
  const frena = async (nombre: string, p: PedidoDePase, contiene: string) => {
    const r = await pasarDeCuenta(b.db, p);
    t.cierto(`${nombre}${r.ok ? '' : `: «${r.error}»`}`, !r.ok && r.error.includes(contiene));
  };
  await frena('a una cuenta ajena no', pedido([1], AJENA), 'acceso');
  await frena('un movimiento ajeno no', pedido([1, 5]), 'ya no están');
  await frena('el que ya está ahí no', pedido([4]), 'Ya están en Taller');
  await frena('una categoría que allá no existe no', pedido([1, 2], TALLER, {
    expense: { modo: 'elegida', category: 'Hogar', subcategory: null },
  }), 'no existe en Taller');
  // Lo que anotó la pareja en la cuenta de los dos no se le puede sacar de la vista.
  await frena('lo que anotó otra persona, a una cuenta donde no está, no', pedido([6], PERSONAL), 'otra persona');
  const robo = await devolverDeCuenta(b.db, {
    ledger_id: TALLER, anteriores: [{ id: idDe(4), ledger_id: AJENA, category: 'Transporte', subcategory: null }],
  });
  t.cierto('deshacer tampoco sirve para llevar a una ajena', !robo.ok);
  t.igual('nada de eso cambió un movimiento', b.foto(), antes);

  const compartida = await pasarDeCuenta(b.db, pedido([1], CASA));
  t.cierto('lo propio a una compartida sí', compartida.ok && b.mov(1).ledger_id === CASA);
}

async function probarMuchos() {
  const muchos = Array.from({ length: 250 }, (_, i) => 100 + i);
  const b = baseEnMemoria();
  const r = await pasarDeCuenta(b.db, pedido(muchos));
  t.cierto('250 de una vez', r.ok && r.pasados === 250 && r.anteriores.length === 250);

  // Se cae la segunda tanda: quedan 100 allá y 150 acá, y se dice.
  const roto = baseEnMemoria({ fallarEnLaTanda: 2 });
  const corte = await pasarDeCuenta(roto.db, pedido(muchos));
  t.igual('si se corta, dice cuántos faltaron', corte.ok && [corte.pasados, corte.aviso],
    [100, 'Faltan 150, que siguen donde estaban: probá de nuevo con esos.']);
  t.igual('y los que pasaron se pueden devolver', corte.ok && corte.anteriores.length, 100);

  let subio = false;
  try { await pasarDeCuenta(baseEnMemoria({ fallarEnLaTanda: 1 }).db, pedido(muchos)); } catch { subio = true; }
  t.cierto('si no pasó ninguno, es un error', subio);
}

export const listo = probarLaBase().then(probarLoQueFrena).then(probarMuchos).then(() => t.resumen());
