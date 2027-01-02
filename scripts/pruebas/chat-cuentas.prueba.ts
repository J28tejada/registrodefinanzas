/**
 * El chat y de qué cuenta salió cada monto. Nada pasa por el modelo: es la parte
 * que decide si hay que preguntar, entiende la respuesta y arma lo que se anota.
 */
import { crear } from './aserciones';
import { declaraciones } from '@/lib/chat/agent';
import { faltaPreguntar, resumirPendiente } from '@/lib/chat/pending';
import {
  cuentasParaTraspasar, elegirMedio, llevaElEfectivo, medioPropuesto, mediosParaElegir, necesitaMedio, responderMedio,
} from '@/lib/chat/medios';
import type { Contexto, MovimientoPropuesto, PendingPayload } from '@/lib/chat/types';
import type { Card } from '@/lib/types';
import { makeFormatters } from '@/lib/format';

const t = crear('chat-cuentas');

// Cuentas inventadas.
const card = (c: Partial<Card> & Pick<Card, 'id' | 'name' | 'kind'>): Card => ({
  user_id: 'u', last4: '', color: 'slate', archived: false, created_at: '',
  limit_amount: null, statement_day: null, due_day: null, opening_balance: 0, opening_date: null,
  opening_time: null, account_id: null, alerts: false, ...c,
} as unknown as Card);

const corriente = card({ id: 'cc', name: 'Corriente Luna', kind: 'checking', last4: '1111', opening_date: '2030-01-10' });
const debito = card({ id: 'db', name: 'Visa Luna débito', kind: 'debit', last4: '2222', account_id: 'cc' });
const ahorro = card({ id: 'ah', name: 'Ahorro Sol', kind: 'savings', last4: '3333', opening_date: '2030-01-10' });
const credito = card({ id: 'cr', name: 'Sol Oro', kind: 'credit', last4: '4444' });
const efectivo = card({ id: 'ef', name: 'Efectivo', kind: 'cash', opening_date: '2030-01-10' });
const transferencia = card({ id: 'tr', name: 'Transferencia', kind: 'transfer' });
const todas = [corriente, debito, ahorro, credito, efectivo, transferencia];
const medios = mediosParaElegir(todas);

// ─── Cuáles se ofrecen ───
t.igual('"Transferencia" no dice de qué cuenta salió', medios.map(c => c.id), ['cc', 'db', 'ah', 'cr', 'ef']);

// ─── Entender cuál dijo ───
const cual = (texto: string) => elegirMedio(texto, medios)?.id ?? null;
t.igual('por el número de la lista', cual('3'), 'ah');
t.igual('un número fuera de la lista no', cual('9'), null);
t.igual('por el nombre, sin tildes', cual('visa luna debito'), 'db');
t.igual('en efectivo', cual('en efectivo'), 'ef');
t.igual('con relleno adelante', cual('con la tarjeta de ahorro'), 'ah');
t.igual('por los últimos cuatro', cual('la 3333'), 'ah');
t.igual('el banco, cuando corriente y débito son la misma plata', cual('luna'), 'cc');
t.igual('el banco, cuando son dos platas distintas, no se adivina', cual('del sol'), null);
t.igual('"tarjeta" sola no dice cuál', cual('tarjeta'), null);
t.igual('otro gasto no es una respuesta', cual('gasté 300 en efectivo'), null);
t.igual('un sí no es una cuenta', cual('sí'), null);

// ─── Cuándo se pregunta ───
t.igual('la que dijo queda puesta',
  medioPropuesto('Ahorro Sol ··3333', null, '2030-01-12', todas), { medio: { id: 'ah', nombre: 'Ahorro Sol ··3333' }, falta_medio: false });
t.igual('"efectivo" como forma de pago alcanza', medioPropuesto(undefined, 'efectivo', '2030-01-12', todas).medio?.id, 'ef');
t.igual('sin decirla y ya llevando el cuadre, se pregunta', medioPropuesto(undefined, 'tarjeta', '2030-01-12', todas), { medio: null, falta_medio: true });
t.igual('de antes del saldo inicial no se pregunta', medioPropuesto(undefined, null, '2030-01-09', todas).falta_medio, false);
t.igual('quien no lleva el cuadre no es molestado',
  medioPropuesto(undefined, null, '2030-01-12', todas.map(c => ({ ...c, opening_date: null }))).falta_medio, false);

