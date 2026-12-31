/**
 * Pasar movimientos ya anotados de una cuenta propia a otra.
 *
 * El caso que lo trajo: todo cae en Personal —los avisos del banco se anotan
 * ahí solos— y una parte es del negocio. Borrarlos y volverlos a anotar perdía
 * la hora, la tarjeta y de dónde salieron; editarlos de a uno no alcanza cuando
 * son cientos.
 *
 * Pasar NO es una transferencia de plata: no crea ningún movimiento. El mismo
 * movimiento, con su fecha, hora, monto, tipo, tarjeta y descripción, cambia de
 * cuenta con su categoría. Las categorías son de cada cuenta (0018), así que la
 * de Personal puede no existir allá: en ese caso se crea, con el mismo ícono y
 * color. Pedir que se elija otra obligaba a decidir dos veces lo mismo.
 *
 * Acá viven las reglas y los textos, compartidos: la web y el teléfono tienen
 * que decidir la misma categoría y decir lo mismo. Lo que toca la base está en
 * `pasarDeCuenta` y `devolverDeCuenta`, en `lib/db.ts`.
 */
import type { Category, Transaction, TransactionType } from './types';
import { normalizarTexto } from './extractos/cotejar';
import { esUuid } from './extractos-campos';
import { sugerirIcono } from './categorias-catalogo';
import { esPorAsignar, POR_ASIGNAR } from './por-asignar';

/** Cuántos se pueden pasar de una vez. Más que esto es una lista que nadie miró. */
export const MAX_POR_PASE = 1000;

/** Qué categoría les queda en la cuenta nueva. */
export type CategoriaAlPasar =
  /** La que ya tienen. Si allá no existe, se crea. */
  | { modo: 'misma' }
  /** Una de la cuenta nueva (o "Por asignar"), la misma para todos. */
  | { modo: 'elegida'; category: string; subcategory: string | null };

const TIPOS: TransactionType[] = ['expense', 'income'];

/**
 * La elección va por tipo: una categoría es de gasto o de ingreso, y en una
 * tanda pueden ir de los dos. Sin elección para un tipo vale 'misma'.
 */
export type CategoriasAlPasar = Partial<Record<TransactionType, CategoriaAlPasar>>;

export interface PedidoDePase {
  ids: string[];
  /** La cuenta a la que van. */
  ledger_id: string;
  categorias: CategoriasAlPasar;
}

/** Dónde estaba un movimiento antes de pasarlo: con esto se deshace. */
export interface LugarAnterior {
  id: string;
  ledger_id: string | null;
  category: string;
  subcategory: string | null;
}

/** Una categoría (o subcategoría, si tiene `parent_id`) que se creó al pasar. */
export type CategoriaCreada = Pick<Category, 'id' | 'name' | 'parent_id'>;

export interface PedidoDeVuelta {
  /** La cuenta donde están ahora. El que ya no está ahí no se toca. */
  ledger_id: string;
  anteriores: LugarAnterior[];
  /** Las categorías que creó el pase: al deshacer se sacan las que nadie más usó. */
  creadas?: string[];
}

export interface ResultadoDePase {
  pasados: number;
  /** Cuántos quedaron en "Por asignar" en la cuenta nueva. */
  porAsignar: number;
  /** Las categorías que no existían en la cuenta nueva y se crearon. */
  creadas: CategoriaCreada[];
  anteriores: LugarAnterior[];
  /** Vacío si salió entero. Si se cortó por la mitad, cuántos faltaron. */
  aviso: string;
}

export interface ResultadoDeVuelta {
  devueltos: number;
  /** Cuántas categorías de las que creó el pase se sacaron. */
  categoriasQuitadas: number;
  aviso: string;
}

// ─── La categoría en la cuenta nueva ──────────────────────────────────────────

/** El tope de `createCategory`. Un nombre más largo no se puede crear. */
const LARGO_DE_CATEGORIA = 40;

/** Lo que hace falta de un movimiento para saber qué categoría le queda. */
type ConCategoria = Pick<Transaction, 'type' | 'category' | 'subcategory'> & { ledger_id?: string | null };

