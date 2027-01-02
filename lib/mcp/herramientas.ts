/**
 * Las herramientas del conector MCP: lo que Claude puede hacer en la app.
 *
 * Todo pasa por las mismas funciones de `lib/db.ts` que usan la web, el
 * teléfono y el webhook de WhatsApp, a través de `Operaciones`. Ahí viven las
 * reglas de acceso (cuentas propias y compartidas); acá, las del formulario de
 * "Nuevo movimiento": la categoría tiene que existir en esa cuenta, la
 * subcategoría colgar de ella, la tarjeta ser del usuario, y la cuenta decide
 * si es personal o de negocio.
 *
 * Lo que NO hay a propósito: borrar. Un movimiento mal anotado se corrige en la
 * app; desde una conversación es demasiado fácil borrar el equivocado.
 *
 * `Operaciones` es una interfaz y no las funciones directas para que las
 * pruebas lo corran contra datos en memoria, sin Supabase.
 */
import type {
  Card, CardBalance, Category, LedgerWithStats, Summary, Transaction, TransactionFilters, TransactionType,
} from '@/lib/types';
import { CARD_KIND_LABEL } from '@/lib/types';
import { esPorAsignar, POR_ASIGNAR } from '@/lib/por-asignar';
import { fechaValida, limitesDelMes } from '@/lib/format';
import { sumarDias } from '@/lib/tarjetas';

export interface Operaciones {
  hoy(): Promise<string>;
  moneda(): Promise<string>;
  cuentas(): Promise<LedgerWithStats[]>;
  /** Null si la cuenta no existe o el usuario no tiene acceso. */
  categorias(ledgerId: string): Promise<Category[] | null>;
  tarjetas(incluirArchivadas: boolean): Promise<Card[]>;
  saldosDeTarjetas(cards: Card[], hoy: string): Promise<Map<string, CardBalance>>;
  movimientos(filtros: TransactionFilters): Promise<Transaction[]>;
  movimiento(id: string): Promise<Transaction | null>;
  crear(datos: Omit<Transaction, 'id' | 'createdAt'>): Promise<Transaction>;
  actualizar(id: string, datos: Partial<Omit<Transaction, 'id' | 'createdAt'>>): Promise<Transaction | null>;
  resumen(ledgerId: string | undefined, desde: string, hasta: string): Promise<Summary>;
}

// ─── Lo que ve Claude: nombres y esquemas ─────────────────────────────────────

const TIPO = { type: 'string', enum: ['gasto', 'ingreso'] } as const;
const FECHA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } as const;

