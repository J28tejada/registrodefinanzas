import { crear } from './aserciones';
import {
  POR_ASIGNAR, esPorAsignar, resumirPorAsignar, textoDelAviso, rutaDePorAsignar,
} from '@/lib/por-asignar';

const t = crear('por-asignar');

// ─── Reconocer el nombre ───
// Se compara sin mayúsculas ni espacios de más: si alguien lo escribe a mano
// por el chat, igual tiene que caer en la lista de pendientes.
t.cierto('el nombre exacto', esPorAsignar(POR_ASIGNAR));
t.cierto('en minúscula y con espacios', esPorAsignar('  por asignar '));
t.cierto('otra categoría no', !esPorAsignar('Comida'));
t.cierto('vacío no', !esPorAsignar(''));
t.cierto('null no', !esPorAsignar(null));

// ─── El resumen del aviso ───
const vacio = resumirPorAsignar([]);
t.igual('sin movimientos, nada', vacio, { cantidad: 0, salidas: 0, entradas: 0 });

const r = resumirPorAsignar([
  { type: 'expense', amount: 100.1, category: POR_ASIGNAR },
  { type: 'expense', amount: 200.2, category: 'por asignar' },
  { type: 'income', amount: 50, category: POR_ASIGNAR },
  { type: 'expense', amount: 999, category: 'Comida' },
]);
t.igual('cuenta solo los pendientes y suma en centavos', r, { cantidad: 3, salidas: 300.3, entradas: 50 });

// ─── El texto ───
const dinero = (n: number) => `$${n.toFixed(2)}`;
t.igual('uno va en singular', textoDelAviso({ cantidad: 1, salidas: 10, entradas: 0 }, dinero).titulo,
  '1 movimiento por asignar');
t.igual('varios en plural', textoDelAviso(r, dinero).titulo, '3 movimientos por asignar');

// ─── La ruta ───
t.cierto('la ruta filtra por la categoría', rutaDePorAsignar().startsWith('/transactions?category='));
t.igual('y la categoría vuelve entera',
  new URLSearchParams(rutaDePorAsignar().split('?')[1]).get('category'), POR_ASIGNAR);

t.resumen();
