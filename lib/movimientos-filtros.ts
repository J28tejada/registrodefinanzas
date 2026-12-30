/**
 * El periodo y el orden de la lista de movimientos, compartidos por la web y
 * el teléfono.
 *
 * Viven acá y no en cada pantalla porque las dos apps tienen que mostrar lo
 * mismo: si el teléfono ordenara "mayor monto" distinto que la web, los mismos
 * movimientos saldrían en otro orden según dónde se miren.
 */
import { limitesDelMes } from './format';
import type { Transaction, TransactionType } from './types';

export type OrdenDeMovimientos = 'recientes' | 'mayor' | 'menor';

export const ORDENES: { value: OrdenDeMovimientos; label: string }[] = [
  { value: 'recientes', label: 'Recientes' },
  { value: 'mayor', label: 'Mayor monto' },
  { value: 'menor', label: 'Menor monto' },
];

export function ordenValido(valor: unknown): OrdenDeMovimientos {
  return valor === 'mayor' || valor === 'menor' ? valor : 'recientes';
}

/**
 * Ordena una copia; la lista que entra no se toca.
 *
 * "Recientes" deja el orden en que vinieron, que ya es el de la base (fecha y
 * hora, lo último arriba). En los de monto, un empate se desempata por fecha
 * para que dos gastos iguales no bailen de lugar en cada recarga.
 */
export function ordenarMovimientos<T extends Pick<Transaction, 'amount' | 'date'>>(
  movimientos: T[],
  orden: OrdenDeMovimientos,
): T[] {
  if (orden === 'recientes') return [...movimientos];
  const signo = orden === 'mayor' ? -1 : 1;
  return movimientos
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      const porMonto = (Number(a.m.amount) - Number(b.m.amount)) * signo;
      if (porMonto !== 0) return porMonto;
      if (a.m.date !== b.m.date) return a.m.date < b.m.date ? 1 : -1;
      return a.i - b.i;
    })
    .map(x => x.m);
}

/** Lo que muestra la lista: el tipo elegido ('all' o '' es todo) y en el orden elegido. */
export function filtrarYOrdenar<T extends Pick<Transaction, 'amount' | 'date' | 'type'>>(
  movimientos: T[],
  tipo: TransactionType | 'all' | '',
  orden: OrdenDeMovimientos,
): T[] {
  const delTipo = tipo === 'all' || tipo === '' ? movimientos : movimientos.filter(m => m.type === tipo);
  return ordenarMovimientos(delTipo, orden);
}

/**
 * El periodo de la lista. Un mes entero se mira con las flechas, como en el
 * tablero; un rango a medida es lo que alguien eligió con las fechas.
 */
export type Periodo =
  | { modo: 'mes'; mes: string } // YYYY-MM-01
  | { modo: 'rango'; desde: string; hasta: string };

/** El primer día del mes de una fecha YYYY-MM-DD. */
export function inicioDeMes(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

/** Corre un mes (YYYY-MM-01) para atrás o para adelante. */
export function moverMes(mes: string, pasos: number): string {
  const [a, m] = mes.split('-').map(Number);
  const total = a * 12 + (m - 1) + pasos;
  const anio = Math.floor(total / 12);
  const mesNuevo = (total % 12) + 1;
  return `${anio}-${String(mesNuevo).padStart(2, '0')}-01`;
}

/**
 * El periodo con que abre la pantalla.
 *
 * Sin fechas en la dirección, el mes actual: una lista de todo lo que hubo
 * desde siempre no le sirve a nadie para mirar cómo va. Con fechas (el tablero
 * enlaza acá con las de su mes), si son un mes justo se abre en ese mes con sus
 * flechas; si no, como rango.
 *
 * La excepción es una categoría sin fechas: es el aviso de "por asignar", que
 * cuenta los pendientes de cualquier mes. Abrirlo en el mes actual escondería
 * los de meses anteriores, que son justo los que hay que ir a ver.
 */
export function periodoInicial(
  desde: string | undefined | null,
  hasta: string | undefined | null,
  hoy: string,
  categoria?: string | null,
): Periodo {
  const d = desde ?? '';
  const h = hasta ?? '';
  if (!d && !h) {
    return categoria ? { modo: 'rango', desde: '', hasta: '' } : { modo: 'mes', mes: inicioDeMes(hoy) };
  }
  if (d && h) {
    const mes = inicioDeMes(d);
    const { start, end } = limitesDelMes(mes);
    if (d === start && h === end) return { modo: 'mes', mes };
  }
  return { modo: 'rango', desde: d, hasta: h };
}

/** Las fechas que se le piden a la base para un periodo. Vacío es sin límite. */
export function fechasDelPeriodo(p: Periodo): { desde: string; hasta: string } {
  if (p.modo === 'mes') {
    const { start, end } = limitesDelMes(p.mes);
    return { desde: start, hasta: end };
  }
  return { desde: p.desde, hasta: p.hasta };
}

/** Cómo se lee un rango a medida arriba de la lista. */
export function textoDelRango(desde: string, hasta: string, fecha: (iso: string) => string): string {
  if (desde && hasta) return `Del ${fecha(desde)} al ${fecha(hasta)}`;
  if (desde) return `Desde el ${fecha(desde)}`;
  if (hasta) return `Hasta el ${fecha(hasta)}`;
  return 'Todas las fechas';
}
