/**
 * Lo que dicen las pantallas del cuadre, los traspasos y los saldos iniciales.
 * Compartido para que la web y el teléfono digan exactamente lo mismo.
 */
import type { Formatters } from './format';
import type { CardKind, TransactionType, Traspaso } from './types';
import {
  nombreConDigitos, type CuentaEnCuadre, type CuadreDelDia, type Momento, type Pista, type SaldoRevisado,
} from './cuadre';

type Fmt = Pick<Formatters, 'money' | 'date' | 'time'>;

export const TRASPASO = {
  nombre: 'Traspaso',
  boton: '⇄ Traspaso',
  nuevo: 'Nuevo traspaso',
  editar: 'Editar traspaso',
  explica: 'Plata que pasa de una cuenta tuya a otra: un retiro del cajero, un depósito, el pago de la tarjeta. Mueve las dos y no cuenta como gasto ni como ingreso.',
  /** Al cambiar a traspaso algo que estaba anotado como gasto o ingreso. */
  reemplaza: 'Al guardar deja de estar como gasto o ingreso y queda como traspaso.',
  saleDe: 'Sale de',
  entraA: 'Entra a',
  elegir: 'Elegir cuenta',
  nota: 'Nota',
  guardado: 'Quedó como traspaso entre tus cuentas. Lo ves en Cuadre.',
  confirmarBorrar: '¿Eliminar este traspaso? Las dos cuentas vuelven a como estaban.',
  borrar: 'Eliminar traspaso',
  eliminar: 'Eliminar',
  noSeElimino: 'No se pudo eliminar',
  faltanCuentas: 'Para anotar un traspaso hacen falta dos cuentas en la Billetera.',
} as const;

export const MEDIO = {
  /** El campo del formulario, según para dónde va la plata. */
  deGasto: 'Pagado con',
  deIngreso: 'Entró a',
  sinDecir: 'Sin especificar',
  hora: 'Hora',
  horaOpcional: 'Opcional',
  quitarHora: 'Quitar la hora',
} as const;

/** La etiqueta del movimiento que no dice de qué cuenta es. */
export function preguntaDeCuenta(tipo: TransactionType): string {
  return tipo === 'expense' ? '¿De dónde salió?' : '¿A dónde entró?';
}

/** Debajo del campo, cuando ya se lleva el cuadre y se deja vacío. */
export function avisoSinCuenta(tipo: TransactionType): string {
  return tipo === 'expense'
    ? 'Sin decir de dónde salió, esa cuenta no va a cuadrar con el banco.'
    : 'Sin decir a dónde entró, esa cuenta no va a cuadrar con el banco.';
}

export const SALDO_INICIAL = {
  titulo: 'Saldo inicial',
  monto: 'Tenías',
  desde: 'Desde',
  hora: 'Hora',
  explica: 'Lo que había en la cuenta en ese momento. Lo anterior ya está adentro de ese monto y no se suma; desde ahí, cada peso que entra o sale lo mueve.',
  cuenta: 'Sale de la cuenta',
  cuentaVacia: 'Elegir la cuenta de banco',
  cuentaExplica: 'Una tarjeta de débito gasta la plata de su cuenta: lo que pagues con ella baja ese saldo.',
  cuentaNinguna: 'Agregá primero la cuenta de banco de la que sale esta tarjeta.',
} as const;

