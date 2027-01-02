/**
 * De qué cuenta salió, a cuál entró: lo que el chat tiene que saber para que el
 * saldo de cada una dé igual que el banco.
 *
 * Todo esto es código y no modelo por lo mismo que la agrupación: si el usuario
 * no dijo con qué pagó, el modelo elige una cuenta que suene bien, y una cuenta
 * inventada es peor que ninguna. Descuadra dos en lugar de una y no se nota.
 */
import { Card, CardKind } from '@/lib/types';
import { cuentaQueMueve, cuentasDeTraspaso, nombreConDigitos, pideCuenta } from '@/lib/cuadre';
import { Medio, MovimientoPropuesto, PendingPayload } from './types';

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const palabras = (s: string) => sinTildes(s).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/** Con qué palabras se nombra cada clase, además de su nombre. */
const COMO_LE_DICEN: Record<CardKind, string[]> = {
  cash: ['efectivo', 'cash'],
  debit: ['debito'],
  credit: ['credito'],
  savings: ['ahorro', 'ahorros'],
  checking: ['corriente'],
  transfer: [],
  other: [],
};

/** Lo que acompaña a una cuenta en una respuesta: "con la visa", "del popular". */
const RELLENO = new Set([
  'de', 'del', 'la', 'el', 'con', 'mi', 'desde', 'a', 'al', 'en', 'por', 'cuenta', 'tarjeta', 'salio', 'entro', 'fue', 'era',
]);

/** Las que dicen de dónde salió la plata. "Transferencia" dice cómo, no de dónde. */
export function mediosParaElegir(cards: Card[]): Card[] {
  return cards.filter(c => !c.archived && (c.kind === 'debit' || cuentaQueMueve(c) !== null));
}

export const comoMedio = (c: Card): Medio => ({ id: c.id, nombre: nombreConDigitos(c) });

/**
 * La cuenta que nombra un texto, por número de la lista o por nombre. Null si no
 * se entiende o encaja con dos: se pregunta, no se adivina.
 *
 * Todas las palabras tienen que ser de la cuenta (o relleno). Así "con la visa"
 * la elige y "gasté 300 en efectivo" no: eso es otro movimiento, y tomarlo como
 * respuesta lo perdería.
 */
export function elegirMedio(texto: string | null | undefined, cards: Card[]): Card | null {
  const todas = palabras(texto ?? '');
  if (todas.length === 0) return null;
  if (todas.length === 1 && /^\d{1,2}$/.test(todas[0])) return cards[Number(todas[0]) - 1] ?? null;

  const utiles = todas.filter(p => !RELLENO.has(p));
  if (utiles.length === 0) return null;
  const nombradas = cards.filter(c => {
    const suyas = new Set([...palabras(c.name), ...COMO_LE_DICEN[c.kind], ...(c.last4 ? [c.last4] : [])]);
    return utiles.every(p => suyas.has(p));
  });
  if (nombradas.length <= 1) return nombradas[0] ?? null;

  const exacta = nombradas.filter(c => palabras(c.name).join(' ') === utiles.join(' '));
  if (exacta.length === 1) return exacta[0];
  // "popular" encaja con la corriente y con su débito: es la misma plata.
  const cuentas = new Set(nombradas.map(c => cuentaQueMueve(c)));
  return cuentas.size === 1 && !cuentas.has(null) ? nombradas.find(c => c.id === cuentaQueMueve(c)) ?? nombradas[0] : null;
}

/**
 * El medio de un movimiento propuesto: lo que dijo el usuario, o que falta
 * preguntarle. Solo falta cuando ya se lleva el cuadre en esa fecha; antes, un
 * movimiento sin cuenta no descuadra nada y preguntar sería molestar.
 */
export function medioPropuesto(
  cuenta: unknown, metodoPago: string | null, fecha: string, cards: Card[],
): Pick<MovimientoPropuesto, 'medio' | 'falta_medio'> {
  const medios = mediosParaElegir(cards);
  const dicha = typeof cuenta === 'string' ? medios.find(c => nombreConDigitos(c) === cuenta) ?? elegirMedio(cuenta, medios) : null;
  const medio = dicha ?? elegirMedio(metodoPago, medios);
  if (medio) return { medio: comoMedio(medio), falta_medio: false };
  return { medio: null, falta_medio: medios.length > 0 && pideCuenta(medios, fecha) };
}

/** ¿Alguno de los propuestos no dice de qué cuenta es? */
export function necesitaMedio(movs: MovimientoPropuesto[]): boolean {
  return movs.some(m => m.falta_medio === true);
}

export function preguntarMedio(movs: MovimientoPropuesto[], cards: Card[]): string {
  const faltan = movs.filter(m => m.falta_medio);
  const pregunta = faltan.every(m => m.tipo === 'gasto') ? '¿De qué cuenta salió?'
    : faltan.every(m => m.tipo === 'ingreso') ? '¿A qué cuenta entró?'
    : '¿De qué cuenta son?';
  const lista = mediosParaElegir(cards).map((c, i) => `${i + 1}. ${nombreConDigitos(c)}`).join('\n');
  return `${pregunta}\n${lista}\nRespondeme con el número o el nombre, o "no sé" y lo anoto sin cuenta.`;
}

const NO_SABE = new Set([
  'no se', 'nose', 'no lo se', 'no recuerdo', 'no me acuerdo', 'no tengo idea', 'ni idea', 'ninguna', 'ninguno', 'sin cuenta',
]);

/**
 * La respuesta a esa pregunta: con la cuenta puesta en todos los que faltaban, o
 * sin ella si dijo que no sabe. Null si no contestó eso.
 */
export function responderMedio(texto: string, payload: PendingPayload, cards: Card[]): PendingPayload | null {
  const noSabe = NO_SABE.has(palabras(texto).join(' '));
  const elegida = noSabe ? null : elegirMedio(texto, mediosParaElegir(cards));
  if (!noSabe && !elegida) return null;
  return {
    ...payload,
    movimientos: payload.movimientos.map(m => (
      m.falta_medio ? { ...m, medio: elegida ? comoMedio(elegida) : null, falta_medio: false } : m
    )),
  };
}

/** Entre qué cuentas se puede anotar un traspaso por chat. Con menos de dos, no se ofrece. */
export function cuentasParaTraspasar(cards: Card[]): Card[] {
  const cuentas = cuentasDeTraspaso(cards.filter(c => !c.archived));
  return cuentas.length >= 2 ? cuentas : [];
}

/**
 * ¿Un retiro del cajero es un traspaso a efectivo? Solo para quien lleva la
 * cuenta de su efectivo, la misma regla que usan los avisos del banco: al resto
 * el retiro le sigue siendo el gasto.
 */
export function llevaElEfectivo(cards: Card[]): boolean {
  return cards.filter(c => !c.archived && c.kind === 'cash' && c.opening_date).length === 1;
}
