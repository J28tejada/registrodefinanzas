/**
 * El cuadre: comparar, cuenta por cuenta, lo que dice el banco con lo que dice
 * la app, y cuando no dan igual, decir qué puede ser.
 *
 * Los saldos los suma la base (`saldos_de_cuentas`, migración 0030): acá no se
 * repite esa cuenta. Lo de acá es lo que viene después —qué movimientos del
 * período explican la diferencia— y son funciones puras, compartidas por la web
 * y el teléfono.
 *
 * Todo en centavos enteros: comparar plata con decimales de punto flotante es
 * la forma más fácil de que dos cuentas iguales den distinto.
 */
import type { BorradorDeMovimiento, Card, CardKind, LedgerColor, TransactionType, Traspaso } from './types';
import type { CorreoGuardado } from './correos/sugerir';
import { esSalida } from './correos/leer';
import { diasEntre } from './tarjetas';

// ─── Qué es una cuenta ───────────────────────────────────────────────────────

/** Las que tienen plata (o deuda) propia. La de débito no: gasta la de su cuenta. */
const CON_SALDO: CardKind[] = ['checking', 'savings', 'cash', 'credit'];

export function tieneSaldoPropio(card: Pick<Card, 'kind'>): boolean {
  return CON_SALDO.includes(card.kind);
}

/**
 * La cuenta que se mueve al pagar con este medio, o null si no se sabe: una
 * débito sin unir, o "Transferencia", que dice cómo se pagó y no de dónde salió.
 */
export function cuentaQueMueve(card: Pick<Card, 'id' | 'kind' | 'account_id'>): string | null {
  if (card.kind === 'debit') return card.account_id ?? null;
  return tieneSaldoPropio(card) ? card.id : null;
}

/** Una cuenta con todo lo que se paga desde ella: la suya y sus débitos. */
export function mediosDeLaCuenta(id: string, cards: Pick<Card, 'id' | 'kind' | 'account_id'>[]): string[] {
  return [id, ...cards.filter(c => c.kind === 'debit' && c.account_id === id).map(c => c.id)];
}

/**
 * Entre qué se puede traspasar. La débito unida no está: es la misma plata que
 * su cuenta, y elegir entre las dos sería elegir entre lo mismo. Salvo la que ya
 * venía puesta (un retiro del correo trae la débito), que no puede desaparecer.
 */
export function cuentasDeTraspaso<T extends Pick<Card, 'id' | 'kind' | 'account_id'>>(cards: T[], elegida = ''): T[] {
  return cards.filter(c => c.id === elegida || tieneSaldoPropio(c) || (c.kind === 'debit' && !c.account_id));
}

/** Lo que hace falta para saber si a un movimiento le falta la cuenta, sin traer la Billetera entera. */
export interface InicioDelCuadre {
  /** El día del primer saldo inicial. Null = todavía no se lleva el cuadre. */
  desde: string | null;
  /** Los medios que no dicen de qué cuenta sale: una débito sin unir, "Transferencia". */
  noDicen: string[];
}

export const SIN_CUADRE: InicioDelCuadre = { desde: null, noDicen: [] };

export function inicioDelCuadre(
  cards: Pick<Card, 'id' | 'kind' | 'account_id' | 'archived' | 'opening_date'>[],
): InicioDelCuadre {
  const fechas = cards.filter(c => tieneSaldoPropio(c) && !c.archived && c.opening_date).map(c => c.opening_date as string).sort();
  return { desde: fechas[0] ?? null, noDicen: cards.filter(c => cuentaQueMueve(c) === null).map(c => c.id) };
}

/** ¿Este movimiento, mío y de cuando ya se lleva el cuadre, no dice de qué cuenta es? */
export function faltaLaCuenta(
  tx: { date: string; card_id?: string | null; author_id?: string | null }, inicio: InicioDelCuadre, miId: string,
): boolean {
  return inicio.desde !== null && tx.date >= inicio.desde && tx.author_id === miId
    && (!tx.card_id || inicio.noDicen.includes(tx.card_id));
}

