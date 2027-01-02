/**
 * El lector de avisos de los bancos por correo.
 *
 * Los avisos de abajo son INVENTADOS: nombres, montos, comercios y números de
 * cuenta. El repo es público. Lo que sí se copió de los reales es el molde
 * (dónde va cada cosa, cómo se parte en renglones), que es de lo que depende
 * el lector.
 */
import { crear } from './aserciones';
import { aTexto, aplanar, esSalida, horaDelCorreo, horaEn, leerCorreo, leerMonto, type CorreoCrudo } from '@/lib/correos/leer';
import {
  borradorDelCorreo, posibleRepetido, seAnotaSolo, traspasoDelCorreo, traspasoYaAnotado, type CorreoGuardado,
} from '@/lib/correos/sugerir';
import { leerCambioDeCorreo } from '@/lib/correos-campos';
import type { Card, Category, Traspaso } from '@/lib/types';

const t = crear('correos');

const popularConsumo = (monto: string, comercio: string, estatus = 'Aprobada'): CorreoCrudo => ({
  de: 'notificaciones@popularenlinea.com',
  asunto: 'Notificación de Consumo',
  recibido: '2026-03-15T02:04:14Z',
  texto: `<https://www.popularenlinea.com/logo.png>

Estimado (a)

Gracias por utilizar su Tarjeta Visa Débito Clásica, terminada en 4321.

A continuación detalle de la transacción:

Monto \tMoneda \tFecha \tComercio \tEstatus \t
${monto}\t Peso dominicano\t 14/03/2026 \t${comercio}
${estatus}\t

En caso de requerir mayor información, puede comunicarse con nosotros
llamando al 809­-000­-0000.`,
});

// ── Montos y texto ──────────────────────────────────────────────────────────

t.igual('monto con miles', leerMonto('RD$ 7,315.38'), { centavos: 731538, moneda: 'DOP' });
t.igual('monto DOP', leerMonto('DOP 500.00'), { centavos: 50000, moneda: 'DOP' });
t.igual('monto en dólares', leerMonto('US$12.50'), { centavos: 1250, moneda: 'USD' });
t.igual('monto sin coma de miles', leerMonto('RD$ 8800.00'), { centavos: 880000, moneda: 'DOP' });
t.igual('una referencia no es plata', leerMonto('Número 243771848105'), null);
t.igual('el HTML se hace texto por celdas', aplanar(aTexto('<table><tr><td>Monto:</td><td>DOP&nbsp;500.00</td></tr></table>')), 'Monto: DOP 500.00');
t.igual('hora: a. m. y p. m., con y sin puntos', [horaEn('11:02 AM'), horaEn('2:37 P. M.'), horaEn('12:15 AM'), horaEn('12:15 PM')], ['11:02', '14:37', '00:15', '12:15']);
t.igual('hora: en 24 horas y con segundos', [horaEn('14:05'), horaEn('08:26:59 PM')], ['14:05', '20:26']);
t.igual('hora: lo que no es una hora no se inventa', [horaEn('Ref. 2026'), horaEn('13:05 PM'), horaEn('25:00')], [null, null, null]);
t.igual('hora del correo: UTC−4, el mismo día', horaDelCorreo('2026-03-15T02:04:14Z', '2026-03-14'), '22:04');
t.igual('hora del correo: si llegó otro día, no se sabe', horaDelCorreo('2026-03-16T15:00:00Z', '2026-03-14'), null);
t.igual('sin el guion invisible de los teléfonos', aplanar('809­-544'), '809-544');

// ── Popular ─────────────────────────────────────────────────────────────────

{
  const r = leerCorreo(popularConsumo('RD$1,250.00', 'SUPERMERCADO LUNA SD'));
  t.cierto('consumo del Popular se lee', r.ok);
  if (r.ok) {
    t.igual('consumo: tipo, monto, fecha', [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha], ['consumo', 125000, '2026-03-14']);
    t.igual('consumo del Popular: sin hora en el aviso, la de llegada del correo', r.movimiento.hora, '22:04');
    t.igual('consumo: tarjeta', r.movimiento.ultimos4, '4321');
    t.igual('consumo: comercio limpio', r.movimiento.comercio, 'Supermercado Luna Sd');
    t.igual('consumo: clave para aprender', r.movimiento.matchKey, 'supermercado luna');
    t.cierto('consumo: es salida', esSalida(r.movimiento.tipo));
  }
}
t.igual('una compra declinada no se anota',
  leerCorreo(popularConsumo('RD$90.00', 'TIENDA SOL', 'Declinada')), { ok: false, motivo: 'no-aprobada' });

