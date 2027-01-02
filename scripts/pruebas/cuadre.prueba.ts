/**
 * El cuadre: qué explica que una cuenta no dé. Todos los datos son inventados.
 *
 * El saldo en sí lo suma la base y se prueba allá (`npm run migraciones`,
 * scripts/pg/cuadre.prueba.sql). Acá, lo que se dice después.
 */
import { crear } from './aserciones';
import {
  aRevisado, borradorDeDiferencia, borradorDePista, cuentaQueMueve, cuentasDeTraspaso, desdeCuando, estadoDe, explicar,
  faltaLaCuenta, historialDe, inicioDelCuadre, marcarLasQueCuadran, mediosDeLaCuenta, nombreConDigitos, pideCuenta,
  type AvisoDelCuadre, type MovimientoDeCuenta, type Pista,
} from '@/lib/cuadre';
import { leerSaldos, leerTraspaso } from '@/lib/cuadre-campos';
import { leerCamposDeCiclo } from '@/lib/tarjetas-campos';
import type { Card, CardKind } from '@/lib/types';

const t = crear('cuadre');

const card = (id: string, kind: Card['kind'], account_id: string | null = null) => ({ id, kind, account_id });

// ── De qué cuenta sale ──────────────────────────────────────────────────────

t.igual('la débito gasta la de su cuenta', cuentaQueMueve(card('d', 'debit', 'c')), 'c');
t.igual('la débito sin unir no dice de dónde', cuentaQueMueve(card('d', 'debit')), null);
t.igual('"Transferencia" dice cómo, no de dónde', cuentaQueMueve(card('t', 'transfer')), null);
t.igual('banco, efectivo y crédito son ellas mismas',
  (['checking', 'savings', 'cash', 'credit'] as const).map(k => cuentaQueMueve(card('x', k))), ['x', 'x', 'x', 'x']);
t.igual('una cuenta con sus débitos', mediosDeLaCuenta('c', [card('c', 'checking'), card('d', 'debit', 'c'), card('e', 'debit', 'z')]), ['c', 'd']);
t.igual('el nombre con sus dígitos, sin repetirlos',
  [nombreConDigitos({ name: 'Ahorro', last4: '1111' }), nombreConDigitos({ name: 'Ahorro 1111', last4: '1111' }), nombreConDigitos({ name: 'Efectivo', last4: '' })],
  ['Ahorro ··1111', 'Ahorro 1111', 'Efectivo']);

// ── Las pistas ──────────────────────────────────────────────────────────────

let n = 0;
const mov = (d: Partial<MovimientoDeCuenta>): MovimientoDeCuenta => ({
  account_id: 'c', card_id: 'c', clase: 'movimiento', ref_id: `m${++n}`, fecha: '2026-03-10', hora: '12:00', hora_cierta: true,
  entra: false, centavos: 10000, descripcion: 'Algo', categoria: 'Otros', ledger_id: 'l', ...d,
});
const aviso = (d: Partial<AvisoDelCuadre>): AvisoDelCuadre => ({
  id: `a${++n}`, tipo: 'consumo', centavos: 10000, moneda: 'DOP', fecha: '2026-03-10', hora: '12:00', descripcion: 'Tienda',
  ultimos4: '1111', estado: 'pendiente', banco: 'popular', cargos: null, transaction_id: null, traspaso_id: null, card_payment_id: null, ...d,
});
const desde = { fecha: '2026-03-01', hora: '10:00' };
const hasta = { fecha: '2026-03-16', hora: '09:00' };
const buscar = (diferencia: number, movimientos: MovimientoDeCuenta[], avisos: AvisoDelCuadre[] = [], kind: Card['kind'] = 'checking') =>
  explicar({ cuenta: { id: 'c', kind, inicio: desde }, desde, hasta, diferencia, movimientos, avisos });
const corto = (ps: Pista[]) => ps.map(p => [p.clase, p.ref.id, p.efecto, p.cuadra]);

