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
 * cuenta. Lo único que puede cambiar además es la categoría, porque las
 * categorías son de cada cuenta (0018) y la de Personal puede no existir allá.
 *
 * Acá viven las reglas y los textos, compartidos: la web y el teléfono tienen
 * que decidir la misma categoría y decir lo mismo. Lo que toca la base está en
 * `pasarDeCuenta` y `devolverDeCuenta`, en `lib/db.ts`.
 */
import type { Category, Transaction, TransactionType } from './types';
import { resolverCategoria } from './extractos/categorizar';
import { esUuid } from './extractos-campos';
import { esPorAsignar, POR_ASIGNAR } from './por-asignar';

/** Cuántos se pueden pasar de una vez. Más que esto es una lista que nadie miró. */
export const MAX_POR_PASE = 1000;

/** Qué categoría les queda en la cuenta nueva. */
export type CategoriaAlPasar =
  /** La que ya tienen, si allá existe una con ese nombre; si no, "Por asignar". */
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

export interface PedidoDeVuelta {
  /** La cuenta donde están ahora. El que ya no está ahí no se toca. */
  ledger_id: string;
  anteriores: LugarAnterior[];
}

export interface ResultadoDePase {
  pasados: number;
  /** Cuántos quedaron en "Por asignar" en la cuenta nueva. */
  porAsignar: number;
  anteriores: LugarAnterior[];
  /** Vacío si salió entero. Si se cortó por la mitad, cuántos faltaron. */
  aviso: string;
}

export interface ResultadoDeVuelta {
  devueltos: number;
  aviso: string;
}

// ─── La categoría en la cuenta nueva ──────────────────────────────────────────

/**
 * La categoría que le queda a un movimiento, o null si la elegida no existe en
 * la cuenta nueva para ese tipo.
 *
 * Devuelve el nombre como está guardado allá: los totales y los presupuestos
 * agrupan por nombre exacto, y "transporte" sería otra tajada que "Transporte".
 */
export function categoriaAlPasar(
  tx: Pick<Transaction, 'type' | 'category' | 'subcategory'>,
  eleccion: CategoriaAlPasar | undefined,
  delDestino: Category[],
): { category: string; subcategory: string | null } | null {
  const elegida = eleccion?.modo === 'elegida' ? eleccion : null;
  const nombre = elegida ? elegida.category : tx.category;
  if (esPorAsignar(nombre)) return { category: POR_ASIGNAR, subcategory: null };

  const r = resolverCategoria(delDestino, tx.type, nombre, elegida ? elegida.subcategory : tx.subcategory);
  if (r) return { category: r.categoria, subcategory: r.subcategoria };
  // La misma que no existe allá queda pendiente en vez de inventarse: con el
  // nombre viejo no se podría elegir ni entraría en ningún presupuesto.
  return elegida ? null : { category: POR_ASIGNAR, subcategory: null };
}

/** Lo que va a pasar con los de un tipo, para mostrarlo antes de tocar el botón. */
export interface PreviaDeTipo {
  tipo: TransactionType;
  cantidad: number;
  /** De los que tienen categoría puesta, cuántos la conservan. */
  conservan: number;
  /** Cuántos quedarían en "Por asignar" si se deja la misma categoría. */
  sinCategoriaAlla: number;
}

/** Los tipos que hay en la selección, gastos primero, con cuántos conservan su categoría. */
export function previaDelPase(
  movimientos: Pick<Transaction, 'type' | 'category' | 'subcategory'>[],
  delDestino: Category[],
): PreviaDeTipo[] {
  return TIPOS.flatMap(tipo => {
    const suyos = movimientos.filter(m => m.type === tipo);
    if (suyos.length === 0) return [];
    const conservan = suyos.filter(m =>
      !esPorAsignar(categoriaAlPasar(m, { modo: 'misma' }, delDestino)?.category)).length;
    return [{ tipo, cantidad: suyos.length, conservan, sinCategoriaAlla: suyos.length - conservan }];
  });
}

/**
 * Con qué arranca elegida la categoría: la misma si a alguno le sirve, y si no
 * "Por asignar". De Personal a un negocio casi ningún nombre coincide, y
 * ofrecer "la misma" ahí sería prometer algo que no pasa.
 */
export function eleccionInicial(previa: PreviaDeTipo): CategoriaAlPasar {
  return previa.conservan > 0
    ? { modo: 'misma' }
    : { modo: 'elegida', category: POR_ASIGNAR, subcategory: null };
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
  return { ok: true, pedido: { ledger_id: b.ledger_id, anteriores: [...anteriores.values()] } };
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

/** Lo que explica la elección, debajo del selector. Vacío si no hay nada que aclarar. */
export function explicarCategoria(previa: PreviaDeTipo, eleccion: CategoriaAlPasar): string {
  if (eleccion.modo === 'elegida') {
    if (!esPorAsignar(eleccion.category)) return '';
    return previa.cantidad === 1
      ? 'Cuenta en el saldo igual, y le ponés la categoría cuando quieras.'
      : 'Cuentan en el saldo igual, y les ponés la categoría cuando quieras.';
  }
  if (previa.sinCategoriaAlla === 0) return '';
  const uno = previa.sinCategoriaAlla === 1;
  return `${previa.sinCategoriaAlla} ${uno ? 'queda' : 'quedan'} en ${POR_ASIGNAR}: su categoría no existe en esa cuenta.`;
}

/** Los que ya estaban en la cuenta elegida, que no se tocan. */
export function textoDeLosQueYaEstan(n: number, cuenta: string): string {
  return n === 1 ? `Uno ya está en ${cuenta} y no cambia.` : `${n} ya están en ${cuenta} y no cambian.`;
}

export function textoDelBoton(n: number): string {
  return n === 0 ? PASE.pasar : `${PASE.pasar} ${movs(n)}`;
}

/** El cartel de después: qué pasó, y qué quedó por hacer. */
export function textoDePasados(r: Pick<ResultadoDePase, 'pasados' | 'porAsignar' | 'aviso'>, cuenta: string): string {
  const partes = [`${movs(r.pasados)} ${r.pasados === 1 ? 'pasó' : 'pasaron'} a ${cuenta}.`];
  if (r.porAsignar > 0) {
    partes.push(r.porAsignar === r.pasados
      ? (r.pasados === 1 ? `Quedó en ${POR_ASIGNAR}.` : `Quedaron en ${POR_ASIGNAR}.`)
      : `${r.porAsignar} ${r.porAsignar === 1 ? 'quedó' : 'quedaron'} en ${POR_ASIGNAR}.`);
  }
  if (r.aviso) partes.push(r.aviso);
  return partes.join(' ');
}

export function textoDeDevueltos(r: ResultadoDeVuelta): string {
  const base = r.devueltos === 1
    ? '1 movimiento volvió a su cuenta, con la categoría que tenía.'
    : `${r.devueltos} movimientos volvieron a su cuenta, con la categoría que tenían.`;
  return r.aviso ? `${base} ${r.aviso}` : base;
}

/** Cuando la base corta por la mitad: los que faltaron siguen donde estaban. */
export function avisoDeCorte(hechos: number, total: number): string {
  const faltan = total - hechos;
  return `${faltan === 1 ? 'Falta 1, que sigue' : `Faltan ${faltan}, que siguen`} donde estaba${faltan === 1 ? '' : 'n'}: probá de nuevo con ${faltan === 1 ? 'ese' : 'esos'}.`;
}
