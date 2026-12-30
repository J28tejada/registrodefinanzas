import { crear } from './aserciones';
import {
  filtrarYOrdenar, fechasDelPeriodo, inicioDeMes, moverMes, ordenarMovimientos,
  ordenValido, periodoInicial, textoDelRango,
} from '@/lib/movimientos-filtros';

const t = crear('movimientos-filtros');

// Inventados. El orden de entrada es el de la base: lo último arriba.
const lista = [
  { id: 'a', type: 'expense' as const, amount: 250, date: '2026-12-29' },
  { id: 'b', type: 'income' as const, amount: 1000, date: '2026-12-28' },
  { id: 'c', type: 'expense' as const, amount: 50, date: '2026-12-27' },
  { id: 'd', type: 'expense' as const, amount: 250, date: '2026-12-20' },
];
const ids = (xs: { id: string }[]) => xs.map(x => x.id);

// ─── El orden ───
t.igual('recientes deja el orden de la base', ids(ordenarMovimientos(lista, 'recientes')), ['a', 'b', 'c', 'd']);
t.igual('mayor monto primero', ids(ordenarMovimientos(lista, 'mayor')), ['b', 'a', 'd', 'c']);
t.igual('menor monto primero', ids(ordenarMovimientos(lista, 'menor')), ['c', 'a', 'd', 'b']);
t.igual('el empate va por fecha, lo último arriba', ids(ordenarMovimientos(lista, 'menor')).slice(1, 3), ['a', 'd']);
t.igual('no toca la lista que entra', ids(lista), ['a', 'b', 'c', 'd']);
// Supabase devuelve los numeric como texto si no se convierten: igual tiene que ordenar por número.
const comoTexto = [
  { amount: '90' as unknown as number, date: '2026-12-01' },
  { amount: '1000' as unknown as number, date: '2026-12-02' },
];
t.igual('ordena como número, no como texto', ordenarMovimientos(comoTexto, 'mayor').map(x => String(x.amount)), ['1000', '90']);

// ─── Tipo y orden juntos ───
t.igual('todos', ids(filtrarYOrdenar(lista, 'all', 'recientes')), ['a', 'b', 'c', 'd']);
t.igual('vacío también es todos', ids(filtrarYOrdenar(lista, '', 'recientes')), ['a', 'b', 'c', 'd']);
t.igual('solo gastos, de mayor a menor', ids(filtrarYOrdenar(lista, 'expense', 'mayor')), ['a', 'd', 'c']);
t.igual('solo ingresos', ids(filtrarYOrdenar(lista, 'income', 'menor')), ['b']);

t.igual('un orden raro vuelve a recientes', ordenValido('cualquiera'), 'recientes');
t.igual('mayor se respeta', ordenValido('mayor'), 'mayor');

// ─── Los meses ───
t.igual('inicio de mes', inicioDeMes('2026-12-30'), '2026-12-01');
t.igual('un mes atrás', moverMes('2026-12-01', -1), '2026-11-01');
t.igual('de enero a diciembre del año anterior', moverMes('2026-01-01', -1), '2025-12-01');
t.igual('de diciembre a enero del siguiente', moverMes('2026-12-01', 1), '2027-01-01');

// ─── El periodo con que abre ───
t.igual('sin fechas, el mes de hoy', periodoInicial(undefined, undefined, '2026-12-30'), { modo: 'mes', mes: '2026-12-01' });
t.igual('un mes justo abre en ese mes', periodoInicial('2026-11-01', '2026-11-30', '2026-12-30'), { modo: 'mes', mes: '2026-11-01' });
t.igual('febrero bisiesto también es mes', periodoInicial('2028-02-01', '2028-02-29', '2028-03-01'), { modo: 'mes', mes: '2028-02-01' });
t.igual('un pedazo de mes es rango', periodoInicial('2026-12-01', '2026-12-15', '2026-12-30'),
  { modo: 'rango', desde: '2026-12-01', hasta: '2026-12-15' });
t.igual('una categoría sin fechas es de cualquier mes', periodoInicial(null, null, '2026-12-30', 'Por asignar'),
  { modo: 'rango', desde: '', hasta: '' });
t.igual('una categoría con su mes abre en el mes', periodoInicial('2026-11-01', '2026-11-30', '2026-12-30', 'Comida'),
  { modo: 'mes', mes: '2026-11-01' });
t.igual('solo desde es rango', periodoInicial('2026-12-10', '', '2026-12-30'),
  { modo: 'rango', desde: '2026-12-10', hasta: '' });

t.igual('las fechas de un mes', fechasDelPeriodo({ modo: 'mes', mes: '2026-02-01' }), { desde: '2026-02-01', hasta: '2026-02-28' });
t.igual('las de un rango, tal cual', fechasDelPeriodo({ modo: 'rango', desde: '2026-12-01', hasta: '' }), { desde: '2026-12-01', hasta: '' });

// ─── El texto del rango ───
const f = (iso: string) => iso;
t.igual('con las dos', textoDelRango('2026-12-01', '2026-12-15', f), 'Del 2026-12-01 al 2026-12-15');
t.igual('solo desde', textoDelRango('2026-12-01', '', f), 'Desde el 2026-12-01');
t.igual('solo hasta', textoDelRango('', '2026-12-15', f), 'Hasta el 2026-12-15');
t.igual('ninguna', textoDelRango('', '', f), 'Todas las fechas');

t.resumen();
