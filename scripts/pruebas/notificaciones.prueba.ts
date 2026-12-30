import { crear } from './aserciones';
import {
  avisoDelCorreo, claveDeRecordatorio, horaEnZona, recordatorio, type AvisoNuevoDelCorreo,
} from '@/lib/notificaciones';
import {
  alternarHora, etiquetaDeHora, leerAjustesDePush, leerHoras, leerSuscripcion,
} from '@/lib/notificaciones-campos';

const t = crear('notificaciones');

// ─── La hora es la de la persona, no la del servidor ───
{
  // 17:30 UTC es 13:30 en Santo Domingo (UTC-4, sin horario de verano).
  const ahora = new Date('2026-12-28T17:30:00Z');
  t.igual('13 en Santo Domingo', horaEnZona('America/Santo_Domingo', ahora), { fecha: '2026-12-28', hora: 13 });
  t.igual('17 en UTC', horaEnZona('UTC', ahora), { fecha: '2026-12-28', hora: 17 });
  // 02:00 UTC del 29 todavía es el 28 a las 22 en Santo Domingo.
  t.igual('el día también es el local', horaEnZona('America/Santo_Domingo', new Date('2026-12-29T02:00:00Z')),
    { fecha: '2026-12-28', hora: 22 });
  t.igual('una zona que no existe cae a UTC', horaEnZona('Marte/Olympus', ahora), { fecha: '2026-12-28', hora: 17 });
  t.igual('medianoche es 0, no 24', horaEnZona('UTC', new Date('2026-12-28T00:10:00Z')).hora, 0);
}

// ─── Cuándo toca ───
{
  const ahora = new Date('2026-12-28T17:05:00Z');
  t.igual('a las 13 toca', claveDeRecordatorio([9, 13, 18, 21], 'America/Santo_Domingo', ahora), 'rec:2026-12-28:13');
  t.igual('a las 13 sin la 13 no toca', claveDeRecordatorio([9, 18], 'America/Santo_Domingo', ahora), null);
  t.igual('sin horas no toca nunca', claveDeRecordatorio([], 'America/Santo_Domingo', ahora), null);
  t.igual('la misma hora con minutos distintos da la misma clave',
    claveDeRecordatorio([13], 'America/Santo_Domingo', new Date('2026-12-28T17:55:00Z')), 'rec:2026-12-28:13');
}

// ─── El recordatorio ───
{
  const vacio = recordatorio({ movimientosHoy: 0, porConfirmar: 0 });
  t.igual('sin nada anotado pregunta', vacio.titulo, '¿Anotaste tus gastos de hoy?');
  t.igual('  y lleva a anotar un gasto', vacio.url, '/nuevo?tipo=gasto');
  t.cierto('  sin hablar del banco', !vacio.cuerpo.includes('banco'));

  const con = recordatorio({ movimientosHoy: 3, porConfirmar: 0 });
  t.cierto('con movimientos dice cuántos', con.cuerpo.includes('3 movimientos anotados'));
  t.cierto('uno es "un movimiento"', recordatorio({ movimientosHoy: 1, porConfirmar: 0 }).cuerpo.includes('un movimiento anotado'));

  const banco = recordatorio({ movimientosHoy: 0, porConfirmar: 2 });
  t.cierto('con avisos esperando los nombra', banco.cuerpo.includes('2 avisos del banco por confirmar'));
  t.igual('  y lleva a confirmarlos', banco.url, '/email');
  t.cierto('un aviso es "un aviso"', recordatorio({ movimientosHoy: 0, porConfirmar: 1 }).cuerpo.includes('hay un aviso'));
  t.igual('todos los recordatorios comparten tag', con.tag, vacio.tag);
}