/** ¿Ya se lleva el cuadre en esa fecha? Entonces un movimiento sin cuenta deja a alguna sin dar. */
export function pideCuenta(cards: Pick<Card, 'kind' | 'opening_date'>[], fecha: string): boolean {
  return cards.some(c => tieneSaldoPropio(c) && !!c.opening_date && fecha >= c.opening_date);
}

/** 'Corriente Popular ··1111', para que dos cuentas del mismo banco no se confundan. */
export function nombreConDigitos(card: Pick<Card, 'name' | 'last4'>): string {
  return card.last4 && !card.name.includes(card.last4) ? `${card.name} ··${card.last4}` : card.name;
}

export const aCentavos = (monto: number): number => Math.round(monto * 100);

// ─── Los datos ───────────────────────────────────────────────────────────────

/** Una fila de `movimientos_de_cuentas`: una vez que una cuenta subió o bajó. */
export interface MovimientoDeCuenta {
  /** Null = no dice de qué cuenta es. */
  account_id: string | null;
  card_id: string | null;
  clase: 'movimiento' | 'traspaso' | 'pago';
  ref_id: string;
  fecha: string;
  /** La que se usa para saber si cuenta. Puede ser la hora en que se anotó. */
  hora: string | null;
  /** La hora la dio el banco o la persona; false = es la de cuando se anotó, o no hay. */
  hora_cierta: boolean;
  entra: boolean;
  centavos: number;
  descripcion: string;
  categoria: string | null;
  ledger_id: string | null;
}

/** Un aviso del correo, con lo que hace falta para saber si quedó en la cuenta. */
export type AvisoDelCuadre = Pick<CorreoGuardado,
  'id' | 'tipo' | 'centavos' | 'moneda' | 'fecha' | 'hora' | 'descripcion' | 'ultimos4' | 'estado' | 'banco'
  | 'cargos' | 'transaction_id' | 'traspaso_id' | 'card_payment_id'>;

/** Un momento: el día, y a qué hora si se sabe. */
export interface Momento { fecha: string; hora: string | null }

/** Lo que dijo el banco un día, contra lo que da la app para ese mismo momento. */
export interface SaldoRevisado extends Momento {
  /** Lo que dijo el banco. En una de crédito, lo que se debe. */
  real: number;
  /** Lo que da la app HOY para ese momento: cambia si después se anota lo que faltaba. */
  app: number | null;
  /** Lo que daba cuando se guardó. */
  appAlGuardar: number | null;
  /** real − app. Null si a la cuenta le falta el saldo inicial. */
  diferencia: number | null;
}

export type EstadoDeCuenta = 'sin-inicio' | 'sin-revisar' | 'cuadra' | 'no-cuadra';

export interface CuentaEnCuadre {
  id: string;
  name: string;
  kind: CardKind;
  last4: string;
  color: LedgerColor;
  inicio: (Momento & { saldo: number }) | null;
  /** Lo que da la app ahora mismo. */
  saldo: number | null;
  ultimo: SaldoRevisado | null;
  estado: EstadoDeCuenta;
  /** Desde cuándo se busca la diferencia: el último cuadre que dio bien, o el inicio. */
  desde: Momento | null;
  pistas: Pista[];
  /** Los nombres de las de débito que salen de ella. */
  debitos: string[];
}

export interface DebitoSinCuenta { id: string; name: string; last4: string }

export interface CuadreDelDia extends Momento {
  nota: string;
  renglones: (SaldoRevisado & { card_id: string; name: string; color: LedgerColor })[];
}

export interface Cuadre {
  /** La base todavía no tiene la migración 0030: no hay nada que mostrar. */
  faltaMigracion: boolean;
  cuentas: CuentaEnCuadre[];
  debitosSinCuenta: DebitoSinCuenta[];
  /** Movimientos propios, desde el primer saldo inicial, que no dicen de qué cuenta son. */
  sinCuenta: MovimientoDeCuenta[];
  traspasos: Traspaso[];
  historial: CuadreDelDia[];
}

// ─── El orden en el tiempo ───────────────────────────────────────────────────
//
// Las mismas dos reglas que la función SQL, para decidir qué movimientos son
// del período. Lo que no tiene hora cuenta en los dos bordes: de las dos
// equivocaciones posibles es la que se ve, y sale señalada entre las pistas.

