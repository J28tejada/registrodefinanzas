/**
 * Lo que se le propone a la persona para cada aviso del correo: con qué
 * categoría, con qué tarjeta, y si ya parece anotado.
 *
 * Reusa la categorización de los estados de cuenta (`categoriaPara`): un aviso
 * de consumo es una compra con tarjeta con otro envoltorio, y lo aprendido de
 * un lado vale para el otro. Puro y compartido con el teléfono.
 */
import type {
  BorradorDeMovimiento, Card, Category, TipoDelFormulario, Transaction, TransactionType, Traspaso,
} from '../types';
import type { Aprendido, ClaseDeLinea } from '../extractos/tipos';
import { categoriaPara } from '../extractos/categorizar';
import { cuentaQueMueve } from '../cuadre';
import { diasEntre } from '../tarjetas';
import { esSalida, type MovimientoDeCorreo, type TipoDeCorreo } from './leer';

export type EstadoDeCorreo = 'pendiente' | 'anotado' | 'descartado';

/** Un aviso guardado, tal como lo devuelve la base. */
export interface CorreoGuardado extends MovimientoDeCorreo {
  id: string;
  gmail_id: string;
  leido_por: 'regla' | 'ia';
  estado: EstadoDeCorreo;
  /** En qué quedó: un gasto o ingreso, un traspaso o un pago de tarjeta. A lo sumo uno. */
  transaction_id: string | null;
  traspaso_id: string | null;
  card_payment_id: string | null;
  recibido: string;
}

/** Un aviso por confirmar, con lo que ya se encontró anotado que se le parece. */
export interface CorreoPorConfirmar extends CorreoGuardado {
  /** Un movimiento ya anotado con el mismo monto, tipo y fecha cercana. */
  posibleRepetido: { descripcion: string; fecha: string } | null;
}

const CLASE: Record<TipoDeCorreo, ClaseDeLinea> = {
  consumo: 'purchase',
  retiro: 'withdrawal',
  deposito: 'deposit',
  transferencia_enviada: 'transfer_out',
  transferencia_recibida: 'transfer_in',
};

export function tipoDeMovimiento(m: Pick<MovimientoDeCorreo, 'tipo'>): TransactionType {
  return esSalida(m.tipo) ? 'expense' : 'income';
}

/**
 * Un anotado que parece el mismo: mismo tipo, mismo monto al centavo y a dos
 * días o menos. Solo avisa: un café igual dos días seguidos existe, y quien
 * decide es la persona.
 */
export function posibleRepetido(
  m: Pick<MovimientoDeCorreo, 'tipo' | 'centavos' | 'fecha'>,
  anotados: Pick<Transaction, 'type' | 'amount' | 'date' | 'description'>[],
): { descripcion: string; fecha: string } | null {
  const tipo = tipoDeMovimiento(m);
  const igual = anotados.find(t =>
    t.type === tipo && Math.round(t.amount * 100) === m.centavos && Math.abs(diasEntre(t.date, m.fecha)) <= 2);
  return igual ? { descripcion: igual.description, fecha: igual.date } : null;
}

/**
 * ¿Se le puede creer al monto de este aviso? Lo leyó una regla (no la IA) y está
 * en pesos: el movimiento no guarda la moneda.
 */
export function seLeyoBien(c: Pick<CorreoGuardado, 'leido_por' | 'moneda'>): boolean {
  return c.leido_por === 'regla' && c.moneda === 'DOP';
}

/**
 * ¿Se puede anotar como gasto o ingreso sin preguntar? Además de leerse bien, no
 * es plata entre cuentas propias: eso es un traspaso (`traspasoDelCorreo`). Si
 * ya hay algo anotado igual se mira aparte, con `posibleRepetido`.
 */
export function seAnotaSolo(c: Pick<CorreoGuardado, 'leido_por' | 'propia' | 'moneda'>): boolean {
  return seLeyoBien(c) && !c.propia;
}

/**
 * Las cuentas de los últimos avisos anotados, de la más usada a la menos. En un
 * empate gana la del aviso más reciente: vienen del más nuevo al más viejo.
 */