// ─── El aviso del correo ───
{
  const monto = (c: number, m: 'DOP' | 'USD') => `${m === 'USD' ? 'US$' : 'RD$'}${(c / 100).toFixed(2)}`;
  const shell: AvisoNuevoDelCorreo = { tipo: 'consumo', centavos: 30000, moneda: 'DOP', comercio: 'Shell', anotado: false };
  const retiro: AvisoNuevoDelCorreo = { tipo: 'retiro', centavos: 100000, moneda: 'DOP', comercio: '', anotado: false };
  const super_: AvisoNuevoDelCorreo = { tipo: 'consumo', centavos: 45000, moneda: 'DOP', comercio: 'Super Luna', anotado: true };
  const usd: AvisoNuevoDelCorreo = { tipo: 'consumo', centavos: 1999, moneda: 'USD', comercio: 'Tienda Web', anotado: false };

  t.igual('sin nada nuevo no hay aviso', avisoDelCorreo([], 4, monto), null);

  const uno = avisoDelCorreo([shell], 1, monto)!;
  t.igual('uno por confirmar', uno.titulo, 'Un movimiento del banco por confirmar');
  t.cierto('  dice el monto y el comercio', uno.cuerpo.startsWith('RD$300.00 Shell.'));
  t.igual('  y lleva al correo', uno.url, '/email');

  const sinComercio = avisoDelCorreo([retiro], 1, monto)!;
  t.cierto('sin comercio usa el tipo', sinComercio.cuerpo.startsWith('RD$1000.00 retiro.'));

  const mezcla = avisoDelCorreo([shell, retiro, super_], 2, monto)!;
  t.igual('dos por confirmar', mezcla.titulo, '2 movimientos del banco por confirmar');
  t.cierto('  los nombra con "y"', mezcla.cuerpo.startsWith('RD$300.00 Shell y RD$1000.00 retiro.'));
  t.cierto('  y aparte el que se anotó solo', mezcla.cuerpo.includes('Se anotó solo: RD$450.00 Super Luna.'));

  const conViejos = avisoDelCorreo([shell], 4, monto)!;
  t.cierto('cuenta los que ya esperaban', conViejos.cuerpo.includes('Con los 3 que ya esperaban, son 4 por confirmar.'));

  const muchos = avisoDelCorreo([shell, retiro, usd, { ...shell, comercio: 'Metro' }, { ...shell, comercio: 'Uber' }], 5, monto)!;
  t.cierto('más de tres van como "y N más"', muchos.cuerpo.startsWith('RD$300.00 Shell, RD$1000.00 retiro, US$19.99 Tienda Web y 2 más.'));

  const solos = avisoDelCorreo([super_, { ...super_, comercio: 'Farmacia' }], 0, monto)!;
  t.igual('solo anotados', solos.titulo, 'Se anotaron solos 2 movimientos del banco');
  t.igual('  lleva a los movimientos', solos.url, '/transactions');
}

// ─── Lo que entra ───
{
  t.igual('las horas se ordenan y no se repiten', leerHoras([21, 9, 9, 13]), { ok: true, horas: [9, 13, 21] });
  t.igual('una lista vacía vale', leerHoras([]), { ok: true, horas: [] });
  t.igual('la 24 no', leerHoras([24]).ok, false);
  t.igual('media hora no', leerHoras([9.5]).ok, false);
  t.igual('un texto no', leerHoras(['9']).ok, false);
  t.igual('más de 8 no', leerHoras([7, 8, 9, 10, 11, 12, 13, 14, 15]).ok, false);
  t.igual('sin cambios no', leerAjustesDePush({}).ok, false);
  t.igual('el correo es sí o no', leerAjustesDePush({ correo: 'si' }).ok, false);
  t.igual('apagar el correo', leerAjustesDePush({ correo: false }), { ok: true, cambios: { correo: false } });

  const keys = { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', auth: 'tBHItJI5svbpez7KI4CCXg' };
  const buena = leerSuscripcion({ endpoint: 'https://web.push.apple.com/abc', keys, dispositivo: 'iPhone' });
  t.cierto('la de Apple entra', buena.ok);
  t.igual('sin https no', leerSuscripcion({ endpoint: 'http://web.push.apple.com/abc', keys }).ok, false);
  t.igual('localhost no', leerSuscripcion({ endpoint: 'https://localhost/abc', keys }).ok, false);
  t.igual('una IP privada no', leerSuscripcion({ endpoint: 'https://192.168.1.10/abc', keys }).ok, false);
  t.igual('un nombre sin punto no', leerSuscripcion({ endpoint: 'https://intranet/abc', keys }).ok, false);
  t.igual('sin claves no', leerSuscripcion({ endpoint: 'https://web.push.apple.com/abc' }).ok, false);
  t.igual('una clave con / no', leerSuscripcion({ endpoint: 'https://web.push.apple.com/abc', keys: { ...keys, auth: 'tBHItJI5/vbpez7KI4CCXg' } }).ok, false);
}

// ─── El panel ───
{
  t.igual('9 de la mañana', etiquetaDeHora(9), '9 a. m.');
  t.igual('mediodía', etiquetaDeHora(12), '12 m.');
  t.igual('6 de la tarde', etiquetaDeHora(18), '6 p. m.');
  t.igual('agregar ordena', alternarHora([9, 21], 13), [9, 13, 21]);
  t.igual('tocar una que está la saca', alternarHora([9, 13, 21], 13), [9, 21]);
  t.igual('no pasa de 8', alternarHora([7, 8, 9, 10, 11, 12, 13, 14], 15), [7, 8, 9, 10, 11, 12, 13, 14]);
}

t.resumen();