{
  const r = leerCorreo({
    ...popularConsumo('RD$500.00', 'BANCO POPULAR\nOFICINA CENTRO'),
    asunto: 'Notificación de Retiro',
    texto: popularConsumo('RD$500.00', 'BANCO POPULAR\nOFICINA CENTRO').texto.replace('Comercio', 'Cajero Automatico'),
  });
  t.cierto('retiro del Popular se lee', r.ok);
  if (r.ok) t.igual('retiro: tipo y monto', [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.matchKey], ['retiro', 50000, 'retiro']);
}

{
  const r = leerCorreo({
    de: 'notificaciones@popularenlinea.com', asunto: 'Depósito por ATM', recibido: '2026-03-14T01:58:35Z',
    texto: `| *Estimado (a) PEREZ GOMEZ ANA * A continuación, le informamos el detalle del depósito recibido en su cuenta terminada en *9876 *. |
| Monto | Fecha | Canal |
|---|---|---|
| RD 3,000.00 | 20260313 | BANCO POPULAR OFICINA CENTRO |
|---|---|---|
En caso de requerir mayor información o no reconocer la transacción, puede comunicarse con nosotros.`,
  });
  t.cierto('depósito del Popular se lee', r.ok);
  if (r.ok) t.igual('depósito: tipo, monto, fecha, cuenta',
    [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha, r.movimiento.ultimos4], ['deposito', 300000, '2026-03-13', '9876']);
  if (r.ok) t.igual('depósito del Popular: el correo llegó a las 9:58 p. m. del mismo día', r.movimiento.hora, '21:58');
}

t.igual('la publicidad del banco no es un movimiento', leerCorreo({
  de: 'popularteinforma@popularenlinea.com', asunto: '¡Ganá en tu cuenta! - Publicidad', recibido: '2026-03-14T00:00:00Z', texto: 'RD$10,000.00',
}), { ok: false, motivo: 'publicidad' });

t.igual('otro remitente no se lee con reglas', leerCorreo({
  de: 'avisos@otrobanco.example', asunto: 'Consumo', recibido: '2026-03-14T00:00:00Z', texto: 'RD$10.00',
}), { ok: false, motivo: 'no-es-banco' });

// ── Banreservas ─────────────────────────────────────────────────────────────

{
  const r = leerCorreo({
    de: 'notificaciones@banreservas.com', asunto: 'Comprobante de transferencia a terceros', recibido: '2026-03-14T15:02:12Z',
    texto: ` Comprobante de Pago - Banreservas
| ¡Transacción realizada! |
| Te notificamos que la siguiente transacción fue realizada desde tu App Banreservas: |
| Monto: |
| DOP 750.00 |
| almuerzo del viernes |
| | Transacción: |
| Transferencia a Tercero |
| | Origen: |
| ANA PEREZ GOMEZ, Cuenta de ahorro DOP ** - 1111 |
| | Destino: |
| SR CARLOS RUIZ DIAZ, Cuenta de ahorro DOP ** - 2222 |
| | Fecha de transacción: |
| 14 de Marzo de 2026 - 11:02 AM |
| | Impuestos: |
| DOP 1.13 |
| | Número de transacción: |
| 900000000001 |`,
  });
  t.cierto('transferencia enviada de Banreservas se lee', r.ok);
  if (r.ok) {
    t.igual('transferencia: tipo, monto, fecha', [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha], ['transferencia_enviada', 75000, '2026-03-14']);
    t.igual('transferencia: la hora del aviso', r.movimiento.hora, '11:02');
    t.igual('transferencia: la nota es la descripción', r.movimiento.descripcion, 'almuerzo del viernes');
    t.igual('transferencia: a quién, corto', r.movimiento.comercio, 'Carlos R.');
    t.igual('transferencia: cuenta propia y clave del destino', [r.movimiento.ultimos4, r.movimiento.matchKey], ['1111', 'a:2222']);
    t.igual('transferencia: el impuesto que cobró el banco', r.movimiento.cargos, 113);
    t.cierto('transferencia a otra persona: no es entre sus cuentas', !r.movimiento.propia);
  }
}