export const HERRAMIENTAS = [
  {
    name: 'listar_cuentas',
    title: 'Listar cuentas',
    description: 'Las cuentas del usuario en Jobidai Wallet (propias y compartidas), con su saldo y cuántos movimientos tienen. Usá el id para las demás herramientas.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'listar_categorias',
    title: 'Listar categorías',
    description: `Las categorías de una cuenta, cada una con sus subcategorías. Las categorías son por cuenta: mirá las de la cuenta donde vas a anotar. "${POR_ASIGNAR}" vale siempre, para lo que todavía no se sabe a qué va (ej. un retiro del cajero).`,
    inputSchema: {
      type: 'object',
      properties: {
        cuenta_id: { type: 'string', description: 'Id de la cuenta (de listar_cuentas).' },
        tipo: { ...TIPO, description: 'Solo las de gasto o las de ingreso.' },
      },
      required: ['cuenta_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'listar_medios_de_pago',
    title: 'Listar medios de pago',
    description: 'Las tarjetas, cuentas de banco y otros medios de pago del usuario, con sus últimos 4 dígitos. Las de crédito traen lo que se debe.',
    inputSchema: {
      type: 'object',
      properties: {
        incluir_archivados: { type: 'boolean', description: 'También los archivados. Por defecto no.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'buscar_movimientos',
    title: 'Buscar movimientos',
    description: 'Busca movimientos ya anotados, del más nuevo al más viejo. Sin cuenta_id busca en todas.',
    inputSchema: {
      type: 'object',
      properties: {
        cuenta_id: { type: 'string' },
        desde: { ...FECHA, description: 'YYYY-MM-DD, inclusive.' },
        hasta: { ...FECHA, description: 'YYYY-MM-DD, inclusive.' },
        tipo: TIPO,
        categoria: { type: 'string', description: `Nombre exacto de la categoría, ej. "${POR_ASIGNAR}".` },
        texto: { type: 'string', description: 'Busca en la descripción y la categoría.' },
        medio_de_pago_id: { type: 'string' },
        monto: { type: 'number', description: 'Solo los de este monto exacto.' },
        limite: { type: 'integer', minimum: 1, maximum: 500, description: 'Por defecto 50.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'anotar_movimiento',
    title: 'Anotar un movimiento',
    description: 'Anota un gasto o un ingreso en una cuenta. Antes de guardar busca uno igual en cualquiera de sus cuentas (mismo tipo y monto, a 2 días o menos): si lo encuentra NO anota y lo devuelve; volvé a llamar con anotar_aunque_se_repita solo si el usuario confirma que es otro.',
    inputSchema: {
      type: 'object',
      properties: {
        cuenta_id: { type: 'string' },
        tipo: TIPO,
        monto: { type: 'number', exclusiveMinimum: 0, description: 'En la moneda del usuario, con hasta 2 decimales.' },
        categoria: { type: 'string', description: 'Una categoría de esa cuenta (listar_categorias), o "Por asignar".' },
        subcategoria: { type: 'string', description: 'Opcional: una subcategoría de esa categoría.' },
        descripcion: { type: 'string', maxLength: 200 },
        fecha: { ...FECHA, description: 'YYYY-MM-DD. Por defecto hoy, en la zona horaria del usuario.' },
        hora: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$', description: 'HH:MM, si se sabe (ej. la del aviso del banco).' },
        medio_de_pago_id: { type: 'string', description: 'La tarjeta, cuenta o efectivo con que se pagó un gasto, o a donde entró un ingreso (listar_medios_de_pago). Es lo que mueve el saldo de esa cuenta: si el usuario no lo dijo, preguntáselo.' },
        anotar_aunque_se_repita: { type: 'boolean', description: 'Anotar aunque haya uno parecido. Solo si el usuario lo confirmó.' },
      },
      required: ['cuenta_id', 'tipo', 'monto', 'categoria'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'cambiar_categoria',
    title: 'Cambiarle la categoría a un movimiento',
    description: `Le pone otra categoría (y subcategoría) a un movimiento ya anotado, ej. para asignar uno que estaba en "${POR_ASIGNAR}". No toca el monto, la fecha ni la cuenta.`,
    inputSchema: {
      type: 'object',
      properties: {
        movimiento_id: { type: 'string' },
        categoria: { type: 'string' },
        subcategoria: { type: 'string', description: 'Opcional. Sin ella, el movimiento queda sin subcategoría.' },
      },
      required: ['movimiento_id', 'categoria'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'ver_saldos',
    title: 'Ver saldos y resumen',
    description: 'El saldo de cada cuenta, lo que se debe en cada tarjeta de crédito, y los ingresos y gastos de un período por categoría (por defecto, el mes en curso).',
    inputSchema: {
      type: 'object',
      properties: {
        cuenta_id: { type: 'string', description: 'Solo esta cuenta en el resumen del período.' },
        desde: FECHA,
        hasta: FECHA,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
] as const;

// ─── Ejecutar ─────────────────────────────────────────────────────────────────

/** Un error que se le cuenta a Claude tal cual: el pedido estaba mal, no la app. */
export class ErrorDeHerramienta extends Error {}

export interface ResultadoDeHerramienta {
  /** Lo que lee el modelo. */
  texto: string;
  datos: Record<string, unknown>;
}

type Args = Record<string, unknown>;

function texto(a: Args, clave: string, max = 200): string | undefined {
  const v = a[clave];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new ErrorDeHerramienta(`"${clave}" tiene que ser texto.`);
  const t = v.trim();
  if (t.length > max) throw new ErrorDeHerramienta(`"${clave}" es demasiado largo (máximo ${max}).`);
  return t || undefined;
}

function fecha(a: Args, clave: string): string | undefined {
  const v = texto(a, clave, 10);
  if (v === undefined) return undefined;
  if (fechaValida(v, '') !== v) throw new ErrorDeHerramienta(`"${clave}" tiene que ser una fecha YYYY-MM-DD válida.`);
  return v;
}

function tipo(a: Args, obligatorio: boolean): TransactionType | undefined {
  const v = a.tipo;
  if (v === undefined && !obligatorio) return undefined;
  if (v === 'gasto') return 'expense';
  if (v === 'ingreso') return 'income';
  throw new ErrorDeHerramienta('"tipo" tiene que ser "gasto" o "ingreso".');
}

function aCentavos(n: number): number {
  return Math.round(n * 100);
}

function monto(a: Args, clave: string, obligatorio: boolean): number | undefined {
  const v = a[clave];
  if (v === undefined && !obligatorio) return undefined;
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n <= 0 || n > 1e10) throw new ErrorDeHerramienta(`"${clave}" tiene que ser un número mayor que cero.`);
  // Más de dos decimales es casi siempre un error de cuenta, no un monto real.
  if (Math.abs(aCentavos(n) - n * 100) > 1e-6) throw new ErrorDeHerramienta(`"${clave}" tiene más de 2 decimales.`);
  return aCentavos(n) / 100;
}

function nombreTipo(t: TransactionType): 'gasto' | 'ingreso' {
  return t === 'expense' ? 'gasto' : 'ingreso';
}

const igualSinMayusculas = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Resuelve la categoría y la subcategoría contra las de la cuenta.
 *
 * Devuelve los nombres como están guardados ("comida" → "Comida"): las
 * estadísticas y los presupuestos agrupan por nombre exacto, y uno escrito
 * distinto sería una tajada aparte.
 */
function resolverCategoria(
  cats: Category[], t: TransactionType, categoria: string, subcategoria: string | undefined,
): { categoria: string; subcategoria: string | null } {
  if (esPorAsignar(categoria)) {
    if (subcategoria) throw new ErrorDeHerramienta(`"${POR_ASIGNAR}" no lleva subcategoría.`);
    return { categoria: POR_ASIGNAR, subcategoria: null };
  }
  const delTipo = cats.filter(c => c.type === t);
  const principal = delTipo.find(c => !c.parent_id && igualSinMayusculas(c.name, categoria));
  if (!principal) {
    const disponibles = delTipo.filter(c => !c.parent_id).map(c => c.name);
    throw new ErrorDeHerramienta(
      `La categoría "${categoria}" no existe para ${nombreTipo(t)}s en esa cuenta. Están: ${disponibles.join(', ') || 'ninguna'}, y "${POR_ASIGNAR}".`,
    );
  }
  if (!subcategoria) return { categoria: principal.name, subcategoria: null };
  const hijas = delTipo.filter(c => c.parent_id === principal.id);
  const sub = hijas.find(c => igualSinMayusculas(c.name, subcategoria));
  if (!sub) {
    throw new ErrorDeHerramienta(
      `"${principal.name}" no tiene la subcategoría "${subcategoria}". Tiene: ${hijas.map(c => c.name).join(', ') || 'ninguna'}.`,
    );
  }
  return { categoria: principal.name, subcategoria: sub.name };
}

/** Lo que se le devuelve de un movimiento: sin ids internos de más ni rutas de archivos. */
function movimientoParaClaude(
  m: Transaction, cuentas: Map<string, string>, tarjetas: Map<string, Card>,
): Record<string, unknown> {
  const tarjeta = m.card_id ? tarjetas.get(m.card_id) : undefined;
  return {
    id: m.id,
    fecha: m.date,
    hora: m.hora ?? null,
    tipo: nombreTipo(m.type),
    monto: m.amount,
    categoria: m.category,
    subcategoria: m.subcategory ?? null,
    descripcion: m.description,
    cuenta_id: m.ledger_id,
    cuenta: m.ledger_id ? cuentas.get(m.ledger_id) ?? null : null,
    medio_de_pago_id: m.card_id ?? null,
    medio_de_pago: tarjeta ? `${tarjeta.name}${tarjeta.last4 ? ` ····${tarjeta.last4}` : ''}` : (m.payment_method ?? null),
    // En una cuenta compartida no siempre lo anotó el dueño.
    anotado_por: m.author_name ?? null,
  };
}

function lineaDeMovimiento(m: Record<string, unknown>, moneda: string): string {
  const signo = m.tipo === 'gasto' ? '−' : '+';
  const cat = m.subcategoria ? `${m.categoria} › ${m.subcategoria}` : m.categoria;
  const pago = m.medio_de_pago ? ` · ${m.medio_de_pago}` : '';
  return `${m.fecha}${m.hora ? ` ${m.hora}` : ''} ${signo}${moneda} ${Number(m.monto).toFixed(2)} · ${cat} · ${m.descripcion || '(sin descripción)'}${pago} [id ${m.id}]`;
}

export async function ejecutar(ops: Operaciones, nombre: string, a: Args): Promise<ResultadoDeHerramienta> {
  switch (nombre) {
    case 'listar_cuentas': return listarCuentas(ops);
    case 'listar_categorias': return listarCategorias(ops, a);
    case 'listar_medios_de_pago': return listarMedios(ops, a);
    case 'buscar_movimientos': return buscarMovimientos(ops, a);
    case 'anotar_movimiento': return anotarMovimiento(ops, a);
    case 'cambiar_categoria': return cambiarCategoria(ops, a);
    case 'ver_saldos': return verSaldos(ops, a);
    default: throw new ErrorDeHerramienta(`No hay una herramienta "${nombre}".`);
  }
}

async function listarCuentas(ops: Operaciones): Promise<ResultadoDeHerramienta> {
  const [cuentas, moneda] = await Promise.all([ops.cuentas(), ops.moneda()]);
  const lista = cuentas.map(c => ({
    id: c.id,
    nombre: c.name,
    tipo: c.type === 'business' ? 'negocio' : 'personal',
    saldo: c.balance,
    movimientos: c.transactionCount,
    compartida: c.memberCount > 1,
  }));
  return {
    texto: lista.length === 0
      ? 'No hay ninguna cuenta.'
      : lista.map(c => `${c.nombre} (${c.tipo}${c.compartida ? ', compartida' : ''}): ${moneda} ${c.saldo.toFixed(2)} · ${c.movimientos} movimientos [id ${c.id}]`).join('\n'),
    datos: { moneda, cuentas: lista },
  };
}

async function categoriasDe(ops: Operaciones, ledgerId: string | undefined): Promise<Category[]> {
  if (!ledgerId) throw new ErrorDeHerramienta('Falta "cuenta_id".');
  const cats = await ops.categorias(ledgerId);
  if (!cats) throw new ErrorDeHerramienta('Esa cuenta no existe o no tenés acceso.');
  return cats;
}

async function listarCategorias(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const cats = await categoriasDe(ops, texto(a, 'cuenta_id', 64));
  const t = tipo(a, false);
  const lista = cats
    .filter(c => !c.parent_id && (!t || c.type === t))
    .map(c => ({
      nombre: c.name,
      tipo: nombreTipo(c.type as TransactionType),
      subcategorias: cats.filter(h => h.parent_id === c.id).map(h => h.name),
    }));
  return {
    texto: [
      ...lista.map(c => `${c.tipo}: ${c.nombre}${c.subcategorias.length ? ` › ${c.subcategorias.join(', ')}` : ''}`),
      `(y "${POR_ASIGNAR}", para gastos o ingresos que todavía no se sabe a qué van)`,
    ].join('\n'),
    datos: { categorias: lista, por_asignar: POR_ASIGNAR },
  };
}

async function listarMedios(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const archivados = a.incluir_archivados === true;
  const [tarjetas, hoy, moneda] = await Promise.all([ops.tarjetas(archivados), ops.hoy(), ops.moneda()]);
  const saldos = await ops.saldosDeTarjetas(tarjetas, hoy);
  const lista = tarjetas.map(c => ({
    id: c.id,
    nombre: c.name,
    tipo: CARD_KIND_LABEL[c.kind] ?? c.kind,
    ultimos4: c.last4 || null,
    banco: c.issuer || null,
    archivado: c.archived,
    debe: saldos.get(c.id)?.saldo ?? null,
  }));
  return {
    texto: lista.length === 0
      ? 'No hay medios de pago cargados.'
      : lista.map(c => `${c.nombre}${c.ultimos4 ? ` ····${c.ultimos4}` : ''} (${c.tipo}${c.banco ? `, ${c.banco}` : ''}${c.archivado ? ', archivado' : ''})${c.debe !== null ? ` · debe ${moneda} ${c.debe.toFixed(2)}` : ''} [id ${c.id}]`).join('\n'),
    datos: { medios_de_pago: lista },
  };
}

async function contexto(ops: Operaciones) {
  const [cuentas, tarjetas] = await Promise.all([ops.cuentas(), ops.tarjetas(true)]);
  return {
    nombres: new Map(cuentas.map(c => [c.id, c.name])),
    tarjetas: new Map(tarjetas.map(c => [c.id, c])),
  };
}

async function buscarMovimientos(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const filtros: TransactionFilters = {};
  const cuenta = texto(a, 'cuenta_id', 64);
  if (cuenta) filtros.ledger_id = cuenta;
  const desde = fecha(a, 'desde');
  const hasta = fecha(a, 'hasta');
  if (desde && hasta && desde > hasta) throw new ErrorDeHerramienta('"desde" es posterior a "hasta".');
  if (desde) filtros.startDate = desde;
  if (hasta) filtros.endDate = hasta;
  const t = tipo(a, false);
  if (t) filtros.type = t;
  const categoria = texto(a, 'categoria', 80);
  if (categoria) filtros.category = esPorAsignar(categoria) ? POR_ASIGNAR : categoria;
  const busqueda = texto(a, 'texto', 80);
  if (busqueda) filtros.search = busqueda;
  const medio = texto(a, 'medio_de_pago_id', 64);
  if (medio) filtros.card_id = medio;
  const exacto = monto(a, 'monto', false);

  const limite = a.limite === undefined ? 50 : Number(a.limite);
  if (!Number.isInteger(limite) || limite < 1 || limite > 500) throw new ErrorDeHerramienta('"limite" va de 1 a 500.');
  // Con monto exacto el filtro va después: se pide más para no quedarse corto.
  filtros.limit = exacto === undefined ? limite : 500;

  const [encontrados, ctx, moneda] = await Promise.all([ops.movimientos(filtros), contexto(ops), ops.moneda()]);
  const lista = encontrados
    .filter(m => exacto === undefined || aCentavos(m.amount) === aCentavos(exacto))
    .slice(0, limite)
    .map(m => movimientoParaClaude(m, ctx.nombres, ctx.tarjetas));
  return {
    texto: lista.length === 0
      ? 'No hay movimientos con esos filtros.'
      : `${lista.length} movimiento(s):\n${lista.map(m => lineaDeMovimiento(m, moneda)).join('\n')}`,
    datos: { moneda, movimientos: lista },
  };
}

async function anotarMovimiento(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const ledgerId = texto(a, 'cuenta_id', 64);
  const cuentas = await ops.cuentas();
  const cuenta = cuentas.find(c => c.id === ledgerId);
  if (!cuenta) throw new ErrorDeHerramienta('Esa cuenta no existe o no tenés acceso. Mirá listar_cuentas.');

  const t = tipo(a, true)!;
  const importe = monto(a, 'monto', true)!;
  const categoriaPedida = texto(a, 'categoria', 80);
  if (!categoriaPedida) throw new ErrorDeHerramienta('Falta "categoria".');
  const cats = await categoriasDe(ops, cuenta.id);
  const { categoria, subcategoria } = resolverCategoria(cats, t, categoriaPedida, texto(a, 'subcategoria', 80));

  const hoy = await ops.hoy();
  const dia = fecha(a, 'fecha') ?? hoy;
  const hora = texto(a, 'hora', 5);
  if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new ErrorDeHerramienta('"hora" va como HH:MM.');

  // Igual que el formulario: con qué se pagó un gasto, o a qué cuenta entró un ingreso.
  const medioId = texto(a, 'medio_de_pago_id', 64);
  let tarjeta: Card | undefined;
  if (medioId) {
    tarjeta = (await ops.tarjetas(true)).find(c => c.id === medioId);
    if (!tarjeta) throw new ErrorDeHerramienta('Ese medio de pago no existe. Mirá listar_medios_de_pago.');
  }

  const moneda = await ops.moneda();
  const ctx = await contexto(ops);

  // El mismo criterio que el aviso del correo: mismo tipo, mismo monto al
  // centavo, a dos días o menos. Solo frena; quien decide es el usuario.
  // En todas las cuentas y no solo en esta: uno anotado en Personal que después
  // se pasó al negocio sigue siendo el mismo gasto, y acá se anotaría doble.
  if (a.anotar_aunque_se_repita !== true) {
    const cerca = await ops.movimientos({
      type: t, startDate: sumarDias(dia, -2), endDate: sumarDias(dia, 2), limit: 500,
    });
    const iguales = cerca.filter(m => aCentavos(m.amount) === aCentavos(importe));
    if (iguales.length > 0) {
      const parecidos = iguales.map(m => movimientoParaClaude(m, ctx.nombres, ctx.tarjetas));
      const donde = [...new Set(parecidos.map(m => m.cuenta ?? 'sin cuenta'))].join(' y ');
      return {
        texto: `No lo anoté: ya hay ${iguales.length === 1 ? 'uno parecido' : `${iguales.length} parecidos`} en ${donde}.\n${parecidos.map(m => lineaDeMovimiento(m, moneda)).join('\n')}\nSi el usuario confirma que es otro, llamá de nuevo con anotar_aunque_se_repita.`,
        datos: { anotado: false, posibles_repetidos: parecidos },
      };
    }
  }

  const creado = await ops.crear({
    ledger_id: cuenta.id,
    type: t,
    // Lo decide la cuenta, como en el formulario: no se elige aparte.
    scope: cuenta.type,
    amount: importe,
    category: categoria,
    subcategory: subcategoria,
    description: texto(a, 'descripcion', 200) ?? '',
    date: dia,
    hora: hora ?? null,
    source: 'manual',
    payment_method: tarjeta?.name ?? null,
    card_id: tarjeta?.id ?? null,
    receipt_url: null,
  });
  const m = movimientoParaClaude(creado, ctx.nombres, ctx.tarjetas);
  return {
    texto: `Anotado en ${cuenta.name}: ${lineaDeMovimiento(m, moneda)}`,
    datos: { anotado: true, movimiento: m },
  };
}

async function cambiarCategoria(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const id = texto(a, 'movimiento_id', 64);
  if (!id) throw new ErrorDeHerramienta('Falta "movimiento_id".');
  const actual = await ops.movimiento(id);
  if (!actual) throw new ErrorDeHerramienta('Ese movimiento no existe o no tenés acceso.');
  if (!actual.ledger_id) throw new ErrorDeHerramienta('Ese movimiento no está en ninguna cuenta; corregilo en la app.');

  const categoriaPedida = texto(a, 'categoria', 80);
  if (!categoriaPedida) throw new ErrorDeHerramienta('Falta "categoria".');
  const cats = await categoriasDe(ops, actual.ledger_id);
  const { categoria, subcategoria } = resolverCategoria(cats, actual.type, categoriaPedida, texto(a, 'subcategoria', 80));

  const antes = actual.subcategory ? `${actual.category} › ${actual.subcategory}` : actual.category;
  const anterior = { categoria: actual.category, subcategoria: actual.subcategory ?? null };
  const nuevo = await ops.actualizar(id, { category: categoria, subcategory: subcategoria });
  if (!nuevo) throw new ErrorDeHerramienta('Ese movimiento no existe o no tenés acceso.');
  const [ctx, moneda] = await Promise.all([contexto(ops), ops.moneda()]);
  const m = movimientoParaClaude(nuevo, ctx.nombres, ctx.tarjetas);
  return {
    texto: `Cambiado (antes: ${antes}): ${lineaDeMovimiento(m, moneda)}`,
    datos: { movimiento: m, categoria_anterior: anterior.categoria, subcategoria_anterior: anterior.subcategoria },
  };
}

async function verSaldos(ops: Operaciones, a: Args): Promise<ResultadoDeHerramienta> {
  const hoy = await ops.hoy();
  const mes = limitesDelMes(hoy);
  const desde = fecha(a, 'desde') ?? mes.start;
  const hasta = fecha(a, 'hasta') ?? (fecha(a, 'desde') ? hoy : mes.end);
  if (desde > hasta) throw new ErrorDeHerramienta('"desde" es posterior a "hasta".');

  const cuentaId = texto(a, 'cuenta_id', 64);
  const [cuentas, tarjetas, moneda] = await Promise.all([ops.cuentas(), ops.tarjetas(false), ops.moneda()]);
  if (cuentaId && !cuentas.some(c => c.id === cuentaId)) throw new ErrorDeHerramienta('Esa cuenta no existe o no tenés acceso.');

  const [saldos, resumen, pendientes] = await Promise.all([
    ops.saldosDeTarjetas(tarjetas, hoy),
    ops.resumen(cuentaId, desde, hasta),
    ops.movimientos({ ledger_id: cuentaId, category: POR_ASIGNAR, startDate: desde, endDate: hasta, limit: 500 }),
  ]);

  const deCuentas = cuentas.map(c => ({ id: c.id, nombre: c.name, saldo: c.balance }));
  const deTarjetas = tarjetas
    .filter(c => saldos.has(c.id))
    .map(c => ({ id: c.id, nombre: c.name, ultimos4: c.last4 || null, debe: saldos.get(c.id)!.saldo, a_pagar: saldos.get(c.id)!.aPagar }));
  const porCategoria = resumen.byCategory
    .slice()
    .sort((x, y) => y.total - x.total)
    .map(c => ({ categoria: c.category, tipo: nombreTipo(c.type), total: c.total, movimientos: c.count }));
  const dinero = (n: number) => `${moneda} ${n.toFixed(2)}`;

  return {
    texto: [
      'Saldos de las cuentas:',
      ...deCuentas.map(c => `  ${c.nombre}: ${dinero(c.saldo)}`),
      ...(deTarjetas.length ? ['Tarjetas de crédito:', ...deTarjetas.map(c => `  ${c.nombre}${c.ultimos4 ? ` ····${c.ultimos4}` : ''}: debe ${dinero(c.debe)} (a pagar ${dinero(c.a_pagar)})`)] : []),
      `Del ${desde} al ${hasta}${cuentaId ? ` en ${cuentas.find(c => c.id === cuentaId)!.name}` : ''}: ingresos ${dinero(resumen.totalIncome)}, gastos ${dinero(resumen.totalExpenses)}, neto ${dinero(resumen.totalBalance)}.`,
      ...porCategoria.map(c => `  ${c.tipo} · ${c.categoria}: ${dinero(c.total)} (${c.movimientos})`),
      ...(pendientes.length ? [`${pendientes.length} movimiento(s) en "${POR_ASIGNAR}" en ese período.`] : []),
    ].join('\n'),
    datos: {
      moneda,
      cuentas: deCuentas,
      tarjetas: deTarjetas,
      periodo: { desde, hasta, cuenta_id: cuentaId ?? null },
      ingresos: resumen.totalIncome,
      gastos: resumen.totalExpenses,
      neto: resumen.totalBalance,
      por_categoria: porCategoria,
      por_asignar: pendientes.length,
    },
  };
}
