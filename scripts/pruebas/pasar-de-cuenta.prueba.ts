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
import { devolverDeCuenta, pasarDeCuenta, updateTransaction } from '@/lib/db';
import type { Db } from '@/lib/db';
import { cuentasMasUsadas } from '@/lib/correos/sugerir';
import type { Category, Transaction } from '@/lib/types';
import {
  avisoAlCambiarDeCuenta, CategoriaAlPasar, eleccionInicial, explicarCategoria, leerPedidoDePase, leerPedidoDeVuelta,
  losQueSePasan, MAX_POR_PASE, PedidoDePase, planDeCategorias, previaDelPase, textoDeDevueltos, textoDeElegidos, textoDeLoElegido, textoDePasados,
} from '@/lib/pasar-de-cuenta';

const t = crear('pasar-de-cuenta');

const YO = '00000000-0000-4000-8000-00000000000a';
const PAREJA = '00000000-0000-4000-8000-00000000000b';
const PERSONAL = '20000000-0000-4000-8000-000000000001';
const TALLER = '20000000-0000-4000-8000-000000000002';
const CASA = '20000000-0000-4000-8000-000000000003';
const AJENA = '20000000-0000-4000-8000-000000000009';
const idDe = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const cat = (
  id: string, ledger_id: string, name: string, type: Category['type'], parent_id: string | null = null,
  icon: string | null = null, color: string | null = null,
): Category => ({ id, ledger_id, name, type, origen: 'app', parent_id, icon, color, created_at: '' });

const DEL_TALLER = [
  cat('t1', TALLER, 'Transporte', 'expense'), cat('t2', TALLER, 'Equipo', 'expense'),
  cat('t3', TALLER, 'Software', 'expense', 't2'), cat('t4', TALLER, 'Ventas', 'income'),
];
const DE_PERSONAL = [
  cat('p1', PERSONAL, 'Transporte', 'expense', null, 'auto', 'blue'), cat('p2', PERSONAL, 'Peaje', 'expense', 'p1'),
  cat('p3', PERSONAL, 'Suscripciones', 'expense', null, 'repetir', 'indigo'),
  cat('p4', PERSONAL, 'Software', 'expense', 'p3', 'monitor', 'teal'),
  cat('p5', PERSONAL, 'Freelance', 'income', null, 'maletin', 'teal'),
];

// ─── La categoría en la cuenta nueva ──────────────────────────────────────────

const tx = (category: string, subcategory: string | null = null, type: Transaction['type'] = 'expense') =>
  ({ type, category, subcategory, ledger_id: PERSONAL });

/** La categoría que le queda a uno solo y lo que se crea para eso, dicho corto. */
function uno(m: ReturnType<typeof tx>, eleccion?: CategoriaAlPasar, destino = DEL_TALLER) {
  const { lugares: [lugar], porCrear } = planDeCategorias([m], { [m.type]: eleccion }, destino, DE_PERSONAL);
  return [lugar && [lugar.category, lugar.subcategory], porCrear.map(c => (c.padre ? `${c.padre} › ${c.name}` : c.name))];
}

t.igual('la misma, si allá existe', uno(tx('Transporte')), [['Transporte', null], []]);
t.igual('con el nombre como está guardado allá', uno(tx('transporte')), [['Transporte', null], []]);
t.igual('la subcategoría que sí existe se queda', uno(tx('Equipo', 'Software')), [['Equipo', 'Software'], []]);
t.igual('la subcategoría que falta se crea en la que ya está', uno(tx('Transporte', 'Peaje')),
  [['Transporte', 'Peaje'], ['Transporte › Peaje']]);
t.igual('la que falta se crea, con su subcategoría', uno(tx('Suscripciones', 'Software')),
  [['Suscripciones', 'Software'], ['Suscripciones', 'Suscripciones › Software']]);