t.igual('si da igual no hay nada que explicar', buscar(0, [mov({ account_id: null })]), []);

{
  const suelto = mov({ account_id: null, card_id: null, centavos: 45000 });
  const otro = mov({ account_id: null, card_id: null, centavos: 7000 });
  const fuera = mov({ account_id: null, card_id: null, centavos: 45000, fecha: '2026-02-20' });
  t.igual('un gasto sin cuenta por justo lo que falta va primero y marcado',
    corto(buscar(-45000, [otro, suelto, fuera])), [['sin-cuenta', suelto.ref_id, -45000, true], ['sin-cuenta', otro.ref_id, -7000, false]]);
}
{
  const a = mov({ account_id: null, centavos: 10000 });
  const b = mov({ account_id: null, centavos: 20000 });
  const c = mov({ account_id: null, centavos: 99900 });
  const r = buscar(-30000, [a, b, c]);
  t.igual('dos que juntos dan la diferencia', r.filter(p => p.cuadra).map(p => p.ref.id).sort(), [a.ref_id, b.ref_id].sort());
}
t.igual('cuatro juntos no: cualquier número sale por casualidad',
  buscar(-40000, [1, 2, 3, 4].map(() => mov({ account_id: null, centavos: 10000 }))).filter(p => p.cuadra).length, 0);
{
  // En la de crédito el número que se compara es la deuda: lo que sale la sube.
  const r = buscar(25000, [mov({ account_id: null, centavos: 25000 })], [], 'credit');
  t.igual('en la de crédito una compra que falta sube lo que se debe', [r[0].efecto, r[0].cuadra], [25000, true]);
}

