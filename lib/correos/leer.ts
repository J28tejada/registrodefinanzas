/**
 * Los avisos que mandan los bancos por correo, leídos sin IA.
 *
 * Cada banco manda siempre el mismo molde (el Popular una tabla, Banreservas
 * etiquetas con dos puntos, Qik una frase), así que una regla por molde lee el
 * monto exacto, sin redondeos ni inventos, y sin mandar el texto del correo a
 * nadie. Lo que ninguna regla entiende no se adivina: vuelve como
 * `no-entendido` y el servidor decide si se lo pasa a la IA.
 *
 * Puro y compartido: corre igual en el servidor y en las pruebas. El correo
 * llega ya hecho texto plano (`aTexto`); las reglas lo leen aplanado, en una
 * sola línea, porque los bancos parten las celdas en renglones arbitrarios.
 */
import { claveDeComercio, enmascarar, limpiarComercio, nombreCorto } from '../extractos/sanear';
import { diasEntre } from '../tarjetas';

/** 'otro' = un banco sin reglas, leído por la IA de respaldo. */
export type BancoDeCorreo = 'popular' | 'banreservas' | 'qik' | 'otro';

/** Qué pasó. La dirección (entra o sale) sale del tipo. */
export type TipoDeCorreo =
  | 'consumo'                 // compra con tarjeta de débito o crédito
  | 'retiro'                  // efectivo de un cajero o un retiro sin tarjeta
  | 'deposito'                // depósito en sucursal o cajero
  | 'transferencia_enviada'
  | 'transferencia_recibida';

export interface MovimientoDeCorreo {
  banco: BancoDeCorreo;
  tipo: TipoDeCorreo;
  /** Siempre positivo, en centavos. */
  centavos: number;
  moneda: 'DOP' | 'USD';
  /** Cuándo pasó, no cuándo llegó el correo. ISO. */
  fecha: string;
  /**
   * La hora en que pasó, 'HH:MM' de 24 horas, hora dominicana. La del aviso
   * cuando la trae (Banreservas, Qik); si no, la de llegada del correo, que en
   * los avisos del Popular es minutos después. Null si no se sabe.
   */
  hora: string | null;
  /** El comercio o la otra persona, limpio y corto ('Shell', 'Pedro P.'). Puede ser ''. */
  comercio: string;
  /** Lo que se anotaría de descripción. Máx. 120, con los números largos tapados. */
  descripcion: string;
  /** Con qué se aprende la categoría ('shell', 'a:1866'). */
  matchKey: string;
  /** Los últimos 4 de la tarjeta o cuenta propia que se usó. */
  ultimos4: string | null;
  /** Parece plata que va de una cuenta propia a otra: es un traspaso, no un gasto ni un ingreso. */
  propia: boolean;
  /**
   * El impuesto y la comisión que el banco cobra aparte del monto, en centavos.
   * Null = el aviso no lo dijo, que no es lo mismo que cero: el cuadre lo señala.
   */
  cargos: number | null;
}

export type LecturaDeCorreo =
  | { ok: true; movimiento: MovimientoDeCorreo }
  | { ok: false; motivo: 'no-es-banco' | 'publicidad' | 'no-aprobada' | 'no-entendido' };

export interface CorreoCrudo {
  de: string;
  asunto: string;
  /** El cuerpo ya en texto (ver `aTexto`). */
  texto: string;
  /** Cuándo llegó, ISO. Sirve para desempatar fechas como 12-08-2026. */
  recibido: string;
}

/** Los que mandan, en minúscula. Un aviso de otro remitente no se lee con reglas. */
const REMITENTES: [RegExp, BancoDeCorreo][] = [
  [/@popularenlinea\.com\b/, 'popular'],
  [/@banreservas\.com\b/, 'banreservas'],
  [/@(?:mail\.)?qik\.(?:do|com\.do)\b/, 'qik'],
];