{
  // Entre cuentas de la misma persona, a otro banco. El impuesto cambia según
  // cómo llegue: con monto, en cero, o con el molde del banco sin llenar.
  const propia = (impuestos: string, destino = 'SRA ANA PÉREZ GOMEZ') => leerCorreo({
    de: 'notificaciones@banreservas.com', asunto: 'Comprobante de transferencia', recibido: '2026-03-14T15:02:12Z',
    texto: `| Monto: | DOP 5,000.00 | | Transacción: | Transferencia a otros bancos | | Origen: | ANA PEREZ GOMEZ, CuentaAhorro DOP ** - 1111 |
| Destino: | ${destino}, CuentaCorriente DOP ** - 9876 | | Fecha de transacción: | 14 de Marzo de 2026 - 11:02 AM | | Impuestos: | ${impuestos} | | Número de transacción: | 900000000009 |`,
  });
  const r = propia('DOP 10.00');
  t.cierto('transferencia entre cuentas propias se lee', r.ok);
  if (r.ok) {
    t.igual('entre cuentas propias: se nota por los dos nombres, aun con título y tilde',
      [r.movimiento.propia, r.movimiento.descripcion, r.movimiento.matchKey, r.movimiento.cargos],
      [true, 'Transferencia entre tus cuentas', 'a:9876', 1000]);
  }
  const cero = propia('DOP 0.00');
  t.igual('impuesto en cero es cero', cero.ok && cero.movimiento.cargos, 0);
  const vacio = propia('#tax#');
  t.igual('el molde sin llenar no es cero: no se sabe', vacio.ok && vacio.movimiento.cargos, null);
  const unNombre = propia('DOP 0.00', 'ANA');
  t.cierto('con un nombre suelto no alcanza para decir que es la misma persona', unNombre.ok && !unNombre.movimiento.propia);
}

{
  const r = leerCorreo({
    de: 'NotificacionesTuBancoApp@banreservas.com', asunto: 'Recibo de la transacción', recibido: '2026-03-09T00:26:35Z',
    texto: `| Estimado Cliente Le notificamos que se realizó la siguiente transacción en TuB@nco Banreservas: |
| Transacción: | Retiro TuEfectivo |
| Origen: | Cuenta de ahorro *1111 |
| Destino: | Tel. móvil: 8090000000 |
| Monto: | DOP 2,000.00 |
| Comisión: | |
| Impuestos: | |
| Fecha/Hora: | 08 de Marzo 2026 - 08:26 PM |
| Numero de referencia: | 900000000002 |`,
  });
  t.cierto('retiro sin tarjeta de Banreservas se lee', r.ok);
  if (r.ok) t.igual('retiro TuEfectivo', [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha, r.movimiento.ultimos4], ['retiro', 200000, '2026-03-08', '1111']);
  if (r.ok) t.igual('retiro TuEfectivo: la hora del aviso, en 24 horas', r.movimiento.hora, '20:26');
}

{
  // El mismo aviso como llega de verdad al servidor: HTML, una celda por etiqueta
  // y otra por valor, con filas escondidas que quedan vacías.
  const fila = (etiqueta: string, valor: string, oculta = false) =>
    `<tr${oculta ? ' style="display:none;"' : ''}>\r\n<td class="ic-form-label">${etiqueta}: </td>\r\n<td class="ic-form-data">${valor} </td>\r\n</tr>`;
  const html = `<html><head><style>.x{color:red}</style></head><body><table><tr><td class="title_main">Estimado Cliente <br>
Le notificamos que se realiz&oacute; la siguiente transacci&oacute;n: </td></tr><tr><td><table><tbody>
${fila('Transacción', 'Retiro TuEfectivo')}${fila('Origen', 'Cuenta de ahorro *1111')}${fila('Destino', 'Tel. móvil: 8090000000')}
${fila('Monto', 'DOP 1,000.00')}${fila('Comisión', '', true)}${fila('Impuestos', '', true)}
${fila('Fecha/Hora', '02 de Marzo 2026 - 08:26 PM')}${fila('Numero de referencia', '900000000003')}
</tbody></table></td></tr></table></body></html>`;
  const r = leerCorreo({
    de: 'NotificacionesTuBancoApp@banreservas.com', asunto: 'Recibo de la transacción', recibido: '2026-03-03T00:26:35Z',
    texto: aTexto(html),
  });
  t.cierto('el aviso en HTML se lee igual', r.ok);
  if (r.ok) t.igual('HTML: tipo, monto, fecha, cuenta', [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha, r.movimiento.ultimos4], ['retiro', 100000, '2026-03-02', '1111']);
}