const despuesDe = (m: Pick<MovimientoDeCuenta, 'fecha' | 'hora'>, desde: Momento): boolean =>
  m.fecha > desde.fecha
  || (m.fecha === desde.fecha && (desde.hora === null || m.hora === null || m.hora > desde.hora));

const hastaAhi = (m: Pick<MovimientoDeCuenta, 'fecha' | 'hora'>, hasta: Momento): boolean =>
  m.fecha < hasta.fecha
  || (m.fecha === hasta.fecha && (hasta.hora === null || m.hora === null || m.hora <= hasta.hora));

/** ¿Pasó después de empezar? Con la misma regla que los saldos. */
export const esDelCuadre = despuesDe;

// ─── Las pistas ──────────────────────────────────────────────────────────────

export type ClaseDePista =
  | 'sin-cuenta'   // anotado, pero no dice de qué cuenta salió
  | 'aviso'        // el banco avisó y no está anotado
  | 'cargo'        // el impuesto o la comisión de una transferencia
  | 'dolares'      // un consumo en dólares: la tasa pudo ser otra
  | 'repetido'     // hay dos iguales
  | 'borde';       // del mismo día en que se miró el saldo, sin hora segura

export interface Pista {
  clase: ClaseDePista;
  /** Única en la lista de una cuenta. */
  id: string;
  /** Qué se abre al tocarla: el movimiento, el aviso o el traspaso. */
  ref: { tipo: 'movimiento' | 'traspaso' | 'pago' | 'aviso'; id: string };
  titulo: string;
  fecha: string;
  hora: string | null;
  entra: boolean;
  /** El monto del movimiento, en centavos. Null si no se sabe (un impuesto que el aviso no dijo). */
  centavos: number | null;
  /** En una compra en dólares, lo que dijo el banco. */
  dolares: number | null;
  /**
   * Cuánto cambiaría el saldo de la app si se resuelve. Cuando la suma de los
   * efectos es igual a la diferencia, la cuenta cuadra. Null = no se sabe.
   */
  efecto: number | null;
  /** Sola, o junto con las otras marcadas, da justo la diferencia. */
  cuadra: boolean;
  /** Cuadra solo sumada a las otras marcadas: una sola no alcanza. */
  juntas?: boolean;
  /** Si sale de un aviso del correo que sigue sin confirmar, al anotarla se confirma. */
  avisoPendiente?: boolean;
}

/** Hasta cuántas pistas se prueban juntas. Con más, cualquier número sale por casualidad. */
const MAX_JUNTAS = 3;
/** Y entre cuántas: combinar de a tres crece rápido, y esto corre en el teléfono. */
const MAX_CANDIDATAS = 60;

/**
 * Qué puede explicar que una cuenta no dé, entre `desde` (la última vez que dio
 * bien) y `hasta` (cuando se miró el saldo).
 *
 * `movimientos` trae los de todas las cuentas y los que no tienen ninguna;
 * `avisos`, solo los del correo que son de esta (por sus últimos 4).
 */
