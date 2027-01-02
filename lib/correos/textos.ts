/**
 * Lo que dicen las dos pantallas del correo. Compartido para que la web y el
 * teléfono digan exactamente lo mismo.
 */
import type { BancoDeCorreo } from './leer';
import type { CorreoPorConfirmar } from './sugerir';

export const NOMBRE_DEL_BANCO: Record<BancoDeCorreo, string> = {
  popular: 'Popular', banreservas: 'Banreservas', qik: 'Qik', otro: 'Otro banco',
};

export const CORREO = {
  titulo: 'Correo',
  subtitulo: 'Los avisos de tus bancos: los claros se anotan solos',
  conectarTitulo: 'Conectar Gmail',
  conectarTexto: 'Cada pocas horas se leen los avisos de tus bancos. Los claros se anotan solos y los dudosos quedan acá, esperando que los confirmes.',
  conectarPuntos: [
    'Popular, Banreservas y Qik se leen con reglas propias: nada sale de la app.',
    'Un aviso de otro banco lo lee la IA de Google, y te lo marca para revisar.',
    'Se anota solo lo que no deja dudas. Lo que leyó la IA, lo que parece repetido y lo de dólares te espera acá.',
    'La plata entre tus cuentas se anota como traspaso: no cuenta como gasto ni como ingreso.',
    'Solo lectura: no se envía ni se cambia nada en tu correo.',
  ],
  conectarBoton: 'Conectar con Gmail',
  conectado: 'Conectado',
  desconectar: 'Desconectar',
  confirmarDesconectar: '¿Desconectar la cuenta de correo?',
  reconectarTexto: 'Google pide volver a conectar el correo para seguir revisándolo.',
  reconectarBoton: 'Volver a conectar',
  revisarAhora: 'Revisar ahora',
  revisando: 'Revisando…',
  nuncaRevisado: 'Todavía no se revisó',
  porConfirmar: 'Por confirmar',
  anotar: 'Anotar',
  noAnotar: 'No anotar',
  vacioTitulo: 'No hay nada por confirmar',
  vacioTexto: 'El correo se revisa solo cada pocas horas, y lo claro se anota solo.',
  faltaMigracion: 'Falta actualizar la base de datos (migración 0025) para guardar los avisos.',
  errorDeRevision: 'No se pudo revisar el correo. Probá de nuevo en un rato.',
  pistaRetiro: 'Retiro de efectivo: lo que gastes en efectivo se anota cuando lo gastás.',
  pistaRetiroATuEfectivo: 'Retiro de efectivo: pasa de tu cuenta a tu efectivo.',
  pistaPropia: 'Parece plata entre tus cuentas: se anota como traspaso, no como gasto ni ingreso.',
  pistaIa: 'Lo leyó la IA: revisá el monto y la fecha.',
} as const;

export function pistaRepetido(descripcion: string, fecha: string): string {
  return `Ya anotaste algo igual: «${descripcion || 'sin descripción'}», ${fecha}.`;
}

/** 'Revisado hace 2 h', 'Revisado hace un momento'. */
export function textoRevisado(iso: string | null, ahora: number): string {
  if (!iso) return CORREO.nuncaRevisado;
  const min = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 60000));
  if (min < 2) return 'Revisado hace un momento';
  if (min < 60) return `Revisado hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `Revisado hace ${h} h`;
  const d = Math.round(h / 24);
  return `Revisado hace ${d} ${d === 1 ? 'día' : 'días'}`;
}

export function tituloPorConfirmar(n: number): string {
  return `${CORREO.porConfirmar} · ${n}`;
}

/** El cartel del tablero. */
export function avisoDelTablero(n: number): string {
  return n === 1 ? '1 movimiento del correo por confirmar' : `${n} movimientos del correo por confirmar`;
}

/**
 * Las pistas de un aviso, en orden de importancia. `esTraspaso` lo dice
 * `traspasoDelCorreo`, con las cuentas de la Billetera.
 */
export function pistasDe(
  c: CorreoPorConfirmar, fechaLegible: (iso: string) => string, esTraspaso = false,
): string[] {
  const p: string[] = [];
  if (c.posibleRepetido) p.push(pistaRepetido(c.posibleRepetido.descripcion, fechaLegible(c.posibleRepetido.fecha)));
  if (c.tipo === 'retiro') p.push(esTraspaso ? CORREO.pistaRetiroATuEfectivo : CORREO.pistaRetiro);
  else if (c.propia || esTraspaso) p.push(CORREO.pistaPropia);
  if (c.leido_por === 'ia') p.push(CORREO.pistaIa);
  return p;
}

/** 'Popular ··4321 · 14 mar, 2:05 p. m.'. La hora va solo si el aviso la tiene. */
export function metaDe(
  c: CorreoPorConfirmar,
  fechaLegible: (iso: string) => string,
  horaLegible: (hora: string) => string,
): string {
  const banco = NOMBRE_DEL_BANCO[c.banco] + (c.ultimos4 ? ` ··${c.ultimos4}` : '');
  return `${banco} · ${fechaLegible(c.fecha)}${c.hora ? `, ${horaLegible(c.hora)}` : ''}`;
}