{
  const r = leerCorreo({
    de: 'notificaciones@banreservas.com', asunto: 'Notificación - Dep de ahorros sin libreta', recibido: '2026-03-30T18:39:59Z',
    texto: `| ¡Transacción realizada! |
| Te notificamos que la siguiente transacción fue realizada desde una oficina comercial: |
| Monto: |
| DOP 4,500.00 |
| Valores recibidos en: |
| Efectivo | DOP 4,500.00 |
| Deposito a cuenta |
| Transacción: |
| 021N - Dep de ahorros sin libreta |
| Depositante: |
| LUISA MARTE CRUZ - ID ***0000 |
| Destino: |
| SR ANA PEREZ, DOP - ***1111 |
| Fecha de transacción: |
| 30 DE MARZO DEL 2026 - 2:37 P. M. |`,
  });
  t.cierto('depósito de Banreservas se lee', r.ok);
  if (r.ok) t.igual('depósito: de quién y cuándo',
    [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha, r.movimiento.comercio, r.movimiento.ultimos4],
    ['deposito', 450000, '2026-03-30', 'Luisa M.', '1111']);
  if (r.ok) t.igual('depósito de Banreservas: "2:37 P. M." es 14:37', r.movimiento.hora, '14:37');
}

{
  const r = leerCorreo({
    de: 'notificaciones@banreservas.com', asunto: 'Notificaciones Banreservas', recibido: '2026-03-04T18:31:36Z',
    texto: ` Transferencia LBTR Recibida - Banreservas
| Transferencia Recibida |
| Te notificamos que la siguiente transferencia fue recibida: |
| Monto: |
| RD$ 1,800.00 |
| | Transacción: |
| Pago al instante BCRD |
| | Origen: |
| PEDRO SOTO LARA |
| | Banco Origen: |
| BANCO EJEMPLO |
| | Destino: |
| Cuenta de Ahorros •••• 1111 |
| | Fecha: |
| 04/03/2026 02:31 PM |`,
  });
  t.cierto('transferencia recibida de Banreservas se lee', r.ok);
  if (r.ok) t.igual('recibida: de quién, cuánto, cuándo',
    [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.fecha, r.movimiento.comercio, r.movimiento.ultimos4],
    ['transferencia_recibida', 180000, '2026-03-04', 'Pedro S.', '1111']);
  if (r.ok) t.igual('recibida: la hora del aviso', r.movimiento.hora, '14:31');
}

// ── Qik ─────────────────────────────────────────────────────────────────────

{
  const r = leerCorreo({
    de: 'notificaciones@qik.do', asunto: ' Usaste tu tarjeta de crédito Qik ', recibido: '2026-03-09T00:32:39Z',
    texto: `| *¡Hola ANA PEREZ GOMEZ!* |
| Tarjeta 53*************7777 |
| | Se hizo una transacción de *RD$ 2,315.40* en *FARMACIA ESTRELLA* con tu tarjeta crédito Qik que termina en *53*************7777* | |
| Localidad | *FARMACIA ESTRELLA* |
| Fecha y hora | *03-08-2026 08:31 PM (AST)* |
| Monto | *RD$ 2,315.40* |
| Balance Disponible | *RD$ 1,000.00* |`,
  });
  t.cierto('consumo de Qik se lee', r.ok);
  if (r.ok) {
    t.igual('Qik: tipo, monto, comercio, tarjeta',
      [r.movimiento.tipo, r.movimiento.centavos, r.movimiento.comercio, r.movimiento.ultimos4], ['consumo', 231540, 'Farmacia Estrella', '7777']);
    // 03-08-2026 llegado el 9 de marzo es el 8 de marzo (mes-día), no el 3 de agosto.
    t.igual('Qik: la fecha mes-día se desempata con la llegada', r.movimiento.fecha, '2026-03-08');
    t.igual('Qik: la hora del aviso, sin el (AST)', r.movimiento.hora, '20:31');
  }
}

{
  const toke = (de: string) => leerCorreo({
    de: 'no-reply-qik@qik.com.do', asunto: '💵 Te han enviado un Toke', recibido: '2026-03-08T03:26:41Z',
    texto: ` # ¡Hola, Ana!
Has recibido *RD$ 1,500.00* por parte de *${de}* en tu Cuenta en pesos *5555.
| Fecha | *7 de mar. 2026* |
| Realizado por | *${de}* |
| Monto | *RD$ 1,500.00* |`,
  });
  const propio = toke('Ana Perez Gomez');
  t.cierto('Toke de Qik se lee', propio.ok);
  if (propio.ok) {
    t.igual('Toke: recibido, fecha, cuenta', [propio.movimiento.tipo, propio.movimiento.centavos, propio.movimiento.fecha, propio.movimiento.ultimos4],
      ['transferencia_recibida', 150000, '2026-03-07', '5555']);
    t.cierto('Toke de la misma persona: entre sus cuentas', propio.movimiento.propia);
  }
  const ajeno = toke('Carlos Ruiz');
  t.cierto('Toke de otra persona: no es entre sus cuentas', ajeno.ok && !ajeno.movimiento.propia);
}