t.igual('el mismo nombre pero de ingreso no sirve para un gasto', uno(tx('Ventas')), [['Ventas', null], ['Ventas']]);
t.igual('por asignar sigue por asignar, y no se crea', uno(tx('Por asignar')), [['Por asignar', null], []]);
t.igual('ni escrita de otra forma', uno(tx(' por asignar ')), [['Por asignar', null], []]);
t.igual('ni como subcategoría', uno(tx('Transporte', 'Por asignar')), [['Transporte', null], []]);
t.igual('la elegida gana sobre la que tenía', uno(tx('Transporte'), { modo: 'elegida', category: 'Equipo', subcategory: 'Software' }),
  [['Equipo', 'Software'], []]);
t.igual('una elegida que no existe allá no se inventa',
  uno(tx('Transporte'), { modo: 'elegida', category: 'Hogar', subcategory: null }), [null, []]);
t.igual('un texto larguísimo que nunca fue categoría queda por asignar', uno(tx('x'.repeat(41))), [['Por asignar', null], []]);

// Ni mayúsculas, ni tildes, ni espacios de más hacen una categoría repetida.
const acentos = [cat('a1', TALLER, 'Suscripción  mensual', 'expense')];
for (const nombre of ['suscripcion mensual', 'SUSCRIPCIÓN MENSUAL', ' Suscripción   mensual ']) {
  t.igual(`«${nombre}» es la que ya está`, uno(tx(nombre), undefined, acentos), [['Suscripción  mensual', null], []]);
}
t.igual('dos hechas solo de símbolos no son la misma', uno(tx('🍕'), undefined, [cat('a2', TALLER, '🚗', 'expense')]), [['🍕', null], ['🍕']]);

const varios = planDeCategorias(
  [tx('Suscripciones', 'Software'), tx('suscripciones', 'software'), tx('Suscripciones', 'Streaming'), tx('Freelance', null, 'income')],
  {}, DEL_TALLER, DE_PERSONAL);
t.igual('varios de la misma crean una sola', varios.porCrear.map(c => c.name), ['Suscripciones', 'Software', 'Streaming', 'Freelance']);
t.igual('y todos quedan con ese nombre', varios.lugares[1], { category: 'Suscripciones', subcategory: 'Software' });
t.igual('con el dibujo y el tipo de la original', varios.porCrear.map(c => [c.type, c.icon, c.color]),
  [['expense', 'repetir', 'indigo'], ['expense', 'monitor', 'teal'], ['expense', null, null], ['income', 'maletin', 'teal']]);
t.igual('la subcategoría cuelga de la que se va a crear', varios.porCrear[1].parent_id, varios.porCrear[0].id);
t.cierto('una que solo era texto lleva el dibujo que le pega al nombre',
  !!planDeCategorias([tx('Farmacia')], {}, DEL_TALLER, DE_PERSONAL).porCrear[0].icon);

// ─── La previa y con qué arranca ───
const previa = previaDelPase([tx('Transporte', 'Peaje'), tx('Suscripciones'), tx('Por asignar'), tx('Freelance', null, 'income')], DEL_TALLER);
t.igual('por tipo, cuántos tienen categoría y cuáles se crean', previa, [
  { tipo: 'expense', cantidad: 3, conCategoria: 2, nuevas: ['Transporte › Peaje', 'Suscripciones'] },
  { tipo: 'income', cantidad: 1, conCategoria: 1, nuevas: ['Freelance'] },
]);
t.igual('arranca en la misma, sin elegir nada', eleccionInicial(previa[1]), { modo: 'misma' });
t.igual('si todos están por asignar, ahí se quedan', eleccionInicial(previaDelPase([tx('Por asignar')], DEL_TALLER)[0]),
  { modo: 'elegida', category: 'Por asignar', subcategory: null });
t.igual('dice cuáles se crean', explicarCategoria(previa[0], { modo: 'misma' }, 'Taller'),
  'Se crean en Taller las que faltan: Transporte › Peaje y Suscripciones.');