/** Una que no existe en la cuenta nueva y hay que crear antes de pasar. */
export interface CategoriaPorCrear {
  /** Inventado acá, para que una subcategoría pueda colgar de una principal que tampoco existe. */
  id: string;
  type: TransactionType;
  name: string;
  /** El id de la principal: uno de verdad, o el inventado de otra de esta lista. */
  parent_id: string | null;
  /** El nombre de esa principal, para decirlo. */
  padre: string | null;
  icon: string | null;
  color: string | null;
}

export interface PlanDeCategorias {
  /** La categoría de cada movimiento, en su orden. Null si la elegida no existe allá. */
  lugares: ({ category: string; subcategory: string | null } | null)[];
  /** Lo que falta crear, las principales antes que sus subcategorías. */
  porCrear: CategoriaPorCrear[];
}

/**
 * Busca por nombre entre las de un nivel. Gana el nombre idéntico; si no hay, el
 * que es igual sin mirar mayúsculas, tildes ni espacios, para que "suscripción"
 * no termine al lado de "Suscripcion". Un nombre hecho solo de símbolos se queda
 * sin letras que comparar, y ahí vale solo el idéntico.
 */
function buscar(
  lista: Category[], tipo: TransactionType, padreId: string | null, nombre: string,
): Category | undefined {
  const nivel = lista.filter(c => c.type === tipo && (c.parent_id ?? null) === padreId);
  const buscado = normalizarTexto(nombre);
  return nivel.find(c => c.name === nombre)
    ?? (buscado ? nivel.find(c => normalizarTexto(c.name) === buscado) : undefined);
}

/** El nombre listo para crear, o vacío si no se puede crear una así. */
function nombreQueSePuede(nombre: string | null | undefined): string {
  const limpio = (nombre ?? '').trim().replace(/\s+/g, ' ');
  return esPorAsignar(limpio) || limpio.length > LARGO_DE_CATEGORIA ? '' : limpio;
}

/**
 * Qué categoría le queda a cada movimiento y cuáles hay que crear para eso.
 *
 * Devuelve el nombre como está guardado allá: los totales y los presupuestos
 * agrupan por nombre exacto, y "transporte" sería otra tajada que "Transporte".
 *
 * Los movimientos se miran uno atrás de otro y lo que hay que crear para el
 * primero ya cuenta para el segundo: veinte de "Suscripciones" crean una sola.
 *
 * `delOrigen` son las de las cuentas de donde salen, para copiar el dibujo. Las
 * pantallas no las necesitan: solo muestran los nombres.
 */
export function planDeCategorias(
  movimientos: ConCategoria[],
  elecciones: CategoriasAlPasar,
  delDestino: Category[],
  delOrigen: Category[] = [],
): PlanDeCategorias {
  const lista = [...delDestino];
  const porCrear: CategoriaPorCrear[] = [];

  const crear = (
    type: TransactionType, name: string, padre: Category | null, dibujo: { icon: string | null; color: string | null },
  ): Category => {
    const id = `nueva-${porCrear.length + 1}`;
    porCrear.push({ id, type, name, parent_id: padre?.id ?? null, padre: padre?.name ?? null, icon: dibujo.icon, color: dibujo.color });
    const nueva: Category = {
      id, ledger_id: '', name, type, origen: 'usuario', parent_id: padre?.id ?? null, ...dibujo, created_at: '',
    };
    lista.push(nueva);
    return nueva;
  };

  const lugares = movimientos.map(m => {
    const eleccion = elecciones[m.type];
    if (eleccion?.modo === 'elegida') {
      if (esPorAsignar(eleccion.category)) return { category: POR_ASIGNAR, subcategory: null };
      // La elegida sale de la lista de allá: una que no está no se inventa.
      const elegida = buscar(delDestino, m.type, null, eleccion.category);
      if (!elegida) return null;
      const sub = eleccion.subcategory ? buscar(delDestino, m.type, elegida.id, eleccion.subcategory) : undefined;
      return { category: elegida.name, subcategory: sub?.name ?? null };
    }

    if (esPorAsignar(m.category)) return { category: POR_ASIGNAR, subcategory: null };
    const suyas = delOrigen.filter(c => c.ledger_id === m.ledger_id);
    const enOrigen = buscar(suyas, m.type, null, m.category);

    let principal = buscar(lista, m.type, null, m.category);
    if (!principal) {
      const nombre = nombreQueSePuede(enOrigen?.name ?? m.category);
      // Solo puede pasar con un texto que nunca fue una categoría (lo escribió
      // un chat): queda pendiente, que es mejor que no poder pasarlo.
      if (!nombre) return { category: POR_ASIGNAR, subcategory: null };
      principal = crear(m.type, nombre, null, enOrigen
        ? { icon: enOrigen.icon ?? null, color: enOrigen.color ?? null }
        : { icon: sugerirIcono(nombre), color: null });
    }

    const nombreDeSub = nombreQueSePuede(m.subcategory);
    if (!nombreDeSub) return { category: principal.name, subcategory: null };
    const subEnOrigen = enOrigen && buscar(suyas, m.type, enOrigen.id, nombreDeSub);
    const sub = buscar(lista, m.type, principal.id, nombreDeSub)
      // Sin dibujo propio: hereda el de su categoría, como las que trae la app.
      ?? crear(m.type, subEnOrigen?.name ?? nombreDeSub, principal, {
        icon: subEnOrigen?.icon ?? null, color: subEnOrigen?.color ?? null,
      });
    return { category: principal.name, subcategory: sub.name };
  });

  return { lugares, porCrear };
}