export function explicar(p: {
  cuenta: { id: string; kind: CardKind; inicio: Momento | null };
  desde: Momento;
  hasta: Momento;
  diferencia: number;
  movimientos: MovimientoDeCuenta[];
  avisos: AvisoDelCuadre[];
}): Pista[] {
  const { cuenta, desde, hasta, diferencia } = p;
  if (diferencia === 0) return [];
  // En una de crédito el número que se compara es la deuda: una compra lo SUBE.
  const signo = cuenta.kind === 'credit' ? -1 : 1;
  const efectoDe = (entra: boolean, centavos: number) => signo * (entra ? centavos : -centavos);

  const pistas: Pista[] = [];
  const dentro = p.movimientos.filter(m => despuesDe(m, desde) && hastaAhi(m, hasta));
  const propios = dentro.filter(m => m.account_id === cuenta.id);
  const porId = new Map(p.movimientos.map(m => [m.ref_id, m]));

  // ── Los que no dicen de qué cuenta son ──
  for (const m of dentro) {
    if (m.account_id !== null) continue;
    pistas.push(deMovimiento(m, 'sin-cuenta', efectoDe(m.entra, m.centavos)));
  }

  // ── Lo que el banco avisó ──
  const conAviso = new Set(p.avisos.flatMap(a => refDelAviso(a) ?? []));
  // Un aviso sin enlazar puede estar anotado a mano: cada movimiento tapa uno solo.
  const libres = propios.filter(m => !conAviso.has(m.ref_id));
  for (const a of p.avisos) {
    const momento = { fecha: a.fecha, hora: a.hora };
    if (!despuesDe(momento, desde) || !hastaAhi(momento, hasta)) continue;
    const entra = !esSalida(a.tipo);
    const ref = refDelAviso(a);
    const anotado = ref ? porId.get(ref) ?? null : null;
    const base = {
      ref: { tipo: 'aviso' as const, id: a.id }, titulo: a.descripcion, fecha: a.fecha, hora: a.hora, entra, cuadra: false,
      avisoPendiente: a.estado === 'pendiente',
    };

    if (!ref) {
      if (a.moneda === 'USD') {
        pistas.push({ ...base, clase: 'aviso', id: `aviso:${a.id}`, centavos: null, dolares: a.centavos, efecto: null });
        continue;
      }
      const i = libres.findIndex(m => m.entra === entra && m.centavos === a.centavos && Math.abs(diasEntre(m.fecha, a.fecha)) <= 2);
      if (i >= 0) { libres.splice(i, 1); continue; }
      pistas.push({ ...base, clase: 'aviso', id: `aviso:${a.id}`, centavos: a.centavos, dolares: null, efecto: efectoDe(entra, a.centavos) });
    } else if (a.moneda === 'USD' && anotado) {
      pistas.push({
        ...base, clase: 'dolares', id: `usd:${a.id}`, ref: { tipo: anotado.clase, id: anotado.ref_id },
        centavos: anotado.centavos, dolares: a.centavos, efecto: null,
      });
    }

    if (a.moneda !== 'DOP') continue;
    if (a.cargos === null) {
      // Solo Banreservas pone el impuesto en el aviso. Si vino vacío, lo cobró igual.
      if (a.tipo === 'transferencia_enviada' && a.banco === 'banreservas') {
        pistas.push({ ...base, clase: 'cargo', id: `cargo:${a.id}`, entra: false, centavos: null, dolares: null, efecto: null });
      }
    } else if (a.cargos > 0) {
      const i = libres.findIndex(m => !m.entra && m.centavos === a.cargos && Math.abs(diasEntre(m.fecha, a.fecha)) <= 2);
      if (i >= 0) libres.splice(i, 1);
      else {
        pistas.push({ ...base, clase: 'cargo', id: `cargo:${a.id}`, entra: false, centavos: a.cargos, dolares: null, efecto: efectoDe(false, a.cargos) });
      }
    }
  }

  // ── Dos iguales ──
  const vistos = new Map<string, MovimientoDeCuenta[]>();
  for (const m of [...propios].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    const clave = `${m.entra}|${m.centavos}`;
    const antes = vistos.get(clave) ?? [];
    const gemelo = antes.find(o => Math.abs(diasEntre(o.fecha, m.fecha)) <= 1);
    // Si el banco avisó los dos, pasaron los dos.
    if (gemelo && !(conAviso.has(m.ref_id) && conAviso.has(gemelo.ref_id))) {
      const sobra = conAviso.has(m.ref_id) ? gemelo : m;
      if (!pistas.some(x => x.clase === 'repetido' && x.ref.id === sobra.ref_id)) {
        pistas.push(deMovimiento(sobra, 'repetido', -efectoDe(sobra.entra, sobra.centavos)));
      }
    }
    vistos.set(clave, [...antes, m]);
  }

  // ── Los de los dos días del borde ──
  for (const m of p.movimientos) {
    if (m.account_id !== cuenta.id || m.hora_cierta) continue;
    const efecto = efectoDe(m.entra, m.centavos);
    if (cuenta.inicio && m.fecha === cuenta.inicio.fecha && cuenta.inicio.hora !== null
        && desde.fecha === cuenta.inicio.fecha && despuesDe(m, cuenta.inicio)) {
      // Cuenta, pero pudo estar ya adentro del saldo inicial.
      pistas.push(deMovimiento(m, 'borde', -efecto));
    } else if (m.fecha === hasta.fecha && hasta.hora !== null) {
      if (m.hora === null) pistas.push(deMovimiento(m, 'borde', -efecto));
      // Se anotó más tarde, pero pudo pasar antes de mirar el saldo.
      else if (m.hora > hasta.hora) pistas.push(deMovimiento(m, 'borde', efecto));
    }
  }

  return ordenar(marcarLasQueCuadran(pistas, diferencia), diferencia);
}