t.igual('o cuál', explicarCategoria(previa[1], { modo: 'misma' }, 'Taller'), 'Freelance no existe en Taller: se crea al pasar.');
t.igual('muchas se cuentan', explicarCategoria({ ...previa[0], nuevas: ['A', 'B', 'C', 'D', 'E'] }, { modo: 'misma' }, 'Taller'),
  'Se crean en Taller las que faltan: A, B, C y 2 más.');

// ─── Lo que avisa el formulario ───
t.igual('si allá existe no avisa nada', avisoAlCambiarDeCuenta(tx('Transporte'), DEL_TALLER, 'Taller'), '');
t.igual('si no, dice que se crea', avisoAlCambiarDeCuenta(tx('Suscripciones', 'Software'), DEL_TALLER, 'Taller'),
  'Suscripciones › Software no existe en Taller: se crea al guardar.');
t.igual('por asignar no avisa nada', avisoAlCambiarDeCuenta(tx('Por asignar'), DEL_TALLER, 'Taller'), '');
t.igual('los que ya están allá no se pasan', losQueSePasan([{ ledger_id: TALLER }, { ledger_id: PERSONAL }], TALLER).length, 1);

// ─── Los textos ───
const dinero = (n: number) => `$${n.toFixed(2)}`;
t.igual('gastos e ingresos por separado, en centavos',
  textoDeLoElegido([{ type: 'expense', amount: 0.1 }, { type: 'expense', amount: 0.2 }, { type: 'income', amount: 5 }], dinero),
  '3 movimientos · gastos $0.30 · ingresos $5.00');
t.igual('dice cuántos no se ven', textoDeElegidos(5, 2), '5 elegidos, 2 fuera de esta lista');
t.igual('el cartel de uno', textoDePasados({ pasados: 1, porAsignar: 1, creadas: [], aviso: '' }, 'Taller'), '1 movimiento pasó a Taller. Está en Por asignar.');
t.igual('el de varios', textoDePasados({
  pasados: 3, porAsignar: 1, aviso: '',
  creadas: [{ id: 'x', name: 'Suscripciones', parent_id: null }, { id: 'y', name: 'Software', parent_id: 'x' }],
}, 'Taller'), '3 movimientos pasaron a Taller. Se creó la categoría Suscripciones. 1 está en Por asignar.');
t.igual('si solo faltaba una subcategoría', textoDePasados({
  pasados: 1, porAsignar: 0, aviso: '', creadas: [{ id: 'y', name: 'Peaje', parent_id: 't1' }],
}, 'Taller'), '1 movimiento pasó a Taller. Se creó la subcategoría Peaje.');
t.igual('el de deshacer', textoDeDevueltos({ devueltos: 2, categoriasQuitadas: 0, aviso: '' }), '2 movimientos volvieron a su cuenta, con la categoría que tenían.');
t.igual('y si se sacó lo creado', textoDeDevueltos({ devueltos: 1, categoriasQuitadas: 1, aviso: '' }),
  '1 movimiento volvió a su cuenta, con la categoría que tenía. También se sacó la categoría que se había creado.');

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
const vieja = { ledger_id: TALLER, anteriores: [{ id: idDe(1), ledger_id: PERSONAL, category: 'Transporte' }] };
t.cierto('una de la versión anterior, sin las creadas, sí', leerPedidoDeVuelta(vieja).ok);
t.cierto('unas creadas que no son ids no', !leerPedidoDeVuelta({ ...vieja, creadas: ['x'] }).ok);

// ─── Dónde caen los avisos del correo ───
// Pasar un aviso al negocio no puede llevarse atrás a los que lleguen después.
t.igual('gana la de la mayoría, no la del último', cuentasMasUsadas([TALLER, PERSONAL, PERSONAL, null]), [PERSONAL, TALLER]);
t.igual('en un empate, la del más reciente', cuentasMasUsadas([TALLER, PERSONAL]), [TALLER, PERSONAL]);
t.igual('sin avisos, ninguna', cuentasMasUsadas([null]), []);

// ─── Contra una base en memoria ───────────────────────────────────────────────

type Fila = Record<string, unknown>;

