/**
 * Qué dicen las notificaciones push y cuándo tocan. Funciones puras: las usan
 * los crons del servidor y las pruebas. Mandarlas es `lib/push/enviar.ts`,
 * que es solo servidor.
 *
 * Una notificación se lee en la pantalla bloqueada, de un vistazo: el título
 * dice qué pasa y el cuerpo, lo que hace falta para decidir si tocarla. Lleva
 * montos y comercios porque es para la persona misma, en su teléfono; por eso
 * mismo nunca se imprime en un log.
 */
import type { TipoDeCorreo } from './correos/leer';

export interface Aviso {
  titulo: string;
  cuerpo: string;
  /** A dónde lleva el toque: una ruta de la app, nunca una dirección de afuera. */
  url: string;
  /**
   * Un aviso nuevo con el mismo tag reemplaza al anterior en vez de apilarse:
   * tres recordatorios sin abrir se ven como uno.
   */
  tag: string;
}

/** Fecha y hora en la zona de la persona. El servidor corre en UTC. */
export function horaEnZona(timezone: string, ahora: Date = new Date()): { fecha: string; hora: number } {
  const partes = (tz: string) => {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(ahora);
    const de = (t: string) => p.find(x => x.type === t)?.value ?? '';
    return { fecha: `${de('year')}-${de('month')}-${de('day')}`, hora: Number(de('hour')) % 24 };
  };
  try {
    return partes(timezone);
  } catch {
    return partes('UTC');
  }
}

/**
 * ¿Toca un recordatorio ahora? Devuelve la clave del candado o null.
 *
 * La clave es por día y hora local: si GitHub corre el workflow dos veces en
 * la misma hora, o lo atrasa unos minutos, sale uno solo.
 */
export function claveDeRecordatorio(horas: number[], timezone: string, ahora: Date = new Date()): string | null {
  const { fecha, hora } = horaEnZona(timezone, ahora);
  return horas.includes(hora) ? `rec:${fecha}:${hora}` : null;
}

/**
 * El recordatorio de anotar. Cambia según el día: no es lo mismo no haber
 * anotado nada que llevar cinco, y un texto que siempre dice lo mismo se
 * aprende a ignorar.
 */
export function recordatorio(c: { movimientosHoy: number; porConfirmar: number }): Aviso {
  const pendientes = c.porConfirmar > 0
    ? ` Además ${c.porConfirmar === 1 ? 'hay un aviso' : `hay ${c.porConfirmar} avisos`} del banco por confirmar.`
    : '';
  // Con avisos esperando, lleva a confirmarlos: es lo más rápido de anotar.
  const url = c.porConfirmar > 0 ? '/email' : '/nuevo?tipo=gasto';

  if (c.movimientosHoy === 0) {
    return {
      titulo: '¿Anotaste tus gastos de hoy?',
      cuerpo: `Todavía no hay nada anotado hoy. Tocá para registrar un gasto o un ingreso.${pendientes}`,
      url, tag: 'recordatorio',
    };
  }
  const llevas = c.movimientosHoy === 1 ? 'un movimiento anotado' : `${c.movimientosHoy} movimientos anotados`;
  return {
    titulo: '¿Te falta anotar algo?',
    cuerpo: `Hoy llevás ${llevas}. Si gastaste o cobraste algo más, anotalo ahora que te acordás.${pendientes}`,
    url, tag: 'recordatorio',
  };
}

export interface AvisoNuevoDelCorreo {
  tipo: TipoDeCorreo;
  centavos: number;
  moneda: 'DOP' | 'USD';
  comercio: string;
  /** Se anotó solo. Si no, espera en la pantalla Correo. */
  anotado: boolean;
}

const NOMBRE_DEL_TIPO: Record<TipoDeCorreo, string> = {
  consumo: 'consumo',
  retiro: 'retiro',
  deposito: 'depósito',
  transferencia_enviada: 'transferencia enviada',
  transferencia_recibida: 'transferencia recibida',
};

/** Cuántos se nombran uno por uno; el resto va como "y N más". */
const MAX_NOMBRADOS = 3;

/**
 * El aviso después de una revisión del correo, o null si no trajo nada.
 *
 * Lo que espera confirmación va primero, porque es lo que pide hacer algo; lo
 * que se anotó solo va al final, para que se pueda revisar si quedó bien.
 * `totalPorConfirmar` cuenta también los que ya esperaban de antes.
 */
export function avisoDelCorreo(
  nuevos: AvisoNuevoDelCorreo[],
  totalPorConfirmar: number,
  monto: (centavos: number, moneda: 'DOP' | 'USD') => string,
): Aviso | null {
  if (nuevos.length === 0) return null;
  const porConfirmar = nuevos.filter(n => !n.anotado);
  const anotados = nuevos.filter(n => n.anotado);
  const nombre = (n: AvisoNuevoDelCorreo) =>
    `${monto(n.centavos, n.moneda)} ${n.comercio || NOMBRE_DEL_TIPO[n.tipo]}`;
  const lista = (ns: AvisoNuevoDelCorreo[]) => {
    const nombrados = ns.slice(0, MAX_NOMBRADOS).map(nombre);
    const resto = ns.length - nombrados.length;
    if (resto > 0) return `${nombrados.join(', ')} y ${resto} más`;
    if (nombrados.length === 1) return nombrados[0];
    return `${nombrados.slice(0, -1).join(', ')} y ${nombrados[nombrados.length - 1]}`;
  };

  if (porConfirmar.length > 0) {
    const titulo = porConfirmar.length === 1
      ? 'Un movimiento del banco por confirmar'
      : `${porConfirmar.length} movimientos del banco por confirmar`;
    const partes = [`${lista(porConfirmar)}.`];
    if (anotados.length > 0) partes.push(`Se ${anotados.length === 1 ? 'anotó solo' : 'anotaron solos'}: ${lista(anotados)}.`);
    const antes = totalPorConfirmar - porConfirmar.length;
    if (antes > 0) partes.push(`Con ${antes === 1 ? 'el que ya esperaba' : `los ${antes} que ya esperaban`}, son ${totalPorConfirmar} por confirmar.`);
    partes.push('Tocá para confirmarlos.');
    return { titulo, cuerpo: partes.join(' '), url: '/email', tag: 'correo' };
  }

  return {
    titulo: anotados.length === 1
      ? 'Se anotó solo un movimiento del banco'
      : `Se anotaron solos ${anotados.length} movimientos del banco`,
    cuerpo: `${lista(anotados)}. Tocá para revisar que hayan quedado bien.`,
    url: '/transactions',
    tag: 'correo',
  };
}

/** El de "Probar": confirma que este aparato recibe. */
export const AVISO_DE_PRUEBA: Aviso = {
  titulo: 'Las notificaciones funcionan',
  cuerpo: 'Así te van a llegar los recordatorios y los avisos del banco.',
  // Vuelve a la sección donde se tocó Probar, no a la lista de Configuración.
  url: '/settings/notificaciones',
  tag: 'prueba',
};