export function cuentasMasUsadas(cuentas: (string | null)[]): string[] {
  const veces = new Map<string, number>();
  for (const id of cuentas) if (id) veces.set(id, (veces.get(id) ?? 0) + 1);
  return [...veces.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

/** La categoría sugerida: lo aprendido de este comercio, las reglas, o "Otros". */
export function categoriaSugerida(
  m: Pick<MovimientoDeCorreo, 'tipo' | 'comercio' | 'descripcion' | 'matchKey'>,
  categorias: Category[],
  aprendido: Aprendido[],
): { categoria: string; subcategoria: string | null } | null {
  const tipo = tipoDeMovimiento(m);
  const r = categoriaPara(
    { clase: CLASE[m.tipo], comercio: m.comercio, descripcion: m.descripcion, matchKey: m.matchKey },
    tipo, categorias.filter(c => c.type === tipo), aprendido, [],
  );
  return r ? { categoria: r.categoria, subcategoria: r.subcategoria } : null;
}

/** La tarjeta o cuenta propia con esos últimos 4, para el "pagado con". */
export function tarjetaDelAviso(m: Pick<MovimientoDeCorreo, 'ultimos4'>, cards: Card[]): Card | null {
  if (!m.ultimos4) return null;
  return cards.find(c => !c.archived && c.last4 === m.ultimos4) ?? cards.find(c => c.last4 === m.ultimos4) ?? null;
}

/**
 * Las dos puntas de un aviso que es plata entre cuentas propias, o null si es un
 * gasto o un ingreso de verdad.
 *
 * - Un retiro del cajero pasa la plata de la cuenta al efectivo. Solo si hay UNA
 *   cuenta de efectivo con saldo inicial: quien no lleva la cuenta de su
 *   efectivo sigue viendo el retiro como el gasto, que es donde se le pierde.
 * - Una transferencia a una cuenta de la Billetera, por sus últimos 4.
 * - Una que llegó de uno mismo: se sabe a dónde entró, no de dónde salió.
 *
 * `seguro` = se puede anotar sin preguntar: están las dos puntas y el banco dice
 * que las dos son de la misma persona. Coincidir solo en los últimos 4 no
 * alcanza: la cuenta de otro puede terminar igual.
 */
export function traspasoDelCorreo(
  m: Pick<MovimientoDeCorreo, 'tipo' | 'matchKey' | 'ultimos4' | 'propia'>,
  cards: Card[],
): { from_card_id: string | null; to_card_id: string | null; seguro: boolean } | null {
  const activas = cards.filter(c => !c.archived);
  const suya = tarjetaDelAviso(m, cards);

  if (m.tipo === 'retiro') {
    const efectivo = activas.filter(c => c.kind === 'cash' && c.opening_date);
    if (efectivo.length !== 1) return null;
    return { from_card_id: suya?.id ?? null, to_card_id: efectivo[0].id, seguro: !!suya };
  }
  if (m.tipo === 'transferencia_enviada') {
    const digitos = /^a:(\d{4})$/.exec(m.matchKey)?.[1];
    const destino = digitos ? activas.find(c => c.last4 === digitos && c.id !== suya?.id) ?? null : null;
    if (!destino) return m.propia ? { from_card_id: suya?.id ?? null, to_card_id: null, seguro: false } : null;
    const distintas = !!suya && (cuentaQueMueve(suya) ?? suya.id) !== (cuentaQueMueve(destino) ?? destino.id);
    return { from_card_id: suya?.id ?? null, to_card_id: destino.id, seguro: m.propia && distintas };
  }
  if (m.tipo === 'transferencia_recibida' && m.propia) {
    return { from_card_id: null, to_card_id: suya?.id ?? null, seguro: false };
  }
  return null;
}

/**
 * El traspaso ya anotado que es esta misma plata: la transferencia entre cuentas
 * propias la avisan los dos bancos, y anotarla por los dos la contaría dos veces.
 * Mismo monto, misma cuenta de llegada y a tres días o menos.
 */
export function traspasoYaAnotado(
  m: Pick<MovimientoDeCorreo, 'tipo' | 'centavos' | 'fecha' | 'ultimos4'>,
  cards: Card[],
  traspasos: Traspaso[],
): Traspaso | null {
  const suya = tarjetaDelAviso(m, cards);
  if (!suya) return null;
  const cuenta = (id: string | null) => {
    const c = cards.find(x => x.id === id);
    return c ? cuentaQueMueve(c) ?? c.id : null;
  };
  const punta = (t: Traspaso) => (esSalida(m.tipo) ? t.from_card_id : t.to_card_id);
  return traspasos.find(t =>
    Math.round(t.amount * 100) === m.centavos && cuenta(punta(t)) === cuenta(suya.id)
    && Math.abs(diasEntre(t.date, m.fecha)) <= 3) ?? null;
}

/**
 * Lo que el formulario trae ya puesto al tocar "Anotar": el monto exacto del
 * banco, la fecha en que pasó, la descripción, la categoría sugerida y la
 * tarjeta por sus últimos 4. Se guarda con origen 'ai', el de lo que vino del
 * correo, que es como lo reconoce después la importación del estado de cuenta.
 *
 * Si parece plata entre cuentas propias, el formulario abre en Traspaso con las
 * puntas que se saben; cambiar a gasto o ingreso sigue a un toque.
 */
export function borradorDelCorreo(
  c: CorreoGuardado,
  categorias: Category[],
  aprendido: Aprendido[],
  cards: Card[],
): { tipo: TipoDelFormulario; borrador: BorradorDeMovimiento } {
  const cat = categoriaSugerida(c, categorias, aprendido);
  // También en lo que entra: sin la cuenta, el cuadre no sabe a cuál sumárselo.
  const tarjeta = tarjetaDelAviso(c, cards);
  const traspaso = traspasoDelCorreo(c, cards);
  return {
    tipo: traspaso ? 'traspaso' : tipoDeMovimiento(c),
    borrador: {
      // Centavos a texto sin pasar por un decimal: '1250.00', no 1250.0000001.
      amount: `${Math.floor(c.centavos / 100)}.${String(c.centavos % 100).padStart(2, '0')}`,
      description: c.descripcion,
      date: c.fecha,
      category: cat?.categoria ?? '',
      subcategory: cat?.subcategoria ?? '',
      card_id: tarjeta?.id ?? '',
      hora: c.hora ?? '',
      source: 'ai',
      from_card_id: traspaso?.from_card_id ?? '',
      to_card_id: traspaso?.to_card_id ?? '',
      email_id: c.id,
    },
  };
}