t.igual('un Toke Activo es aviso de servicio, no plata', leerCorreo({
  de: 'no-reply-qik@qik.com.do', asunto: '¡Ya tienes Toke Activo en Qik!', recibido: '2026-03-08T00:00:00Z', texto: 'Listo',
}).ok, false);

t.igual('un molde que no se conoce no se adivina', leerCorreo({
  de: 'notificaciones@banreservas.com', asunto: 'Algo nuevo', recibido: '2026-03-08T00:00:00Z', texto: 'Hola, cambió algo.',
}), { ok: false, motivo: 'no-entendido' });

// ── Lo que se sugiere ───────────────────────────────────────────────────────

const aviso: CorreoGuardado = {
  id: '00000000-0000-4000-8000-000000000001', gmail_id: 'g1', banco: 'popular', tipo: 'consumo',
  centavos: 125005, moneda: 'DOP', fecha: '2026-03-14', hora: '22:00', comercio: 'Shell Centro', descripcion: 'Shell Centro',
  matchKey: 'shell centro', ultimos4: '4321', propia: false, leido_por: 'regla', estado: 'pendiente',
  transaction_id: null, traspaso_id: null, card_payment_id: null, cargos: null, recibido: '2026-03-15T02:00:00Z',
};
const cat = (id: string, name: string, parent_id: string | null = null): Category => ({
  id, ledger_id: 'l', name, type: 'expense', icon: null, color: null, parent_id, created_at: '2026-01-01',
} as unknown as Category);
const categorias = [cat('a', 'Transporte'), cat('b', 'Combustible', 'a'), cat('c', 'Otros personal')];
const tarjeta = { id: 'card-1', last4: '4321', archived: false } as Card;

{
  const { tipo, borrador } = borradorDelCorreo(aviso, categorias, [], [tarjeta]);
  t.igual('borrador: gasto con el monto exacto', [tipo, borrador.amount], ['expense', '1250.05']);
  t.igual('borrador: fecha del banco, tarjeta por sus 4 y origen correo', [borrador.date, borrador.card_id, borrador.source], ['2026-03-14', 'card-1', 'ai']);
  t.igual('borrador: la hora del aviso viaja con lo que se guarda', borrador.hora, '22:00');
  t.cierto('borrador: alguna categoría', !!borrador.category);
  const ingreso = borradorDelCorreo({ ...aviso, tipo: 'deposito', centavos: 5 }, categorias, [], [tarjeta]);
  t.igual('un ingreso dice a qué cuenta entró, y 5 centavos son 0.05', [ingreso.tipo, ingreso.borrador.card_id, ingreso.borrador.amount], ['income', 'card-1', '0.05']);
}

// ── La plata entre cuentas propias ──────────────────────────────────────────