/** Lo que los bancos mandan además de los avisos: no es un movimiento. */
const PUBLICIDAD = /publicidad|promoci|cashback|estado de cuenta|puntos|toke activo|certificado|concierto|evolucion|sueldo|festival/i;
const REMITENTE_DE_PUBLICIDAD = /^(?:popularteinforma|promociones|tc|cuentaqik|certificados|banreservascomunicaciones)@/i;

export const MAX_DESCRIPCION = 120;

const ENTRE_TUS_CUENTAS = 'Transferencia entre tus cuentas';

// ─── Texto ───────────────────────────────────────────────────────────────────

const ENTIDADES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Ntilde: 'Ñ', bull: '•',
};

/**
 * El HTML de un correo, a texto. Cada celda y renglón queda separado por un
 * espacio o un salto: sin eso, 'Monto:' y 'DOP 500.00' de dos celdas vecinas
 * se pegarían en 'Monto:DOP'.
 */
export function aTexto(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d|table)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTIDADES[n] ?? m);
}

/**
 * Todo en una línea: sin las tablas en Markdown de algunos clientes (`|`), sin
 * negritas (`*`), sin el guion invisible que el Popular mete en los teléfonos.
 */
export function aplanar(texto: string): string {
  return texto
    .replace(/[­​]/g, '')
    .replace(/[|*#]+/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Montos y fechas ─────────────────────────────────────────────────────────

/** 'RD$ 7,315.38', 'DOP 4,000.00', 'RD 6,000.00', 'US$12.50'. Sin parseFloat, como en los estados. */
const MONTO = /(RD\$|US\$|DOP|USD|RD)\s?(\d{1,3}(?:,\d{3})*(?:\.\d{2})|\d+\.\d{2})\b/;

export function leerMonto(texto: string): { centavos: number; moneda: 'DOP' | 'USD' } | null {
  const m = MONTO.exec(texto);
  if (!m) return null;
  const centavos = Number(m[2].replace(/[,.]/g, ''));
  if (!Number.isSafeInteger(centavos) || centavos <= 0) return null;
  return { centavos, moneda: /US/.test(m[1]) ? 'USD' : 'DOP' };
}

const MESES: Record<string, number> = {
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6, jul: 7, ago: 8, sep: 9, set: 9, oct: 10, nov: 11, dic: 12,
};

const iso = (y: number, m: number, d: number): string | null => {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const f = new Date(Date.UTC(y, m - 1, d));
  if (f.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/**
 * De dos lecturas posibles, la que cae cerca de cuando llegó el correo: un
 * aviso llega el mismo día o poco después, nunca antes de la compra. Así
 * '12-08-2026' de Qik, que es mes-día, no se lee 12 de agosto en diciembre.
 */
function laQueCuadra(opciones: (string | null)[], recibido: string): string | null {
  const dia = recibido.slice(0, 10);
  const validas = opciones.filter((o): o is string => !!o && diasEntre(o, dia) >= -1 && diasEntre(o, dia) <= 40);
  validas.sort((a, b) => Math.abs(diasEntre(a, dia)) - Math.abs(diasEntre(b, dia)));
  return validas[0] ?? null;
}

/** '14 de Diciembre de 2026', '30 DE NOVIEMBRE DEL 2026', '8 de dic. 2026'. */
function fechaEnPalabras(texto: string): string | null {
  const m = /(\d{1,2})\s+de\s+([a-záéíóú]{3})[a-záéíóú]*\.?\s+(?:del?\s+)?(\d{4})/i.exec(texto);
  if (!m) return null;
  const mes = MESES[m[2].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')];
  return mes ? iso(Number(m[3]), mes, Number(m[1])) : null;
}

/** '14/12/2026', '12-08-2026' o '20261213'. Lo ambiguo se desempata con `recibido`. */
function fechaEnNumeros(texto: string, recibido: string): string | null {
  const compacta = /\b(20\d{2})(\d{2})(\d{2})\b/.exec(texto);
  if (compacta) return iso(Number(compacta[1]), Number(compacta[2]), Number(compacta[3]));
  const m = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(texto);
  if (!m) return null;
  const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return laQueCuadra([iso(y, b, a), iso(y, a, b)], recibido);
}

/**
 * '11:02 AM', '2:37 P. M.', '08:31 PM (AST)' o '14:05' → '14:05'. Null si no hay
 * una hora que tenga sentido.
 */
export function horaEn(texto: string): string | null {
  const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:([ap])\.?\s*m\b\.?)?/i.exec(texto);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const mer = m[3]?.toLowerCase();
  if (min > 59) return null;
  if (mer) {
    if (h < 1 || h > 12) return null;
    if (mer === 'a' && h === 12) h = 0;
    if (mer === 'p' && h !== 12) h += 12;
  } else if (h > 23) {
    return null;
  }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * La hora dominicana en que llegó el correo, si llegó el mismo día que dice el
 * aviso: un aviso que llega al otro día no dice a qué hora pasó, y ahí es null.
 *
 * La República Dominicana está fija en UTC−4 todo el año, sin horario de
 * verano: restar 4 horas alcanza, sin depender de la zona horaria del servidor.
 */
export function horaDelCorreo(recibido: string, fecha: string): string | null {
  const t = new Date(recibido).getTime();
  if (Number.isNaN(t)) return null;
  const local = new Date(t - 4 * 3_600_000).toISOString();
  return local.slice(0, 10) === fecha ? local.slice(11, 16) : null;
}

/**
 * Lo que dice una etiqueta, hasta la próxima etiqueta conocida.
 *
 * Banreservas pone dos puntos después de cada etiqueta, y exigirlos es lo que
 * separa el campo 'Transacción:' del "¡Transacción realizada!" del título. Qik
 * no los pone: ahí se lee sin ellos.
 */
function campo(plano: string, etiqueta: string, siguientes: string[], dosPuntos = true): string | null {
  const fin = siguientes.map(s => s.replace(/[.*+?^${}()[\]\\/]/g, '\\$&')).join('|');
  const sep = dosPuntos ? '\\s*:' : '\\s*:?';
  const re = new RegExp(`${etiqueta}${sep}\\s*(.*?)\\s*(?=(?:${fin})${sep}|$)`, 'i');
  const m = re.exec(plano);
  return m ? m[1].trim() : null;
}

const ultimos4De = (texto: string | null): string | null => {
  const m = texto ? /(\d{4})\D*$/.exec(texto) : null;
  return m ? m[1] : null;
};

/** 'SR RADHABEL LIRIANO, Cuenta de ahorro DOP ** - 1866' → 'Radhabel L.'. */
function persona(texto: string | null): string {
  if (!texto) return '';
  const nombre = texto.split(/,| - ID\b/)[0].replace(/^(SRA?|SRTA|DON|DOÑA)\.?\s+/i, '');
  return nombreCorto(nombre);
}

/**
 * ¿Los dos lados de la transferencia son la misma persona? Con una sola palabra
 * no alcanza: 'ANA' y 'ANA' pueden ser dos.
 */
function mismaPersona(origen: string | null, destino: string | null): boolean {
  const nombre = (t: string | null) => (t ?? '').split(/,| - ID\b/)[0].replace(/^(SRA?|SRTA|DON|DOÑA)\.?\s+/i, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').trim().split(/\s+/);
  const a = nombre(origen);
  const b = nombre(destino);
  return a.length > 1 && a.join(' ') === b.join(' ');
}

/**
 * Lo que cobró el banco por la transferencia: impuesto más comisión.
 *
 * `leerMonto` no sirve acá: da null con 'DOP 0.00', y "no cobró nada" es un
 * dato. Banreservas a veces manda el molde sin llenar ('#tax#'): ahí no se sabe.
 */
function cargosDe(impuestos: string | null, comision: string | null): number | null {
  const leer = (t: string | null): number | null => {
    const m = t ? /^(?:RD\$|DOP|RD)\s?([\d,]+\.\d{2})\b/.exec(t) : null;
    return m ? Number(m[1].replace(/[,.]/g, '')) : null;
  };
  const imp = leer(impuestos);
  const com = leer(comision);
  return imp === null ? null : imp + (com ?? 0);
}

const recortar = (s: string) => enmascarar(s.replace(/\s+/g, ' ').trim()).slice(0, MAX_DESCRIPCION);

// ─── Los moldes ──────────────────────────────────────────────────────────────

// La hora es opcional en cada molde: el que la encuentra en el aviso la pone, y
// si no, `leerCorreo` usa la de llegada del correo.
type Base = Omit<MovimientoDeCorreo, 'banco' | 'hora' | 'cargos'> & { hora?: string | null; cargos?: number | null };

function consumoPopular(plano: string, asunto: string, recibido: string): Base | 'no-aprobada' | null {
  const retiro = /retiro/i.test(asunto);
  // La fila de la tabla: monto, moneda, fecha, comercio o cajero, estatus.
  const m = /Estatus\s+((?:RD|US)\$\s?[\d,]+\.\d{2})\s+(Peso dominicano|D[oó]lar[a-z ]*?)\s+(\d{2}\/\d{2}\/\d{4})\s+(.+?)\s+(Aprobada|Declinada|Rechazada|Denegada|Reversada)\b/i.exec(plano);
  if (!m) return null;
  if (!/aprobada/i.test(m[5])) return 'no-aprobada';
  const monto = leerMonto(m[1]);
  const fecha = fechaEnNumeros(m[3], recibido);
  if (!monto || !fecha) return null;
  const tarjeta = /terminada en\s*(\d{4})/i.exec(plano)?.[1] ?? null;
  const lugar = m[4].trim();
  const comercio = retiro ? 'Retiro de efectivo' : limpiarComercio(lugar);
  return {
    tipo: retiro ? 'retiro' : 'consumo', ...monto, fecha, comercio,
    descripcion: recortar(retiro ? `Retiro de efectivo · ${limpiarComercio(lugar)}` : comercio || 'Consumo con tarjeta'),
    matchKey: retiro ? 'retiro' : claveDeComercio(lugar), ultimos4: tarjeta, propia: false,
  };
}

function depositoPopular(plano: string, recibido: string): Base | null {
  const m = /Canal\s+(RD\$?|US\$?)\s?([\d,]+\.\d{2})\s+(\d{8})\s+(.+?)(?:\s+En caso|$)/i.exec(plano);
  if (!m) return null;
  const monto = leerMonto(`${m[1].startsWith('US') ? 'US$' : 'RD$'}${m[2]}`);
  const fecha = fechaEnNumeros(m[3], recibido);
  if (!monto || !fecha) return null;
  const cuenta = /terminada en\s*(\d{4})/i.exec(plano)?.[1] ?? null;
  return {
    tipo: 'deposito', ...monto, fecha, comercio: '',
    descripcion: recortar(`Depósito · ${limpiarComercio(m[4])}`), matchKey: 'dep:popular',
    ultimos4: cuenta, propia: false,
  };
}

const ETIQUETAS_BANRESERVAS = [
  'Monto', 'Transacción', 'Transaccion', 'Origen', 'Banco Origen', 'Destino', 'Fecha de transacción',
  'Fecha/Hora', 'Fecha', 'Impuestos', 'Comisión', 'Número de transacción', 'Numero de referencia',
  'Depositante', 'Cuenta estándar', 'Oficina de atención', 'Cajero', 'Comentario', 'Valores recibidos en',
];

function banreservas(plano: string, asunto: string, recibido: string): Base | null {
  const sig = (excepto: string) => ETIQUETAS_BANRESERVAS.filter(e => e !== excepto);
  const montoTxt = campo(plano, 'Monto', sig('Monto'));
  const monto = montoTxt ? leerMonto(montoTxt) : null;
  if (!monto) return null;
  const transaccion = campo(plano, '(?<!de )Transacci[oó]n', sig('Transacción').filter(e => e !== 'Transaccion')) ?? '';
  const origen = campo(plano, '(?<!Banco )Origen', sig('Origen'));
  const destino = campo(plano, 'Destino', sig('Destino'));
  const fechaTxt = campo(plano, 'Fecha de transacci[oó]n', sig('Fecha de transacción'))
    ?? campo(plano, 'Fecha/Hora', sig('Fecha/Hora')) ?? campo(plano, 'Fecha', sig('Fecha')) ?? '';
  const fecha = fechaEnPalabras(fechaTxt) ?? fechaEnNumeros(fechaTxt, recibido);
  if (!fecha) return null;
  const hora = horaEn(fechaTxt);

  // El comentario libre que se escribe al transferir va justo después del monto.
  const nota = montoTxt ? montoTxt.replace(/^(RD\$|DOP|USD|US\$|RD)\s?[\d,]+\.\d{2}\s*/i, '').trim() : '';

  if (/recibida/i.test(plano.slice(0, 200)) || /transferencia recibida/i.test(plano)) {
    const quien = persona(origen);
    const propia = mismaPersona(origen, destino);
    return {
      tipo: 'transferencia_recibida', ...monto, fecha, hora, comercio: quien,
      descripcion: recortar(propia ? ENTRE_TUS_CUENTAS : quien ? `Transferencia de ${quien}` : 'Transferencia recibida'),
      matchKey: quien ? `de:${claveDeComercio(quien)}` : 'de:', ultimos4: ultimos4De(destino), propia,
    };
  }
  if (/dep[oó]sito|dep de/i.test(asunto + ' ' + transaccion)) {
    const quien = persona(campo(plano, 'Depositante', sig('Depositante')));
    return {
      tipo: 'deposito', ...monto, fecha, hora, comercio: quien,
      descripcion: recortar(quien ? `Depósito de ${quien}` : 'Depósito'),
      matchKey: 'dep:banreservas', ultimos4: ultimos4De(destino), propia: false,
    };
  }
  const cargos = cargosDe(campo(plano, 'Impuestos', sig('Impuestos')), campo(plano, 'Comisi[oó]n', sig('Comisión')));
  if (/retiro/i.test(transaccion)) {
    return {
      tipo: 'retiro', ...monto, fecha, hora, comercio: 'Retiro de efectivo',
      descripcion: recortar(`Retiro de efectivo · ${transaccion}`), matchKey: 'retiro',
      ultimos4: ultimos4De(origen), propia: false, cargos,
    };
  }
  const quien = persona(destino);
  const aCuenta = ultimos4De(destino);
  const propia = mismaPersona(origen, destino);
  return {
    tipo: 'transferencia_enviada', ...monto, fecha, hora, comercio: quien,
    descripcion: recortar(nota || (propia ? ENTRE_TUS_CUENTAS : quien ? `Transferencia a ${quien}` : transaccion || 'Transferencia')),
    matchKey: aCuenta ? `a:${aCuenta}` : 'a:', ultimos4: ultimos4De(origen), propia,
    cargos,
  };
}

function qik(plano: string, recibido: string): Base | null {
  const compra = /transacci[oó]n de\s+(RD\$|US\$)\s?([\d,]+\.\d{2})\s+en\s+(.+?)\s+con tu tarjeta.*?termina en\s+[\d*\s]*?(\d{4})\b/i.exec(plano);
  if (compra) {
    const monto = leerMonto(`${compra[1]}${compra[2]}`);
    const fechaTxt = campo(plano, 'Fecha y hora', ['Monto', 'Balance Disponible', 'Localidad'], false) ?? '';
    const fecha = fechaEnNumeros(fechaTxt, recibido);
    if (!monto || !fecha) return null;
    const comercio = limpiarComercio(compra[3]);
    return {
      tipo: 'consumo', ...monto, fecha, hora: horaEn(fechaTxt), comercio, descripcion: recortar(comercio || 'Consumo con tarjeta'),
      matchKey: claveDeComercio(compra[3]), ultimos4: compra[4], propia: false,
    };
  }
  const toke = /Has recibido\s+(RD\$|US\$)\s?([\d,]+\.\d{2})\s+por parte de\s+(.+?)\s+en tu Cuenta.*?(\d{4})\b/i.exec(plano);
  if (toke) {
    const monto = leerMonto(`${toke[1]}${toke[2]}`);
    const fechaTxt = campo(plano, 'Fecha', ['Realizado por', 'Monto'], false) ?? '';
    const fecha = fechaEnPalabras(fechaTxt) ?? recibido.slice(0, 10);
    if (!monto) return null;
    // "¡Hola, Ana!" y "por parte de Ana ...": la plata la mandó la misma persona
    // desde otra cuenta. Es solo una sugerencia; se confirma igual.
    const saludo = /Hola,?\s+([A-Za-zÁÉÍÓÚÑáéíóúñ]+)/.exec(plano)?.[1]?.toLowerCase();
    const propia = !!saludo && toke[3].trim().split(/\s+/)[0].toLowerCase() === saludo;
    const quien = nombreCorto(toke[3]);
    return {
      tipo: 'transferencia_recibida', ...monto, fecha, hora: horaEn(fechaTxt), comercio: quien,
      descripcion: recortar(propia ? ENTRE_TUS_CUENTAS : `Transferencia de ${quien}`),
      matchKey: `de:${claveDeComercio(toke[3])}`, ultimos4: toke[4], propia,
    };
  }
  return null;
}

// ─── La entrada ──────────────────────────────────────────────────────────────

export function bancoDe(remitente: string): BancoDeCorreo | null {
  const de = remitente.toLowerCase();
  return REMITENTES.find(([re]) => re.test(de))?.[1] ?? null;
}

/** Si un correo de un banco es publicidad y no un aviso. */
export function esPublicidad(remitente: string, asunto: string): boolean {
  const de = remitente.toLowerCase().replace(/^.*</, '').replace(/>.*$/, '');
  return REMITENTE_DE_PUBLICIDAD.test(de) || PUBLICIDAD.test(asunto);
}

export function leerCorreo(correo: CorreoCrudo): LecturaDeCorreo {
  const banco = bancoDe(correo.de);
  if (!banco) return { ok: false, motivo: 'no-es-banco' };
  if (esPublicidad(correo.de, correo.asunto)) return { ok: false, motivo: 'publicidad' };
  const plano = aplanar(correo.texto);

  let leido: Base | 'no-aprobada' | null = null;
  if (banco === 'popular') {
    leido = /dep[oó]sito/i.test(correo.asunto)
      ? depositoPopular(plano, correo.recibido)
      : consumoPopular(plano, correo.asunto, correo.recibido);
  } else if (banco === 'banreservas') {
    leido = banreservas(plano, correo.asunto, correo.recibido);
  } else {
    leido = qik(plano, correo.recibido);
  }

  if (leido === 'no-aprobada') return { ok: false, motivo: 'no-aprobada' };
  if (!leido) return { ok: false, motivo: 'no-entendido' };
  const hora = leido.hora ?? horaDelCorreo(correo.recibido, leido.fecha);
  return { ok: true, movimiento: { banco, ...leido, hora, cargos: leido.cargos ?? null } };
}

/** Sale plata de la cuenta: se anota como gasto. */
export function esSalida(tipo: TipoDeCorreo): boolean {
  return tipo === 'consumo' || tipo === 'retiro' || tipo === 'transferencia_enviada';
}