export const CUADRE = {
  titulo: 'Cuadre',
  subtitulo: 'Tu banco contra la app, cuenta por cuenta',
  hacer: 'Hacer cuadre',
  ayuda: 'Poné el saldo que muestra cada banco. En las de débito no hace falta: gastan la plata de su cuenta.',
  ayudaDisponible: 'Usá el balance disponible, que ya descuenta lo que el banco tiene retenido.',
  fecha: 'Fecha',
  hora: 'Hora',
  saldoReal: 'Saldo en el banco',
  enMano: 'Lo que tenés en la mano',
  loQueDebes: 'Lo que debés',
  guardar: 'Guardar',
  cancelar: 'Cancelar',
  guardando: 'Guardando…',
  noSeGuardo: 'No se pudo guardar. Probá de nuevo.',
  noCargo: 'No se pudo cargar el cuadre',
  faltaMigracion: 'Falta actualizar la base de datos (migración 0030) para usar el cuadre.',

  empezarTitulo: 'Para empezar',
  empezarTexto: 'Decile a la app cuánto hay hoy en cada cuenta. Desde ese momento cuenta todo lo que entra y sale, y cada vez que mires el banco tiene que dar igual.',
  ponerInicio: 'Poner saldos iniciales',
  sinCuentas: 'Agregá en la Billetera tus cuentas de banco, tu efectivo y tus tarjetas de crédito.',
  irABilletera: 'Ir a la Billetera',
  debitosTitulo: 'De qué cuenta sale cada débito',

  cuentasTitulo: 'Tus cuentas',
  segunLaApp: 'Según la app',
  sinInicio: 'Falta el saldo inicial',
  sinRevisar: 'Sin cuadrar todavía',
  cuadra: 'Cuadra',
  banco: 'Banco',
  app: 'App',
  diferencia: 'Diferencia',
  queRevisar: 'Qué puede ser',
  nadaQueMostrar: 'No encontré ningún movimiento que lo explique.',
  estaEs: 'Da justo',
  entreTodas: 'Juntos dan justo',
  anotarDiferencia: 'Anotar la diferencia',
  verTodas: 'Ver todas',
  verMenos: 'Ver menos',
  verCuenta: 'Ver la cuenta',
  descripcionDelAjuste: 'Diferencia del cuadre',
  descripcionDelCargo: 'Impuesto de la transferencia',

  sinCuentaTitulo: 'No dicen de qué cuenta son',
  sinCuentaTexto: 'Ya están anotados, pero no mueven ningún saldo hasta que les pongas la cuenta.',

  traspasosTitulo: 'Traspasos entre tus cuentas',
  traspasosVacio: 'Un retiro del cajero, un depósito o el pago de la tarjeta se anotan acá, sin contar como gasto.',

  historialTitulo: 'Historial',
  historialVacio: 'Todavía no hiciste ningún cuadre.',
  borrarDia: 'Borrar este cuadre',
  confirmarBorrarDia: '¿Borrar este cuadre? Tus movimientos no se tocan.',
  antesDaba: 'al guardarlo',
  editarInicio: 'Cambiar saldos iniciales',
} as const;

/** Qué se escribe en cada renglón del formulario. */
export function etiquetaDelSaldo(kind: CardKind): string {
  if (kind === 'credit') return CUADRE.loQueDebes;
  return kind === 'cash' ? CUADRE.enMano : CUADRE.saldoReal;
}

const plata = (centavos: number, fmt: Fmt) => fmt.money(centavos / 100);

/** '16 ene 2026, 8:50 a. m.' */
export function textoDelMomento(m: Momento, fmt: Fmt): string {
  return m.hora ? `${fmt.date(m.fecha)}, ${fmt.time(m.hora)}` : fmt.date(m.fecha);
}

/**
 * Hacia dónde está la diferencia, en palabras: el signo solo no dice nada.
 * En una de crédito es deuda, y "de más" significa que el banco cobra más.
 */
export function textoDeDiferencia(r: Pick<SaldoRevisado, 'diferencia'>, kind: CardKind, fmt: Fmt): string {
  const d = r.diferencia ?? 0;
  if (d === 0) return CUADRE.cuadra;
  const monto = plata(Math.abs(d), fmt);
  if (kind === 'credit') return d > 0 ? `El banco dice ${monto} más de deuda` : `El banco dice ${monto} menos de deuda`;
  const donde = kind === 'cash' ? 'En la mano hay' : 'En el banco hay';
  return d > 0 ? `${donde} ${monto} de más` : `${donde} ${monto} de menos`;
}

/** El renglón de abajo del nombre de la cuenta. */
export function estadoEnPalabras(c: CuentaEnCuadre, fmt: Fmt): string {
  if (c.estado === 'sin-inicio') return CUADRE.sinInicio;
  if (!c.ultimo || c.estado === 'sin-revisar') return CUADRE.sinRevisar;
  return `${textoDeDiferencia(c.ultimo, c.kind, fmt)} · ${fmt.date(c.ultimo.fecha)}`;
}

/** Un saldo o una diferencia, con el mismo signo menos que el resto de la app. */
export function montoConSigno(centavos: number, fmt: Pick<Formatters, 'money'>): string {
  return `${centavos < 0 ? '−' : ''}${fmt.money(Math.abs(centavos) / 100)}`;
}

