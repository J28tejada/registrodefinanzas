/**
 * "Por asignar": un movimiento que ya pasó pero todavía no se sabe a qué va.
 *
 * El caso que lo trajo: un retiro del cajero. La plata salió de la cuenta el día
 * que se sacó, pero en qué se gastó se sabe después —o nunca—. Anotarlo en
 * cualquier categoría para salir del paso lo deja mal clasificado, y no
 * anotarlo deja el saldo inflado. Ninguna de las dos sirve.
 *
 * Es una categoría con nombre fijo y no una columna nueva a propósito:
 *
 *   - Suma al saldo como cualquier otro movimiento, que es justo lo que se
 *     quiere: la plata ya salió (o entró).
 *   - En las estadísticas aparece como su propia tajada, así que se ve de un
 *     vistazo cuánto falta clasificar en el mes.
 *   - No toca ningún presupuesto: ningún tope se llama así.
 *   - Asignarlo es editarlo y elegirle la categoría (y la cuenta, si va en
 *     otra). No hay un estado que se pueda quedar desincronizado con la
 *     categoría.
 *   - No pide migración. El código nuevo funciona con la base como está, sin
 *     la ventana en que Vercel ya desplegó y la migración todavía no se corrió.
 *
 * No vive en la tabla `categories`: no se crea, no se borra y no se renombra.
 * Por eso tampoco se puede crear una categoría propia con este nombre.
 *
 * Compartido: la web y el teléfono lo importan igual.
 */
export const POR_ASIGNAR = 'Por asignar';

/**
 * Cómo se dibuja. Un reloj de arena y no la etiqueta genérica: la genérica es
 * la de "categoría sin ícono", y esto es otra cosa —algo que espera—. Naranja
 * porque pide atención sin ser un error.
 */
export const DIBUJO_POR_ASIGNAR = { icon: 'espera', color: 'orange' } as const;

/** ¿Este nombre de categoría es el de "por asignar"? Sin distinguir mayúsculas. */
export function esPorAsignar(categoria: string | null | undefined): boolean {
  return (categoria ?? '').trim().toLowerCase() === POR_ASIGNAR.toLowerCase();
}

/** Lo que muestra el aviso: cuántos hay y cuánto suman, por separado. */
export interface ResumenPorAsignar {
  cantidad: number;
  /** Lo que salió y falta asignar: retiros, transferencias sin explicar. */
  salidas: number;
  /** Lo que entró y falta asignar: depósitos de origen dudoso. */
  entradas: number;
}

/**
 * Cuenta los pendientes de una lista de movimientos.
 *
 * Las salidas y las entradas van aparte y no netas: un retiro de 1,000 y un
 * depósito de 1,000 sin asignar no son "nada pendiente", son dos cosas que
 * aclarar.
 */
export function resumirPorAsignar(
  movimientos: { type: 'income' | 'expense'; amount: number; category: string }[],
): ResumenPorAsignar {
  const r: ResumenPorAsignar = { cantidad: 0, salidas: 0, entradas: 0 };
  for (const m of movimientos) {
    if (!esPorAsignar(m.category)) continue;
    r.cantidad += 1;
    // En centavos para no arrastrar el error del punto flotante al sumar.
    if (m.type === 'expense') r.salidas = Math.round(r.salidas * 100 + m.amount * 100) / 100;
    else r.entradas = Math.round(r.entradas * 100 + m.amount * 100) / 100;
  }
  return r;
}

/**
 * Lo que dice el aviso del tablero, armado en un solo lugar para que la web y
 * el teléfono digan exactamente lo mismo.
 *
 * `dinero` es el formateador del usuario: la moneda y los separadores no se
 * deciden acá.
 */
export function textoDelAviso(
  r: ResumenPorAsignar,
  dinero: (n: number) => string,
): { titulo: string; detalle: string } {
  const uno = r.cantidad === 1;
  const titulo = `${r.cantidad} ${uno ? 'movimiento' : 'movimientos'} por asignar`;

  const partes: string[] = [];
  if (r.salidas > 0) partes.push(`${uno ? 'salió' : 'salieron'} ${dinero(r.salidas)}`);
  if (r.entradas > 0) partes.push(`${uno ? 'entró' : 'entraron'} ${dinero(r.entradas)}`);
  const montos = partes.join(' y ');
  const conMayuscula = montos.charAt(0).toUpperCase() + montos.slice(1);

  const detalle = `${conMayuscula}. Tocá para ${uno ? 'ponerle' : 'ponerles'} categoría.`;
  return { titulo, detalle };
}

/** A dónde lleva el aviso: la lista de movimientos, filtrada a los pendientes. */
export function rutaDePorAsignar(): string {
  return `/transactions?${new URLSearchParams({ category: POR_ASIGNAR })}`;
}