/** Lo que va a pasar con los de un tipo, para mostrarlo antes de tocar el botón. */
export interface PreviaDeTipo {
  tipo: TransactionType;
  cantidad: number;
  /** Cuántos tienen categoría puesta; los demás están en "Por asignar" y ahí siguen. */
  conCategoria: number;
  /** Las que se crean allá si se deja la misma, listas para leer. */
  nuevas: string[];
}

/** Los tipos que hay en la selección, gastos primero, con lo que se crearía para cada uno. */
export function previaDelPase(movimientos: ConCategoria[], delDestino: Category[]): PreviaDeTipo[] {
  return TIPOS.flatMap(tipo => {
    const suyos = movimientos.filter(m => m.type === tipo);
    if (suyos.length === 0) return [];
    const plan = planDeCategorias(suyos, {}, delDestino);
    return [{
      tipo,
      cantidad: suyos.length,
      conCategoria: plan.lugares.filter(l => l && !esPorAsignar(l.category)).length,
      nuevas: nombresDeNuevas(plan.porCrear),
    }];
  });
}

/** Las principales por su nombre; una subcategoría sola, solo si su principal ya existe. */
function nombresDeNuevas(porCrear: CategoriaPorCrear[]): string[] {
  const inventadas = new Set(porCrear.map(c => c.id));
  return porCrear
    .filter(c => !c.parent_id || !inventadas.has(c.parent_id))
    .map(c => (c.padre ? `${c.padre} › ${c.name}` : c.name));
}

/**
 * Con qué arranca elegida la categoría: la misma que tienen. Solo si ninguno
 * tiene, "Por asignar": ofrecer "la misma" ahí no querría decir nada.
 */
export function eleccionInicial(previa: PreviaDeTipo): CategoriaAlPasar {
  return previa.conCategoria > 0
    ? { modo: 'misma' }
    : { modo: 'elegida', category: POR_ASIGNAR, subcategory: null };
}

/**
 * Lo que dice el formulario al cambiarle la cuenta a un movimiento ya anotado:
 * qué se crea al guardar. Vacío si la categoría ya existe allá.
 */
export function avisoAlCambiarDeCuenta(tx: ConCategoria, delDestino: Category[], cuenta: string): string {
  const { lugares: [lugar], porCrear } = planDeCategorias([tx], {}, delDestino);
  if (!lugar) return '';
  if (esPorAsignar(lugar.category)) {
    return esPorAsignar(tx.category) ? '' : `Va a quedar en ${POR_ASIGNAR}: ese nombre es demasiado largo para una categoría.`;
  }
  if (porCrear.length === 0) return '';
  const nombre = lugar.subcategory ? `${lugar.category} › ${lugar.subcategory}` : lugar.category;
  return `${nombre} no existe en ${cuenta}: se crea al guardar.`;
}