/** Por qué está en la lista cada pista. */
export function motivoDePista(p: Pista, fmt: Fmt): string {
  switch (p.clase) {
    case 'sin-cuenta':
      return p.entra ? 'Anotado, pero no dice a qué cuenta entró.' : 'Anotado, pero no dice de qué cuenta salió.';
    case 'aviso':
      return 'El banco lo avisó por correo y no está anotado.';
    case 'cargo':
      return p.centavos === null
        ? 'El banco cobró un impuesto por esta transferencia y el aviso no dijo cuánto. Suele ser el 0.20 % del monto.'
        : 'El impuesto o la comisión de esta transferencia no está anotado.';
    case 'dolares':
      return `El banco avisó US$${((p.dolares ?? 0) / 100).toFixed(2)}: puede haberlo cobrado a otra tasa.`;
    case 'repetido':
      return 'Hay otro igual al lado: puede estar anotado dos veces.';
    case 'borde':
      return 'Es del mismo día en que se miró el saldo y no tiene hora: puede haber pasado antes o después.';
  }
}

/** La fecha de la pista, con su hora si es segura. */
export function fechaDePista(p: Pista, fmt: Fmt): string {
  return textoDelMomento({ fecha: p.fecha, hora: p.hora }, fmt);
}

/** '−RD$450.00', o nada si no se sabe cuánto es. */
export function montoDePista(p: Pista, fmt: Fmt): string {
  if (p.centavos === null) return p.dolares === null ? '' : `US$${(p.dolares / 100).toFixed(2)}`;
  return `${p.entra ? '+' : '−'}${plata(p.centavos, fmt)}`;
}

/**
 * Lo que ningún movimiento de la app puede mostrar, porque el banco no lo avisa.
 * Según la cuenta y hacia dónde falta.
 */
export function consejosDe(kind: CardKind, diferencia: number): string[] {
  if (kind === 'cash') {
    return diferencia < 0
      ? ['Algo que pagaste en efectivo y no anotaste.']
      : ['Efectivo que te dieron y no anotaste, o un retiro del cajero que quedó como gasto.'];
  }
  if (kind === 'credit') {
    return diferencia > 0
      ? ['Intereses, mora, seguro o la cuota anual: miralos en el estado de la tarjeta.', 'Una compra en dólares que el banco pasó a otra tasa.']
      : ['Un pago o una devolución que no anotaste.'];
  }
  return diferencia < 0
    ? ['Comisiones del banco y el impuesto de las transferencias: no siempre llegan por correo.', 'Un consumo que el banco tiene retenido y todavía no avisó.']
    : ['Una transferencia o un depósito que recibiste y no anotaste.', 'Los intereses que paga el banco.'];
}

/** 'Salió de Ahorro ··1111 y entró a Efectivo', corto: 'Ahorro ··1111 → Efectivo'. */
export function rutaDelTraspaso(t: Pick<Traspaso, 'from_card_id' | 'to_card_id'>, cards: { id: string; name: string; last4: string }[]): string {
  const nombre = (id: string | null) => {
    const c = cards.find(x => x.id === id);
    return c ? nombreConDigitos(c) : 'Sin decir';
  };
  return `${nombre(t.from_card_id)} → ${nombre(t.to_card_id)}`;
}

/** El resumen de un día del historial: 'Todo cuadró', '2 de 4 cuadraron'. */
export function resumenDelDia(d: CuadreDelDia): string {
  const bien = d.renglones.filter(r => r.diferencia === 0).length;
  if (bien === d.renglones.length) return 'Todo cuadró';
  return `${bien} de ${d.renglones.length} ${bien === 1 ? 'cuadró' : 'cuadraron'}`;
}

/** Lo que falta para poder empezar, o '' si no falta nada. */
export function loQueFalta(cuentas: CuentaEnCuadre[]): string {
  const faltan = cuentas.filter(c => c.estado === 'sin-inicio').map(c => c.name);
  if (faltan.length === 0) return '';
  const lista = faltan.length === 1 ? faltan[0] : `${faltan.slice(0, -1).join(', ')} y ${faltan[faltan.length - 1]}`;
  return `Falta el saldo inicial de ${lista}.`;
}