function deMovimiento(m: MovimientoDeCuenta, clase: ClaseDePista, efecto: number): Pista {
  return {
    clase, id: `${clase}:${m.ref_id}`, ref: { tipo: m.clase, id: m.ref_id },
    titulo: m.descripcion || m.categoria || (m.clase === 'traspaso' ? 'Traspaso' : m.clase === 'pago' ? 'Pago de tarjeta' : 'Sin descripción'),
    fecha: m.fecha, hora: m.hora_cierta ? m.hora : null, entra: m.entra,
    centavos: m.centavos, dolares: null, efecto, cuadra: false,
  };
}

const refDelAviso = (a: AvisoDelCuadre): string | null => a.transaction_id ?? a.traspaso_id ?? a.card_payment_id;

/**
 * Marca las que, solas o de a pocas, dan justo la diferencia. Primero de a una:
 * si un solo movimiento la explica, una suma de tres que también da es casualidad.
 */
export function marcarLasQueCuadran(pistas: Pista[], diferencia: number): Pista[] {
  const con = pistas.filter(p => p.efecto !== null && p.efecto !== 0).slice(0, MAX_CANDIDATAS);
  const solas = new Set(con.filter(p => p.efecto === diferencia).map(p => p.id));
  if (solas.size > 0) return pistas.map(p => (solas.has(p.id) ? { ...p, cuadra: true } : p));
  for (let n = 2; n <= MAX_JUNTAS; n++) {
    const grupo = juntas(con, diferencia, n);
    if (grupo) return pistas.map(p => (grupo.includes(p.id) ? { ...p, cuadra: true, juntas: true } : p));
  }
  return pistas;
}

/** Los ids de las primeras `n` pistas de movimientos distintos que suman justo eso. */
function juntas(pistas: Pista[], falta: number, n: number, desde = 0, usados: string[] = []): string[] | null {
  for (let i = desde; i < pistas.length; i++) {
    const p = pistas[i];
    // El mismo movimiento puede salir por dos motivos: se cuenta una vez.
    if (usados.includes(p.ref.id)) continue;
    const queda = falta - (p.efecto as number);
    if (n === 1) { if (queda === 0) return [p.id]; continue; }
    const resto = juntas(pistas, queda, n - 1, i + 1, [...usados, p.ref.id]);
    if (resto) return [p.id, ...resto];
  }
  return null;
}

/** Arriba las que cuadran; después las que van en la dirección que falta; al final el resto. */
function ordenar(pistas: Pista[], diferencia: number): Pista[] {
  const peso = (p: Pista) => {
    if (p.cuadra) return 0;
    if (p.efecto === null) return 2;
    return Math.sign(p.efecto) === Math.sign(diferencia) ? 1 : 3;
  };
  return [...pistas].sort((a, b) => peso(a) - peso(b) || b.fecha.localeCompare(a.fecha));
}

