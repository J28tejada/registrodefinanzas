/**
 * Cuándo una pantalla muestra que está cargando, y cuándo refresca callada.
 *
 * Guardar, editar o borrar vuelve a pedir los datos, y antes cada pedido
 * prendía `cargando`: la lista entera se cambiaba por barras grises, la página
 * se acortaba y el scroll saltaba arriba. Las barras son para cuando lo que se
 * ve NO es lo que se pidió (otro mes, otra cuenta, otro filtro). Si es lo mismo
 * de antes, lo viejo se queda a la vista y al llegar lo nuevo cambia solo lo
 * que cambió.
 *
 * Sin React a propósito: un hook en `lib/` tomaría en el teléfono el React de
 * la raíz, que es otro. Cada pantalla lo crea una vez con su `setCargando`.
 */
export interface PedidoDeCarga {
  /** Lo que está a la vista ya es de esta misma consulta: si falla, no se borra. */
  deFondo: boolean;
  /** Si sigue siendo el último pedido: uno anterior que llega tarde no pisa al nuevo. */
  vigente: () => boolean;
  /** `ok`: los datos de esta consulta quedaron a la vista. */
  terminar: (ok: boolean) => void;
}

export function controlDeCarga(setCargando: (v: boolean) => void): (clave: string) => PedidoDeCarga {
  let mostrada: string | null = null;
  let ultimo = 0;
  return clave => {
    const este = ++ultimo;
    const deFondo = mostrada === clave;
    if (!deFondo) setCargando(true);
    return {
      deFondo,
      vigente: () => este === ultimo,
      terminar: ok => {
        if (este !== ultimo) return;
        if (ok) mostrada = clave;
        else if (!deFondo) mostrada = null;
        setCargando(false);
      },
    };
  };
}