/** Los que de verdad se pasarían: los que ya están en esa cuenta no cuentan. */
export function losQueSePasan<T extends Pick<Transaction, 'ledger_id'>>(movimientos: T[], destinoId: string): T[] {
  return movimientos.filter(m => m.ledger_id !== destinoId);
}

// ─── Lo que entra, revisado ───────────────────────────────────────────────────
//
// La web lo corre en la ruta y `lib/db.ts` también: el teléfono la llama sin
// ruta en el medio.

type Leido<T> = { ok: true; pedido: T } | { ok: false; error: string };

const NO_SE_ENTIENDE = 'Ese pedido no se entiende.';

function leerCategoria(v: unknown): CategoriaAlPasar | null {
  if (typeof v !== 'object' || v === null) return null;
  const c = v as Record<string, unknown>;
  if (c.modo === 'misma') return { modo: 'misma' };
  if (c.modo !== 'elegida') return null;
  if (typeof c.category !== 'string' || !c.category.trim() || c.category.length > 80) return null;
  if (c.subcategory != null && (typeof c.subcategory !== 'string' || c.subcategory.length > 80)) return null;
  return {
    modo: 'elegida',
    category: c.category.trim(),
    subcategory: (c.subcategory as string | null | undefined)?.trim() || null,
  };
}

export function leerPedidoDePase(b: Record<string, unknown>): Leido<PedidoDePase> {
  if (!esUuid(b.ledger_id)) return { ok: false, error: 'Elegí a qué cuenta van.' };
  if (!Array.isArray(b.ids) || b.ids.length === 0) return { ok: false, error: 'Elegí al menos un movimiento.' };
  if (b.ids.length > MAX_POR_PASE) {
    return { ok: false, error: `Son demasiados de una vez. Pasá hasta ${MAX_POR_PASE}.` };
  }
  if (!b.ids.every(esUuid)) return { ok: false, error: NO_SE_ENTIENDE };

  const categorias: CategoriasAlPasar = {};
  const pedidas = (b.categorias ?? {}) as Record<string, unknown>;
  if (typeof pedidas !== 'object' || Array.isArray(pedidas)) return { ok: false, error: NO_SE_ENTIENDE };
  for (const tipo of TIPOS) {
    if (pedidas[tipo] === undefined) continue;
    const leida = leerCategoria(pedidas[tipo]);
    if (!leida) return { ok: false, error: 'Elegí una categoría de la cuenta nueva.' };
    categorias[tipo] = leida;
  }
  // Sin repetidos: el mismo id dos veces haría que la cuenta de pasados no cierre.
  return { ok: true, pedido: { ids: [...new Set(b.ids as string[])], ledger_id: b.ledger_id, categorias } };
}

export function leerPedidoDeVuelta(b: Record<string, unknown>): Leido<PedidoDeVuelta> {
  if (!esUuid(b.ledger_id) || !Array.isArray(b.anteriores)
    || b.anteriores.length === 0 || b.anteriores.length > MAX_POR_PASE) {
    return { ok: false, error: NO_SE_ENTIENDE };
  }
  const anteriores = new Map<string, LugarAnterior>();
  for (const v of b.anteriores as unknown[]) {
    const a = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    // La categoría se devuelve como estaba aunque hoy no esté en la lista: hay
    // movimientos viejos, o del chat, con una que nunca se creó.
    if (!esUuid(a.id) || !(a.ledger_id === null || esUuid(a.ledger_id))
      || typeof a.category !== 'string' || !a.category || a.category.length > 200
      || !(a.subcategory == null || (typeof a.subcategory === 'string' && a.subcategory.length <= 200))) {
      return { ok: false, error: NO_SE_ENTIENDE };
    }
    anteriores.set(a.id, {
      id: a.id, ledger_id: a.ledger_id, category: a.category, subcategory: (a.subcategory as string | null | undefined) ?? null,
    });
  }
  // Una versión anterior de la app, abierta desde antes, no las manda.
  const creadas = b.creadas ?? [];
  if (!Array.isArray(creadas) || creadas.length > MAX_POR_PASE || !creadas.every(esUuid)) {
    return { ok: false, error: NO_SE_ENTIENDE };
  }
  return { ok: true, pedido: { ledger_id: b.ledger_id, anteriores: [...anteriores.values()], creadas } };
}