{
  const card = (id: string, kind: Card['kind'], last4: string, extra: Partial<Card> = {}) =>
    ({ id, name: id, kind, last4, archived: false, opening_date: null, account_id: null, ...extra }) as Card;
  const ahorro = card('ahorro', 'savings', '1111');
  const corriente = card('corriente', 'checking', '9876');
  const debito = card('debito', 'debit', '4321', { account_id: 'corriente' });
  const efectivo = card('efectivo', 'cash', '', { opening_date: '2026-03-01' });
  const todas = [ahorro, corriente, debito, efectivo];
  const retiro = { ...aviso, tipo: 'retiro' as const, matchKey: 'retiro' };
  const enviada = { ...aviso, tipo: 'transferencia_enviada' as const, matchKey: 'a:9876', ultimos4: '1111', propia: true };

  t.igual('un retiro pasa de la cuenta al efectivo', traspasoDelCorreo(retiro, todas), { from_card_id: 'debito', to_card_id: 'efectivo', seguro: true });
  t.igual('sin saldo inicial en el efectivo, el retiro sigue siendo el gasto',
    traspasoDelCorreo(retiro, [debito, card('efectivo', 'cash', '')]), null);
  t.igual('con dos de efectivo no se adivina cuál', traspasoDelCorreo(retiro, [...todas, card('caja', 'cash', '', { opening_date: '2026-03-01' })]), null);
  t.igual('un retiro de una tarjeta que no está en la Billetera espera',
    traspasoDelCorreo({ ...retiro, ultimos4: '0000' }, todas), { from_card_id: null, to_card_id: 'efectivo', seguro: false });
  t.igual('una transferencia a la otra cuenta propia', traspasoDelCorreo(enviada, todas), { from_card_id: 'ahorro', to_card_id: 'corriente', seguro: true });
  t.igual('si solo coinciden los últimos 4, se propone y no se anota',
    traspasoDelCorreo({ ...enviada, propia: false }, todas), { from_card_id: 'ahorro', to_card_id: 'corriente', seguro: false });
  t.igual('a una cuenta ajena no es un traspaso', traspasoDelCorreo({ ...enviada, propia: false, matchKey: 'a:2222' }, todas), null);
  t.igual('a una propia que no está en la Billetera, falta decir cuál',
    traspasoDelCorreo({ ...enviada, matchKey: 'a:5555' }, todas), { from_card_id: 'ahorro', to_card_id: null, seguro: false });
  t.igual('la que llega de uno mismo sabe a dónde, no de dónde',
    traspasoDelCorreo({ ...aviso, tipo: 'transferencia_recibida', ultimos4: '9876', propia: true }, todas), { from_card_id: null, to_card_id: 'corriente', seguro: false });
  t.igual('una compra nunca es un traspaso', traspasoDelCorreo(aviso, todas), null);

  const b = borradorDelCorreo(enviada, categorias, [], todas);
  t.igual('el formulario abre en traspaso, con las dos puntas y su aviso',
    [b.tipo, b.borrador.from_card_id, b.borrador.to_card_id, b.borrador.email_id], ['traspaso', 'ahorro', 'corriente', aviso.id]);

  const hecho: Traspaso = {
    clase: 'traspaso', id: 't1', from_card_id: 'ahorro', to_card_id: 'corriente', amount: 1250.05,
    date: '2026-03-13', hora: null, notes: '', created_at: '',
  };
  const llega = { ...aviso, tipo: 'transferencia_recibida' as const, ultimos4: '9876', propia: true };
  t.igual('el aviso del banco que recibe es el mismo traspaso', traspasoYaAnotado(llega, todas, [hecho])?.id, 't1');
  t.igual('a otra cuenta no', traspasoYaAnotado({ ...llega, ultimos4: '1111' }, todas, [hecho]), null);
  t.igual('por otro monto tampoco', traspasoYaAnotado({ ...llega, centavos: 125006 }, todas, [hecho]), null);
  t.igual('y el retiro con la débito es de su cuenta',
    traspasoYaAnotado(retiro, todas, [{ ...hecho, from_card_id: 'corriente', to_card_id: 'efectivo' }])?.id, 't1');
}

t.igual('repetido: mismo monto, tipo y fecha cercana',
  posibleRepetido(aviso, [{ type: 'expense', amount: 1250.05, date: '2026-03-15', description: 'gasolina' }]),
  { descripcion: 'gasolina', fecha: '2026-03-15' });
t.igual('no es repetido a 3 días', posibleRepetido(aviso, [{ type: 'expense', amount: 1250.05, date: '2026-03-17', description: 'x' }]), null);
t.igual('no es repetido si es ingreso', posibleRepetido(aviso, [{ type: 'income', amount: 1250.05, date: '2026-03-14', description: 'x' }]), null);

t.cierto('se anota solo: leído por regla, en pesos y no entre cuentas propias', seAnotaSolo(aviso));
t.cierto('lo que leyó la IA espera', !seAnotaSolo({ ...aviso, leido_por: 'ia' }));
t.cierto('la plata entre cuentas propias espera', !seAnotaSolo({ ...aviso, propia: true }));
t.cierto('lo de dólares espera: el movimiento no guarda la moneda', !seAnotaSolo({ ...aviso, moneda: 'USD' }));

t.igual('cambio: descartar', leerCambioDeCorreo({ estado: 'descartado' }), { ok: true, cambio: { estado: 'descartado' } });
t.cierto('cambio: anotado sin movimiento no pasa', !leerCambioDeCorreo({ estado: 'anotado' }).ok);
t.cierto('cambio: un estado inventado no pasa', !leerCambioDeCorreo({ estado: 'pendiente' }).ok);

t.resumen();
