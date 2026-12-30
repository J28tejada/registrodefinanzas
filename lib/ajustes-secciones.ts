/**
 * Las secciones de Configuración, en el orden en que se listan.
 *
 * Configuración era una sola pantalla larga con todo abierto: moneda, horas de
 * los recordatorios, la grilla de categorías… y para cambiar una cosa había que
 * bajar entre todas las demás. Ahora es como los ajustes de un teléfono: una
 * lista con el nombre de cada sección, y al tocarla se entra a sus opciones.
 *
 * Los nombres y la ruta viven acá para que la web y el teléfono digan lo mismo
 * y lleven al mismo lugar. El ícono no: cada app lo saca de su paquete de lucide.
 */
export const SECCIONES_DE_AJUSTES = [
  {
    id: 'general',
    titulo: 'Moneda y formato',
    descripcion: 'Moneda, formato regional y zona horaria',
  },
  {
    id: 'notificaciones',
    titulo: 'Notificaciones',
    descripcion: 'Recordatorios y avisos del banco',
  },
  {
    id: 'categorias',
    titulo: 'Categorías',
    descripcion: 'Nombres, íconos y colores',
  },
] as const;

export type SeccionDeAjustes = (typeof SECCIONES_DE_AJUSTES)[number]['id'];

/** La dirección de una sección. La misma en las dos apps. */
export function rutaDeSeccion(id: SeccionDeAjustes): string {
  return `/settings/${id}`;
}

/**
 * Lo que se lee a la derecha de "Moneda y formato" en la lista: lo que está
 * elegido hoy, para no tener que entrar a ver.
 */
export function resumenGeneral(ajustes: { currency: string; timezone: string }): string {
  return `${ajustes.currency} · ${ajustes.timezone}`;
}