/** '1250.00': lo que va en el campo del monto, sin pasar por un decimal. */
const aCampo = (centavos: number): string =>
  `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

/**
 * El formulario para anotar lo que falta en una cuenta, sin saber qué fue: una
 * comisión que se vio en el banco, un interés. Con la hora del cuadre, para que
 * cuente justo en ese y no en el que viene.
 */
export function borradorDeDiferencia(
  c: Pick<CuentaEnCuadre, 'id' | 'kind' | 'ultimo'>, descripcion: string,
): { tipo: TransactionType; borrador: BorradorDeMovimiento } | null {
  const d = c.ultimo?.diferencia;
  if (!c.ultimo || !d) return null;
  // En una de crédito, más deuda es un gasto; en las demás, menos plata.
  const sale = c.kind === 'credit' ? d > 0 : d < 0;
  return {
    tipo: sale ? 'expense' : 'income',
    borrador: {
      amount: aCampo(Math.abs(d)), description: descripcion, card_id: c.id,
      date: c.ultimo.fecha, hora: c.ultimo.hora ?? '',
    },
  };
}

/** El formulario para anotar una pista que todavía no es un movimiento: el aviso que falta, su impuesto. */
export function borradorDePista(
  p: Pista, cuentaId: string, descripcionDelCargo: string,
): { tipo: TransactionType; borrador: BorradorDeMovimiento } {
  return {
    tipo: p.entra ? 'income' : 'expense',
    borrador: {
      amount: p.centavos === null ? '' : aCampo(p.centavos),
      description: p.clase === 'cargo' ? descripcionDelCargo : p.titulo,
      date: p.fecha, hora: p.hora ?? '', card_id: cuentaId, source: 'ai',
      // Si se cambia a traspaso en el formulario: la punta que se sabe.
      from_card_id: p.entra ? '' : cuentaId, to_card_id: p.entra ? cuentaId : '',
      email_id: p.clase === 'aviso' && p.avisoPendiente ? p.ref.id : undefined,
    },
  };
}

// ─── Armar la pantalla ───────────────────────────────────────────────────────

/** Un saldo real guardado, con lo que la base calculó para ese momento. */
export interface SaldoGuardado extends Momento {
  card_id: string;
  saldo: number;
  saldo_app: number | null;
  nota: string;
  /** El de ahora, recalculado. */
  app: number | null;
}

export function aRevisado(s: SaldoGuardado): SaldoRevisado {
  const real = aCentavos(s.saldo);
  const app = s.app === null ? null : aCentavos(s.app);
  return {
    fecha: s.fecha, hora: s.hora, real, app,
    appAlGuardar: s.saldo_app === null ? null : aCentavos(s.saldo_app),
    diferencia: app === null ? null : real - app,
  };
}

/**
 * La última vez que dio bien ANTES del último cuadre, o el saldo inicial. Entre
 * ese momento y el último cuadre tiene que estar lo que falta.
 */
export function desdeCuando(inicio: Momento | null, revisados: SaldoRevisado[]): Momento | null {
  const [, ...anteriores] = [...revisados].sort((a, b) => b.fecha.localeCompare(a.fecha));
  const bien = anteriores.find(r => r.diferencia === 0);
  return bien ? { fecha: bien.fecha, hora: bien.hora } : inicio;
}

export function estadoDe(inicio: Momento | null, ultimo: SaldoRevisado | null): EstadoDeCuenta {
  if (!inicio) return 'sin-inicio';
  if (!ultimo || ultimo.diferencia === null) return 'sin-revisar';
  return ultimo.diferencia === 0 ? 'cuadra' : 'no-cuadra';
}

/** Los cuadres por día, del más nuevo al más viejo. */
export function historialDe(guardados: SaldoGuardado[], cards: Pick<Card, 'id' | 'name' | 'last4' | 'color'>[]): CuadreDelDia[] {
  const dias = new Map<string, CuadreDelDia>();
  const orden = new Map(cards.map((c, i) => [c.id, i]));
  for (const g of [...guardados].sort((a, b) => b.fecha.localeCompare(a.fecha))) {
    const card = cards.find(c => c.id === g.card_id);
    if (!card) continue;
    const dia = dias.get(g.fecha) ?? { fecha: g.fecha, hora: g.hora, nota: g.nota, renglones: [] };
    dia.renglones.push({ ...aRevisado(g), card_id: card.id, name: nombreConDigitos(card), color: card.color });
    if (!dia.nota) dia.nota = g.nota;
    dias.set(g.fecha, dia);
  }
  for (const d of dias.values()) d.renglones.sort((a, b) => (orden.get(a.card_id) ?? 0) - (orden.get(b.card_id) ?? 0));
  return [...dias.values()];
}