{
  const sinAnotar = aviso({ centavos: 33300, estado: 'descartado' });
  const aMano = aviso({ centavos: 12000, fecha: '2026-03-08' });
  const anotado = mov({ centavos: 5000 });
  const r = buscar(-33300, [mov({ centavos: 12000, fecha: '2026-03-09' }), anotado],
    [sinAnotar, aMano, aviso({ centavos: 5000, estado: 'anotado', transaction_id: anotado.ref_id })]);
  t.igual('el aviso que no se anotó; el que se anotó a mano no se repite', corto(r), [['aviso', sinAnotar.id, -33300, true]]);
}
{
  const uno = mov({ centavos: 8000 });
  const r = buscar(-8000, [uno], [aviso({ centavos: 8000 }), aviso({ centavos: 8000 })]);
  t.igual('dos avisos iguales y un solo movimiento: falta uno', r.filter(p => p.clase === 'aviso').length, 1);
}
{
  const tx = mov({ centavos: 130000 });
  const r = buscar(-500, [tx], [aviso({ moneda: 'USD', centavos: 2000, estado: 'anotado', transaction_id: tx.ref_id })]);
  t.igual('el consumo en dólares se señala, sin inventar cuánto', [r[0].clase, r[0].ref.id, r[0].dolares, r[0].centavos, r[0].efecto],
    ['dolares', tx.ref_id, 2000, 130000, null]);
}
{
  const tx = mov({ centavos: 75000 });
  const transferencia = { tipo: 'transferencia_enviada' as const, banco: 'banreservas' as const, estado: 'anotado' as const, centavos: 75000, transaction_id: tx.ref_id };
  t.igual('el impuesto que el aviso dijo y no está', corto(buscar(-113, [tx], [aviso({ ...transferencia, cargos: 113 })])).map(x => [x[0], x[2], x[3]]), [['cargo', -113, true]]);
  t.igual('si ya está anotado no se pide otra vez', buscar(-1, [tx, mov({ centavos: 113 })], [aviso({ ...transferencia, cargos: 113 })]), []);
  t.igual('si el aviso no lo dijo, se avisa sin monto', buscar(-113, [tx], [aviso({ ...transferencia, cargos: null })]).map(p => [p.clase, p.efecto]), [['cargo', null]]);
  t.igual('en cero no falta nada', buscar(-113, [tx], [aviso({ ...transferencia, cargos: 0 })]), []);
}
{
  const a = mov({ centavos: 4000, fecha: '2026-03-07' });
  const b = mov({ centavos: 4000, fecha: '2026-03-08' });
  t.igual('dos iguales en días seguidos: sobra uno', corto(buscar(4000, [a, b])), [['repetido', b.ref_id, 4000, true]]);
  t.igual('si el banco avisó los dos, pasaron los dos', buscar(4000, [a, b], [
    aviso({ estado: 'anotado', centavos: 4000, transaction_id: a.ref_id }), aviso({ estado: 'anotado', centavos: 4000, transaction_id: b.ref_id }),
  ]), []);
  t.igual('si avisó uno, sobra el otro', corto(buscar(4000, [a, b], [aviso({ estado: 'anotado', centavos: 4000, transaction_id: b.ref_id })])),
    [['repetido', a.ref_id, 4000, true]]);
  t.igual('uno que entra y otro que sale no son iguales', buscar(4000, [a, { ...b, entra: true }]), []);
}
{
  const alEmpezar = mov({ fecha: '2026-03-01', hora: null, hora_cierta: false, centavos: 6000 });
  const despues = mov({ fecha: '2026-03-16', hora: '20:00', hora_cierta: false, centavos: 9000 });
  const seguro = mov({ fecha: '2026-03-16', hora: '20:00', centavos: 9000 });
  t.igual('el del día del saldo inicial pudo estar ya adentro', corto(buscar(6000, [alEmpezar])), [['borde', alEmpezar.ref_id, 6000, true]]);
  t.igual('el que se anotó a la noche pudo pasar antes de mirar el saldo', corto(buscar(-9000, [despues])), [['borde', despues.ref_id, -9000, true]]);
  t.igual('con la hora del banco no hay duda', buscar(-9000, [seguro]), []);
}
{
  const p = (id: string, ref: string, efecto: number): Pista => ({
    clase: 'repetido', id, ref: { tipo: 'movimiento', id: ref }, titulo: '', fecha: '', hora: null, entra: false, centavos: 1, dolares: null, efecto, cuadra: false,
  });
  t.igual('el mismo movimiento por dos motivos no se suma dos veces',
    marcarLasQueCuadran([p('a', 'x', 50), p('b', 'x', 50)], 100).some(x => x.cuadra), false);
}

// ── Contra lo que dijo el banco ─────────────────────────────────────────────

const guardado = (fecha: string, saldo: number, app: number | null, card_id = 'c') =>
  ({ card_id, fecha, hora: '09:00', saldo, saldo_app: app, nota: '', app });
t.igual('la diferencia, al centavo', aRevisado(guardado('2026-03-16', 100.1, 100.3)).diferencia, -20);
t.igual('sin saldo inicial no hay diferencia', aRevisado(guardado('2026-03-16', 100.1, null)).diferencia, null);
{
  const ultimo = aRevisado(guardado('2026-04-16', 10, 20));
  const mal = aRevisado(guardado('2026-04-01', 10, 20));
  const bien = aRevisado(guardado('2026-03-16', 10, 10));
  t.igual('se busca desde la última vez que dio bien', desdeCuando(desde, [ultimo, mal, bien]), { fecha: '2026-03-16', hora: '09:00' });
  t.igual('si nunca dio bien, desde el saldo inicial', desdeCuando(desde, [ultimo, mal]), desde);
  t.igual('el último no cuenta como punto de partida de sí mismo', desdeCuando(desde, [bien]), desde);
  t.igual('los estados', [estadoDe(null, null), estadoDe(desde, null), estadoDe(desde, bien), estadoDe(desde, mal)],
    ['sin-inicio', 'sin-revisar', 'cuadra', 'no-cuadra']);
}
{
  const cards = [
    { id: 'c', name: 'Corriente', last4: '1111', color: 'blue' as const }, { id: 'e', name: 'Efectivo', last4: '', color: 'green' as const },
  ];
  const h = historialDe([guardado('2026-03-01', 5, 5, 'e'), guardado('2026-03-16', 10, 9), guardado('2026-03-01', 7, 7), guardado('2026-03-01', 7, 7, 'borrada')], cards);
  t.igual('un renglón por día, en el orden de la Billetera',
    h.map(d => [d.fecha, d.renglones.map(r => [r.name, r.diferencia])]),
    [['2026-03-16', [['Corriente ··1111', 100]]], ['2026-03-01', [['Corriente ··1111', 0], ['Efectivo', 0]]]]);
}