// ─── Los textos ───────────────────────────────────────────────────────────────

export const PASE = {
  elegirVarios: 'Elegir varios',
  dejarDeElegir: 'Dejar de elegir',
  todos: 'Elegir todos',
  ninguno: 'Quitar todos',
  /** El botón de la barra; `boton` es lo mismo dicho entero, para el lector de pantalla. */
  pasar: 'Pasar',
  boton: 'Pasar a otra cuenta',
  titulo: 'Pasar a otra cuenta',
  cuenta: '¿A qué cuenta?',
  elegirCuenta: 'Elegí una cuenta',
  sinOtraCuenta: 'No tenés otra cuenta a la cual pasarlos. Creá una desde el selector de cuentas.',
  compartida: 'Es una cuenta compartida: los van a ver las otras personas que la usan.',
  misma: 'La misma que tienen',
  subcategoria: 'Subcategoría',
  sinSubcategoria: 'Sin subcategoría',
  cargando: 'Cargando las categorías de esa cuenta…',
  nota: 'No se crea ningún movimiento nuevo: son los mismos, con su fecha, monto y tarjeta, en la otra cuenta.',
  pasando: 'Pasando…',
  cancelar: 'Cancelar',
  cerrar: 'Cerrar',
  deshacer: 'Deshacer',
  deshaciendo: 'Deshaciendo…',
  fallo: 'No se pudieron pasar. Probá de nuevo.',
  falloAlDeshacer: 'No se pudo deshacer. Probá de nuevo.',
} as const;

const movs = (n: number) => `${n} ${n === 1 ? 'movimiento' : 'movimientos'}`;

/** Lo que dice la barra: cuántos hay elegidos, y cuántos no se ven con el filtro de ahora. */
export function textoDeElegidos(elegidos: number, fueraDeVista: number): string {
  if (elegidos === 0) return 'Tocá los que quieras pasar';
  const base = `${elegidos} ${elegidos === 1 ? 'elegido' : 'elegidos'}`;
  if (fueraDeVista === 0) return base;
  return `${base}, ${fueraDeVista} fuera de esta lista`;
}

/** "12 movimientos", con lo que salió y lo que entró por separado. */
export function textoDeLoElegido(
  movimientos: Pick<Transaction, 'type' | 'amount'>[], dinero: (n: number) => string,
): string {
  // En centavos para no arrastrar el error del punto flotante al sumar.
  const suma = (tipo: TransactionType) =>
    movimientos.filter(m => m.type === tipo).reduce((s, m) => s + Math.round(m.amount * 100), 0) / 100;
  const partes = [movs(movimientos.length)];
  const gastos = suma('expense');
  const ingresos = suma('income');
  if (gastos > 0) partes.push(`gastos ${dinero(gastos)}`);
  if (ingresos > 0) partes.push(`ingresos ${dinero(ingresos)}`);
  return partes.join(' · ');
}

/** La etiqueta del selector de categoría de un tipo. */
export function etiquetaDeCategoria(tipo: TransactionType, hayDeLosDos: boolean): string {
  if (!hayDeLosDos) return 'Categoría allá';
  return tipo === 'expense' ? 'Categoría de los gastos' : 'Categoría de los ingresos';
}

/** Cuántos nombres se leen de un vistazo; el resto se cuenta. */
const NOMBRES_A_LA_VISTA = 3;

function enumerar(nombres: string[]): string {
  if (nombres.length > NOMBRES_A_LA_VISTA) {
    return `${nombres.slice(0, NOMBRES_A_LA_VISTA).join(', ')} y ${nombres.length - NOMBRES_A_LA_VISTA} más`;
  }
  return nombres.length < 2 ? nombres.join('') : `${nombres.slice(0, -1).join(', ')} y ${nombres[nombres.length - 1]}`;
}

