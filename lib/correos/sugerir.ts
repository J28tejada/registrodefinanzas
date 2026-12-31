/**
 * Lo que se le propone a la persona para cada aviso del correo: con qué
 * categoría, con qué tarjeta, y si ya parece anotado.
 *
 * Reusa la categorización de los estados de cuenta (`categoriaPara`): un aviso
 * de consumo es una compra con tarjeta con otro envoltorio, y lo aprendido de
 * un lado vale para el otro. Puro y compartido con el teléfono.
 */
import type { BorradorDeMovimiento, Card, Category, Transaction, TransactionType } from '../types';
import type { Aprendido, ClaseDeLinea } from '../extractos/tipos';
import { categoriaPara } from '../extractos/categorizar';
import { diasEntre } from '../tarjetas';
import { esSalida, type MovimientoDeCorreo, type TipoDeCorreo } from './leer';

export type EstadoDeCorreo = 'pendiente' | 'anotado' | 'descartado';

/** Un aviso guardado, tal como lo devuelve la base. */
export interface CorreoGuardado extends MovimientoDeCorreo {
  id: string;
  gmail_id: string;
  leido_por: 'regla' | 'ia';
  estado: EstadoDeCorreo;
  transaction_id: string | null;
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
 * ¿Este aviso se puede anotar sin preguntar? Lo leyó una regla (no la IA), no
 * es plata entre cuentas propias y está en pesos: el movimiento no guarda la
 * moneda. Si ya hay algo anotado igual se mira aparte, con `posibleRepetido`.
 */
export function seAnotaSolo(c: Pick<CorreoGuardado, 'leido_por' | 'propia' | 'moneda'>): boolean {
  return c.leido_por === 'regla' && !c.propia && c.moneda === 'DOP';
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
 * Lo que el formulario trae ya puesto al tocar "Anotar": el monto exacto del
 * banco, la fecha en que pasó, la descripción, la categoría sugerida y la
 * tarjeta por sus últimos 4. Se guarda con origen 'ai', el de lo que vino del
 * correo, que es como lo reconoce después la importación del estado de cuenta.
 */
export function borradorDelCorreo(
  c: CorreoGuardado,
  categorias: Category[],
  aprendido: Aprendido[],
  cards: Card[],
): { tipo: TransactionType; borrador: BorradorDeMovimiento } {
  const tipo = tipoDeMovimiento(c);
  const cat = categoriaSugerida(c, categorias, aprendido);
  const tarjeta = tipo === 'expense' ? tarjetaDelAviso(c, cards) : null;
  return {
    tipo,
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
    },
  };
}