// ── Qué cuenta se mueve y a cuál le falta ───────────────────────────────────

{
  const c = (id: string, kind: CardKind, mas: Partial<Card> = {}) => (
    { id, name: id, kind, last4: '', account_id: null, archived: false, opening_date: null, ...mas } as Card);
  const cc = c('cc', 'checking', { opening_date: '2026-03-10' });
  const unida = c('unida', 'debit', { account_id: 'cc' });
  const suelta = c('suelta', 'debit');
  const transf = c('transf', 'transfer');
  const efectivo = c('ef', 'cash', { opening_date: '2026-03-05' });
  const vieja = c('vieja', 'savings', { opening_date: '2026-01-01', archived: true });
  const todas = [cc, unida, suelta, transf, efectivo, vieja];

  t.igual('la cuenta se mueve con lo suyo y lo de sus débitos', mediosDeLaCuenta('cc', todas), ['cc', 'unida']);
  t.igual('entre qué se traspasa: la débito unida es su cuenta', cuentasDeTraspaso([cc, unida, suelta, transf, efectivo]).map(x => x.id), ['cc', 'suelta', 'ef']);
  t.igual('la que ya venía puesta no desaparece', cuentasDeTraspaso([cc, unida], 'unida').map(x => x.id), ['cc', 'unida']);

  const inicio = inicioDelCuadre(todas);
  t.igual('se lleva desde el primer saldo inicial de una cuenta en uso', inicio, { desde: '2026-03-05', noDicen: ['suelta', 'transf'] });
  t.igual('sin saldos iniciales no se lleva', inicioDelCuadre([suelta, transf]).desde, null);
  const tx = (card_id: string | null, date = '2026-03-12', author_id = 'yo') => faltaLaCuenta({ card_id, date, author_id }, inicio, 'yo');
  t.igual('le falta la cuenta: sin medio, con una débito suelta, con "transferencia"', [tx(null), tx('suelta'), tx('transf')], [true, true, true]);
  t.igual('no le falta: con cuenta, con débito unida, de antes, de otra persona',
    [tx('cc'), tx('unida'), tx(null, '2026-03-04'), tx(null, '2026-03-12', 'otra')], [false, false, false, false]);
  t.igual('el formulario avisa desde ese día', [pideCuenta([cc, efectivo], '2026-03-05'), pideCuenta([cc], '2026-03-10')], [true, true]);
  t.igual('y antes no', pideCuenta([cc], '2026-03-09'), false);
}

// ── Anotar lo que falta ─────────────────────────────────────────────────────

