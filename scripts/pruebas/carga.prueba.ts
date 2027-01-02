/** Las barras grises salen al pedir otra lista, no al refrescar la misma. */
import { crear } from './aserciones';
import { controlDeCarga } from '@/lib/carga';

const t = crear('carga');
let cargando = true;
const pedir = controlDeCarga(v => { cargando = v; });

const primera = pedir('enero');
t.cierto('la primera vez se muestra la carga', cargando && !primera.deFondo);
primera.terminar(true);
t.cierto('al llegar se apaga', !cargando);

const refresco = pedir('enero');
t.cierto('refrescar lo mismo no muestra la carga', !cargando && refresco.deFondo);
refresco.terminar(false);
t.cierto('un refresco que falla deja lo que había: el siguiente también es callado', !cargando && pedir('enero').deFondo);

const febrero = pedir('febrero');
t.cierto('otro mes sí la muestra', cargando && !febrero.deFondo);
const marzo = pedir('marzo');
febrero.terminar(true);
t.cierto('el pedido viejo no está vigente ni apaga la carga del nuevo', !febrero.vigente() && marzo.vigente() && cargando);
marzo.terminar(false);
t.cierto('si falla algo nuevo, lo que se vea después es una carga de verdad', !cargando && !pedir('marzo').deFondo && cargando);

t.resumen();
