'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CategoryWithUsage, TransactionType } from '@/lib/types';
import { DIBUJO_POR_ASIGNAR, esPorAsignar } from '@/lib/por-asignar';
import { useLedger } from './LedgerContext';

interface Contexto {
  categorias: CategoryWithUsage[];
  cargando: boolean;
  refrescar: () => Promise<void>;
  /** Las PRINCIPALES de un tipo, en la cuenta activa: lo que va en la grilla. */
  para: (type: TransactionType) => CategoryWithUsage[];
  /**
   * Las que cuelgan de una categoría, ordenadas por nombre.
   *
   * Vacío es un resultado normal y frecuente: una categoría propia recién creada
   * no tiene ninguna, y la pantalla simplemente no muestra el segundo nivel.
   */
  subDe: (parentId: string) => CategoryWithUsage[];
  /**
   * El dibujo de una categoría a partir de su nombre.
   *
   * Los movimientos guardan el nombre en texto, no una referencia, así que para
   * dibujarles el ícono hay que volver a buscar la categoría. Devuelve el
   * genérico cuando no aparece —una categoría de otra cuenta, o una borrada—,
   * que es exactamente lo que hay que mostrar en ese caso.
   */
  dibujoDe: (nombre: string, type: TransactionType) => { icon: string | null; color: string | null };
  /** Vacío si cargaron bien. Las pantallas lo muestran en vez de callarlo. */
  error: string;
}

const CategoriesContext = createContext<Contexto>({
  categorias: [],
  cargando: true,
  error: '',
  refrescar: async () => {},
  para: () => [],
  subDe: () => [],
  dibujoDe: () => ({ icon: null, color: null }),
});

export function useCategories() {
  return useContext(CategoriesContext);
}

/**
 * Las categorías de UNA cuenta, que no tiene por qué ser la activa.
 *
 * El formulario deja elegir la cuenta del movimiento, y las categorías son de
 * cada cuenta: mostrando siempre las de la activa, al elegir otra salían las
 * que ahí no existen y no había forma de anotar bien. Si es la activa se usa la
 * lista que ya está cargada; si no, se pide aparte.
 */
export function useCategoriesOf(ledgerId: string | null): Contexto {
  const activa = useCategories();
  const idActiva = useActiva();
  const esLaActiva = !ledgerId || ledgerId === idActiva;
  const otra = useListaDeCategorias(esLaActiva ? null : ledgerId);
  return esLaActiva ? activa : otra;
}

/** La cuenta de la que se muestran las categorías: la elegida o, viendo todas, la primera. */
function useActiva(): string | null {
  const { currentLedger, ledgers } = useLedger();
  return currentLedger?.id ?? ledgers[0]?.id ?? null;
}

/**
 * Las categorías del usuario, cargadas una vez.
 *
 * Antes eran una constante del código y cualquier pantalla las importaba. Ahora
 * salen de la base, y sin esto cada desplegable haría su propia consulta.
 */
export function CategoriesProvider({ children }: { children: React.ReactNode }) {
  // Las categorías son de la cuenta, así que se recargan al cambiar de cuenta.
  const lista = useListaDeCategorias(useActiva());
  return <CategoriesContext.Provider value={lista}>{children}</CategoriesContext.Provider>;
}

/** Lo último que contestó el servidor, y de qué cuenta era. */
interface Cargada { cuenta: string | null; lista: CategoryWithUsage[]; error: string }

const NINGUNA: CategoryWithUsage[] = [];

/** Pide las categorías de una cuenta y arma las búsquedas que usan las pantallas. */
function useListaDeCategorias(ledgerId: string | null): Contexto {
  const [cargada, setCargada] = useState<Cargada | null>(null);
  // La última cuenta pedida: cambiando rápido de una a otra, la respuesta de la
  // primera puede llegar después y tapar a la que se está esperando.
  const pedida = useRef<string | null>(null);

  // Mientras llega la lista nueva no queda a la vista la de la cuenta anterior,
  // que se podría elegir: lo cargado vale solo para la cuenta de la que es.
  const alDia = cargada !== null && cargada.cuenta === ledgerId;
  const categorias = alDia ? cargada.lista : NINGUNA;
  const cargando = !alDia;
  const error = alDia ? cargada.error : '';

  const refrescar = useCallback(async () => {
    pedida.current = ledgerId;
    // Sin cuenta no hay lista que pedir: recién creado el usuario, el contexto
    // de cuentas todavía puede no haber cargado.
    if (!ledgerId) { setCargada({ cuenta: null, lista: NINGUNA, error: '' }); return; }
    // Si falla, se sigue con lo que ya se tenía de esta misma cuenta.
    const fallo = (error: string) => {
      if (pedida.current !== ledgerId) return;
      setCargada(antes => ({ cuenta: ledgerId, lista: antes?.cuenta === ledgerId ? antes.lista : NINGUNA, error }));
    };
    try {
      const res = await fetch(`/api/categories?ledger_id=${ledgerId}`);
      const datos = await res.json();
      if (Array.isArray(datos)) {
        if (pedida.current === ledgerId) setCargada({ cuenta: ledgerId, lista: datos, error: '' });
        return;
      }
      // Antes esto se descartaba en silencio: si la respuesta no era una lista,
      // los desplegables quedaban vacíos en toda la app sin decir por qué, y no
      // había manera de darse cuenta de que había fallado algo.
      fallo(datos?.error ?? 'No se pudieron cargar las categorías.');
    } catch {
      fallo('No se pudieron cargar las categorías. Revisá la conexión.');
    }
  }, [ledgerId]);

  useEffect(() => { refrescar(); }, [refrescar]);

  // Solo las principales: las subcategorías se piden aparte, ya sabiendo de cuál
  // cuelgan. Mezcladas en la grilla, "Supermercado" aparecería al mismo nivel
  // que "Alimentación" y el segundo nivel no significaría nada.
  const para = useCallback(
    (type: TransactionType) => categorias.filter(c => c.type === type && !c.parent_id),
    [categorias],
  );

  const subDe = useCallback(
    (parentId: string) => categorias
      .filter(c => c.parent_id === parentId)
      .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    [categorias],
  );

  const dibujoDe = useCallback(
    (nombre: string, type: TransactionType) => {
      // Sin distinguir mayúsculas: el agente de WhatsApp anota lo que entiende
      // y "combustible" tiene que encontrar a "Combustible".
      // "Por asignar" no está en la lista de la cuenta: tiene su dibujo fijo.
      if (esPorAsignar(nombre)) return { ...DIBUJO_POR_ASIGNAR };
      const buscado = nombre.trim().toLowerCase();
      // Entre las principales: el nombre que guarda el movimiento en `category`
      // es siempre el de una de ellas.
      const cat = categorias.find(
        c => c.type === type && !c.parent_id && c.name.toLowerCase() === buscado,
      );
      return { icon: cat?.icon ?? null, color: cat?.color ?? null };
    },
    [categorias],
  );

  return { categorias, cargando, error, refrescar, para, subDe, dibujoDe };
}