{
  const ultimo = aRevisado(guardado('2026-03-16', 100.05, 120.1));
  const falta = borradorDeDiferencia({ id: 'c', kind: 'checking', ultimo }, 'Diferencia');
  t.igual('hay menos en el banco: un gasto, con la hora del cuadre', [falta?.tipo, falta?.borrador],
    ['expense', { amount: '20.05', description: 'Diferencia', card_id: 'c', date: '2026-03-16', hora: '09:00' }]);
  t.igual('en una de crédito, menos deuda es un ingreso', borradorDeDiferencia({ id: 'c', kind: 'credit', ultimo }, 'x')?.tipo, 'income');
  t.igual('si da justo no hay nada que anotar',
    borradorDeDiferencia({ id: 'c', kind: 'checking', ultimo: aRevisado(guardado('2026-03-16', 5, 5)) }, 'x'), null);

  const pista: Pista = {
    clase: 'aviso', id: 'p', ref: { tipo: 'aviso', id: 'a1' }, titulo: 'Farmacia', fecha: '2026-03-12', hora: '18:20',
    entra: false, centavos: 8205, dolares: null, efecto: -8205, cuadra: false, avisoPendiente: true,
  };
  const b = borradorDePista(pista, 'c', 'Impuesto');
  t.igual('el aviso que falta abre un gasto con todo puesto', [b.tipo, b.borrador.amount, b.borrador.card_id, b.borrador.email_id], ['expense', '82.05', 'c', 'a1']);
  t.igual('su impuesto no confirma el aviso', borradorDePista({ ...pista, clase: 'cargo', avisoPendiente: undefined }, 'c', 'Impuesto').borrador,
    { amount: '82.05', description: 'Impuesto', date: '2026-03-12', hora: '18:20', card_id: 'c', source: 'ai', from_card_id: 'c', to_card_id: '', email_id: undefined });
}

// ── Lo que entra ────────────────────────────────────────────────────────────

const A = '10000000-0000-4000-8000-00000000000a';
const B = '10000000-0000-4000-8000-00000000000b';
const saldos = (b: Record<string, unknown>) => leerSaldos({ fecha: '2026-03-16', hora: '08:50', saldos: [{ card_id: A, saldo: '100.50' }], ...b }, '2026-03-16');
t.igual('saldos: se leen al centavo', saldos({}), { ok: true, pedido: { fecha: '2026-03-16', hora: '08:50', nota: '', saldos: [{ card_id: A, saldo: 100.5 }] } });
t.cierto('saldos: negativo vale (saldo a favor)', saldos({ saldos: [{ card_id: A, saldo: -5 }] }).ok);
t.cierto('saldos: cero vale', saldos({ saldos: [{ card_id: A, saldo: 0 }] }).ok);
t.igual('saldos: lo que no vale', [
  saldos({ fecha: '2026-03-17' }), saldos({ fecha: '2026-02-30' }), saldos({ hora: '25:00' }), saldos({ saldos: [] }),
  saldos({ saldos: [{ card_id: A, saldo: '' }] }), saldos({ saldos: [{ card_id: 'x', saldo: 1 }] }),
  saldos({ saldos: [{ card_id: A, saldo: 1 }, { card_id: A, saldo: 2 }] }),
].map(r => r.ok), [false, false, false, false, false, false, false]);

const pase = (b: Record<string, unknown>) => leerTraspaso({ from_card_id: A, to_card_id: B, amount: 50, date: '2026-03-16', ...b });
t.igual('traspaso: lo mínimo', pase({}), {
  ok: true, pedido: { from_card_id: A, to_card_id: B, amount: 50, date: '2026-03-16', hora: null, notes: '', source: 'manual' },
});
t.igual('traspaso: lo que no vale', [
  pase({ from_card_id: '' }), pase({ to_card_id: null }), pase({ to_card_id: A }), pase({ amount: 0 }), pase({ amount: -1 }), pase({ date: '16/03' }),
  pase({ previo: { clase: 'gasto', id: A } }), pase({ transaction_id: 'x' }),
].map(r => r.ok), [false, false, false, false, false, false, false, false]);

t.igual('la hora del saldo inicial', leerCamposDeCiclo({ opening_time: '08:50' }), { ok: true, campos: { opening_time: '08:50' } });
t.igual('vaciarla la quita', leerCamposDeCiclo({ opening_time: '' }), { ok: true, campos: { opening_time: null } });
t.cierto('una hora que no existe no pasa', !leerCamposDeCiclo({ opening_time: '24:10' }).ok);
t.cierto('la cuenta de una débito tiene que ser un id', !leerCamposDeCiclo({ account_id: 'la corriente' }).ok);

t.resumen();