/** Lo que explica la elección, debajo del selector. Vacío si no hay nada que aclarar. */
export function explicarCategoria(previa: PreviaDeTipo, eleccion: CategoriaAlPasar, cuenta: string): string {
  if (eleccion.modo === 'elegida') {
    if (!esPorAsignar(eleccion.category)) return '';
    return previa.cantidad === 1
      ? 'Cuenta en el saldo igual, y le ponés la categoría cuando quieras.'
      : 'Cuentan en el saldo igual, y les ponés la categoría cuando quieras.';
  }
  if (previa.nuevas.length === 0) return '';
  return previa.nuevas.length === 1
    ? `${previa.nuevas[0]} no existe en ${cuenta}: se crea al pasar.`
    : `Se crean en ${cuenta} las que faltan: ${enumerar(previa.nuevas)}.`;
}

/** Los que ya estaban en la cuenta elegida, que no se tocan. */
export function textoDeLosQueYaEstan(n: number, cuenta: string): string {
  return n === 1 ? `Uno ya está en ${cuenta} y no cambia.` : `${n} ya están en ${cuenta} y no cambian.`;
}

export function textoDelBoton(n: number): string {
  return n === 0 ? PASE.pasar : `${PASE.pasar} ${movs(n)}`;
}

/** Qué se creó: las principales por su nombre, o las subcategorías si solo hubo de esas. */
function textoDeCreadas(creadas: CategoriaCreada[]): string {
  const principales = creadas.filter(c => !c.parent_id);
  const [cuales, una, varias] = principales.length > 0
    ? [principales, 'la categoría', 'categorías']
    : [creadas, 'la subcategoría', 'subcategorías'];
  if (cuales.length === 0) return '';
  const nombres = enumerar(cuales.map(c => c.name));
  return cuales.length === 1 ? `Se creó ${una} ${nombres}.` : `Se crearon ${cuales.length} ${varias}: ${nombres}.`;
}

/** El cartel de después: qué pasó, y qué quedó por hacer. */
export function textoDePasados(
  r: Pick<ResultadoDePase, 'pasados' | 'porAsignar' | 'creadas' | 'aviso'>, cuenta: string,
): string {
  const partes = [`${movs(r.pasados)} ${r.pasados === 1 ? 'pasó' : 'pasaron'} a ${cuenta}.`];
  const creadas = textoDeCreadas(r.creadas);
  if (creadas) partes.push(creadas);
  if (r.porAsignar > 0) {
    partes.push(r.porAsignar === r.pasados
      ? (r.pasados === 1 ? `Está en ${POR_ASIGNAR}.` : `Están en ${POR_ASIGNAR}.`)
      : `${r.porAsignar} ${r.porAsignar === 1 ? 'está' : 'están'} en ${POR_ASIGNAR}.`);
  }
  if (r.aviso) partes.push(r.aviso);
  return partes.join(' ');
}

export function textoDeDevueltos(r: ResultadoDeVuelta): string {
  const partes = [r.devueltos === 1
    ? '1 movimiento volvió a su cuenta, con la categoría que tenía.'
    : `${r.devueltos} movimientos volvieron a su cuenta, con la categoría que tenían.`];
  if (r.categoriasQuitadas > 0) {
    partes.push(r.categoriasQuitadas === 1
      ? 'También se sacó la categoría que se había creado.'
      : `También se sacaron las ${r.categoriasQuitadas} categorías que se habían creado.`);
  }
  if (r.aviso) partes.push(r.aviso);
  return partes.join(' ');
}

/** Cuando la base corta por la mitad: los que faltaron siguen donde estaban. */
export function avisoDeCorte(hechos: number, total: number): string {
  const faltan = total - hechos;
  return `${faltan === 1 ? 'Falta 1, que sigue' : `Faltan ${faltan}, que siguen`} donde estaba${faltan === 1 ? '' : 'n'}: probá de nuevo con ${faltan === 1 ? 'ese' : 'esos'}.`;
}