// ─── La pregunta y su respuesta ───
const mov = (m: Partial<MovimientoPropuesto>): MovimientoPropuesto => ({
  tipo: 'gasto', monto: 150, descripcion: 'Café', categoria: 'Comida', fecha: '2030-01-12', metodo_pago: null,
  cantidad: 1, agrupar: true, receipt_url: null, medio: null, falta_medio: true, ...m,
});
const fmt = makeFormatters({ currency: 'DOP', timezone: 'America/Santo_Domingo', locale: 'es-DO' } as Parameters<typeof makeFormatters>[0]);
const ctx = { fmt, cards: todas } as unknown as Contexto;
const payload: PendingPayload = {
  movimientos: [mov({}), mov({ descripcion: 'Pan', medio: { id: 'ef', nombre: 'Efectivo' }, falta_medio: false })], traspasos: [],
};
const resumen = resumirPendiente(payload, ctx);
t.cierto('pregunta de qué cuenta salió', resumen.includes('¿De qué cuenta salió?'));
t.cierto('con las cuentas numeradas', resumen.includes('1. Corriente Luna ··1111') && resumen.includes('5. Efectivo'));
t.cierto('un ingreso pregunta a dónde entró',
  resumirPendiente({ movimientos: [mov({ tipo: 'ingreso' })] }, ctx).includes('¿A qué cuenta entró?'));
t.cierto('no se contesta con un sí', faltaPreguntar(payload));

const respondida = responderMedio('la 3333', payload, todas);
t.igual('la respuesta va al que faltaba y no pisa al otro', respondida?.movimientos.map(m => m.medio?.id), ['ah', 'ef']);
t.cierto('y ya no falta nada', !!respondida && !faltaPreguntar(respondida));
t.cierto('el resumen dice la cuenta', !!respondida && resumirPendiente(respondida, ctx).includes('Ahorro Sol ··3333'));
const noSabe = responderMedio('No sé', payload, todas);
t.igual('"no sé" lo anota sin cuenta', noSabe?.movimientos.map(m => m.medio?.id ?? null), [null, 'ef']);
t.cierto('sin volver a preguntar', !!noSabe && !necesitaMedio(noSabe.movimientos));
t.igual('una corrección sigue al modelo', responderMedio('sí pero eran 300', payload, todas), null);

const conUnidades = resumirPendiente({ movimientos: [mov({ cantidad: 3, agrupar: null })] }, ctx);
t.cierto('una pregunta por vez: primero juntos o separados',
  conUnidades.includes('separados / juntos') && !conUnidades.includes('¿De qué cuenta'));

// ─── Traspasos ───
t.igual('la débito unida no se ofrece: es su cuenta', cuentasParaTraspasar(todas).map(c => c.id), ['cc', 'ah', 'cr', 'ef']);
t.igual('con una sola cuenta no hay entre qué pasar', cuentasParaTraspasar([efectivo]), []);
t.cierto('lleva el efectivo si le puso saldo inicial', llevaElEfectivo(todas));
t.cierto('si no, el retiro le sigue siendo un gasto', !llevaElEfectivo([corriente, { ...efectivo, opening_date: null }]));
t.cierto('el traspaso se resume con sus dos puntas', resumirPendiente({
  movimientos: [],
  traspasos: [{ de: { id: 'cc', nombre: 'Corriente Luna' }, a: { id: 'ef', nombre: 'Efectivo' }, monto: 2000, fecha: '2030-01-12', nota: '' }],
}, ctx).includes('de Corriente Luna a Efectivo'));

// ─── Lo que se le declara al modelo ───
const herramientas = (cards: Card[]) => declaraciones(['Comida'], cards);
const campos = (cards: Card[]) => (herramientas(cards).find(d => d.name === 'registrar_movimiento')
  ?.parameters as unknown as { properties: Record<string, { enum?: string[]; description?: string }> }).properties;
t.igual('sin Billetera no se declara la cuenta: un enum vacío tira la petición', 'cuenta' in campos([]), false);
t.igual('con Billetera, una por medio', campos(todas).cuenta.enum?.length, 5);
t.igual('el traspaso se ofrece con dos cuentas', herramientas(todas).some(d => d.name === 'registrar_traspaso'), true);
t.igual('y no sin ellas', herramientas([efectivo]).some(d => d.name === 'registrar_traspaso'), false);
t.cierto('con el efectivo llevado, el retiro deja de ser "por asignar"', !campos(todas).categoria.description?.includes('cajero'));
t.cierto('sin llevarlo, lo sigue siendo', !!campos([corriente]).categoria.description?.includes('cajero'));

t.resumen('el chat sabe de qué cuenta salió cada monto, o lo pregunta');