/** Lo justo de supabase-js para estas funciones, sobre tablas en memoria y SIN RLS. */
function baseEnMemoria(op: { fallarEnLaTanda?: number; fallarAlCrear?: string } = {}) {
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
    // Copias: renombrar una en una prueba no puede cambiar la de otra.
    categories: [...DEL_TALLER, ...DE_PERSONAL, cat('c1', CASA, 'Transporte', 'expense')].map(c => ({ ...c })),
    budgets: [],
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
  let creados = 0;

  const desde = (tabla: string) => {
    const filtros: ((f: Fila) => boolean)[] = [];
    let cambio: Fila | null = null;
    let nueva: Fila | null = null;
    let borrar = false;
    let contar = false;
    let uno = false;
    const resolver = () => {
      if (nueva) {
        const n = nueva;
        if (n.name === op.fallarAlCrear) return { data: null, error: { message: 'se cortó' } };
        // El índice único de 0022: nombre exacto, dentro de la cuenta, el tipo y la principal.
        if (tablas[tabla].some(f => ['ledger_id', 'type', 'parent_id', 'name'].every(c => f[c] === n[c]))) {
          return { data: null, error: { code: '23505', message: 'repetida' } };
        }
        const fila = { origen: 'usuario', created_at: '', ...n, id: `40000000-0000-4000-8000-${String(++creados).padStart(12, '0')}` };
        tablas[tabla].push(fila);
        return { data: { ...fila }, error: null };
      }
      const filas = (tablas[tabla] ?? []).filter(f => filtros.every(ok => ok(f)));
      if (contar) return { data: null, count: filas.length, error: null };
      if (borrar) {
        tablas[tabla] = tablas[tabla].filter(f => !filas.includes(f));
        return { data: null, error: null };
      }
      if (cambio) {
        escrituras++;
        if (op.fallarEnLaTanda === escrituras) return { data: null, error: { message: 'se cortó' } };
        for (const f of filas) Object.assign(f, cambio);
      }
      const data = filas.map(f => ({ ...f }));
      return { data: uno ? data[0] ?? null : data, error: null };
    };
    const q = {
      select: (_c?: string, o?: { head?: boolean }) => { if (o?.head) contar = true; return q; },
      order: () => q, limit: () => q,
      update: (c: Fila) => { cambio = c; return q; },
      insert: (f: Fila) => { nueva = f; return q; },
      delete: () => { borrar = true; return q; },
      eq: (c: string, v: unknown) => { filtros.push(f => f[c] === v); return q; },
      in: (c: string, v: unknown[]) => {
        // Una dirección con cientos de ids la rechaza el servidor de verdad.
        if (v.length > 100) t.falla(`${tabla}: ${v.length} ids en una sola consulta`);
        filtros.push(f => v.includes(f[c])); return q;
      },
      maybeSingle: () => { uno = true; return q; },
      single: () => { uno = true; return q; },
      then: (bien: (r: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve().then(resolver).then(bien, mal),
    };
    return q;
  };

  const db: Db = { supabase: { from: desde } as unknown as SupabaseClient, userId: YO };
  const mov = (n: number) => tablas.transactions.find(f => f.id === idDe(n))!;
  const saldo = (cuenta: string) => tablas.transactions.filter(f => f.ledger_id === cuenta)
    .reduce((s, f) => s + (f.type === 'income' ? 1 : -1) * Math.round((f.amount as number) * 100), 0) / 100;
  /** Las del Taller que no estaban, con su dibujo: lo que creó un pase. */
  const nuevas = () => tablas.categories.filter(c => c.ledger_id === TALLER && !DEL_TALLER.some(d => d.id === c.id))
    .map(c => [c.name, c.type, c.icon, c.color, tablas.categories.find(p => p.id === c.parent_id)?.name ?? null]);
  return {
    db, tablas, mov, saldo, nuevas,
    foto: () => JSON.stringify(tablas.transactions), categorias: () => JSON.stringify(tablas.categories),
  };
}

const pedido = (ns: number[], ledger_id = TALLER, categorias: PedidoDePase['categorias'] = {}): PedidoDePase =>
  ({ ids: ns.map(idDe), ledger_id, categorias });

async function probarLaBase() {
  const b = baseEnMemoria();
  const antes = b.foto();
  const categorias = b.categorias();
  const [personal, taller] = [b.saldo(PERSONAL), b.saldo(TALLER)];
  const viejo = { ...b.mov(2) };

  const r = await pasarDeCuenta(b.db, pedido([1, 2, 3, 4], TALLER, {
    income: { modo: 'elegida', category: 'Ventas', subcategory: null },
  }));
  if (!r.ok) { t.falla(`no pasó: ${r.error}`); return; }
  t.igual('pasan los tres; el que ya estaba no cuenta', [r.pasados, r.porAsignar, r.aviso], [3, 0, '']);
  t.igual('cada uno con su categoría y su subcategoría',
    [1, 2].map(n => [b.mov(n).category, b.mov(n).subcategory]), [['Transporte', 'Peaje'], ['Suscripciones', 'Software']]);
  t.igual('y las que faltaban se crearon igual que en Personal', b.nuevas(), [
    ['Peaje', 'expense', null, null, 'Transporte'],
    ['Suscripciones', 'expense', 'repetir', 'indigo', null], ['Software', 'expense', 'monitor', 'teal', 'Suscripciones'],
  ]);
  t.igual('dice cuáles creó', r.creadas.map(c => c.name), ['Peaje', 'Suscripciones', 'Software']);
  t.igual('la elegida para los ingresos', b.mov(3).category, 'Ventas');
  t.igual('el ámbito lo decide la cuenta', [b.mov(1).scope, b.mov(3).scope], ['business', 'business']);
  const { ledger_id: _l, scope: _s, category: _c, subcategory: _d, ...resto } = b.mov(2);
  const { ledger_id: _l2, scope: _s2, category: _c2, subcategory: _d2, ...restoViejo } = viejo;
  t.igual('fecha, hora, monto, tarjeta, descripción y origen no se tocan', resto, restoViejo);
  t.igual('lo que deja una cuenta entra en la otra',
    [b.saldo(PERSONAL), b.saldo(TALLER)], [personal + 350.5 - 8000, taller - 350.5 + 8000]);

  const ids = r.creadas.map(c => c.id);
  const vuelta = await devolverDeCuenta(b.db, { ledger_id: TALLER, anteriores: r.anteriores, creadas: ids });
  t.igual('se deshace, con lo que se había creado', vuelta.ok && [vuelta.devueltos, vuelta.categoriasQuitadas], [3, 3]);
  t.igual('y queda exactamente como estaba', [b.foto(), b.categorias()], [antes, categorias]);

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

/** Editar uno y cambiarle solo la cuenta, que es lo que manda el formulario. */
async function probarElFormulario() {
  const b = baseEnMemoria();
  const categorias = b.categorias();
  const [personal, taller] = [b.saldo(PERSONAL), b.saldo(TALLER)];
  const guardado = await updateTransaction(b.db, idDe(2), {
    ledger_id: TALLER, scope: 'personal', type: 'expense', category: 'Suscripciones', subcategory: 'Software', amount: 250.5,
  });
  t.igual('con cambiar la cuenta alcanza', [guardado?.ledger_id, guardado?.category, guardado?.subcategory, guardado?.scope],
    [TALLER, 'Suscripciones', 'Software', 'business']);
  t.igual('se crea allá, igual que en Personal', b.nuevas(),
    [['Suscripciones', 'expense', 'repetir', 'indigo', null], ['Software', 'expense', 'monitor', 'teal', 'Suscripciones']]);
  t.igual('los saldos de las dos cuentas cierran', [b.saldo(PERSONAL), b.saldo(TALLER)], [personal + 250.5, taller - 250.5]);

  await updateTransaction(b.db, idDe(2), { ledger_id: PERSONAL });
  await updateTransaction(b.db, idDe(2), { ledger_id: TALLER });
  t.igual('ir y volver no la repite', b.nuevas().length, 2);

  const quieto = b.categorias();
  await updateTransaction(b.db, idDe(1), { category: 'Una inventada', ledger_id: PERSONAL });
  t.igual('sin cambiar de cuenta no se crea nada', b.categorias(), quieto);
  await updateTransaction(b.db, idDe(1), { ledger_id: TALLER, category: 'Por asignar', subcategory: null });
  t.igual('por asignar pasa sin crear nada', [b.mov(1).category, b.categorias()], ['Por asignar', quieto]);
  t.igual('a una cuenta ajena no', [await updateTransaction(b.db, idDe(3), { ledger_id: AJENA }), b.mov(3).ledger_id], [null, PERSONAL]);
  t.cierto('y tampoco se crea nada ahí', !b.tablas.categories.some(c => c.ledger_id === AJENA));

  // La categoría y el movimiento van juntos o no va ninguno.
  const lanza = async (base: ReturnType<typeof baseEnMemoria>) =>
    updateTransaction(base.db, idDe(2), { ledger_id: TALLER }).then(() => false, () => true);
  const sinGuardar = baseEnMemoria({ fallarEnLaTanda: 1 });
  t.igual('si no se guarda el movimiento, la categoría no queda',
    [await lanza(sinGuardar), sinGuardar.categorias(), sinGuardar.mov(2).ledger_id], [true, categorias, PERSONAL]);
  const sinCrear = baseEnMemoria({ fallarAlCrear: 'Software' });
  t.igual('si no se puede crear todo, no queda la mitad ni se pasa',
    [await lanza(sinCrear), sinCrear.categorias(), sinCrear.mov(2).ledger_id], [true, categorias, PERSONAL]);
}

/** Deshacer saca lo que creó el pase, y solo si nadie más lo está usando. */
async function probarLoCreado() {
  const devolver = async (nombre: string, enElMedio: (b: ReturnType<typeof baseEnMemoria>) => void, quedan: string[]) => {
    const b = baseEnMemoria();
    const r = await pasarDeCuenta(b.db, pedido([2]));
    if (!r.ok) { t.falla(`${nombre}: ${r.error}`); return; }
    enElMedio(b);
    const v = await devolverDeCuenta(b.db, { ledger_id: TALLER, anteriores: r.anteriores, creadas: r.creadas.map(c => c.id) });
    t.igual(nombre, [v.ok && v.devueltos, b.nuevas().map(c => c[0])], [1, quedan]);
  };
  await devolver('sin nadie más, se sacan', () => {}, []);
  await devolver('con otro movimiento, se queda',
    b => Object.assign(b.mov(4), { category: 'Suscripciones', subcategory: null }), ['Suscripciones']);
  await devolver('con un presupuesto, se queda',
    b => b.tablas.budgets.push({ id: 'b1', ledger_id: TALLER, category: 'Suscripciones' }), ['Suscripciones']);
  await devolver('con una subcategoría que agregó otro, se queda', b => {
    const id = b.tablas.categories.find(c => c.ledger_id === TALLER && c.name === 'Suscripciones')!.id as string;
    b.tablas.categories.push({ ...cat('t9', TALLER, 'Diarios', 'expense', id), origen: 'usuario' });
  }, ['Suscripciones', 'Diarios']);

  const b = baseEnMemoria();
  const r = await pasarDeCuenta(b.db, pedido([1]));
  const robo = r.ok && await devolverDeCuenta(b.db, {
    ledger_id: TALLER, anteriores: r.anteriores, creadas: ['t2', 'p3'].map(() => idDe(1)),
  });
  t.igual('unas que no creó el pase no se tocan', robo && robo.ok && robo.categoriasQuitadas, 0);
}

export const listo = probarLaBase().then(probarLoQueFrena).then(probarMuchos)
  .then(probarElFormulario).then(probarLoCreado).then(() => t.resumen());
