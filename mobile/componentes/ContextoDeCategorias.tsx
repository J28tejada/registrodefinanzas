import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getCategoriesWithUsage } from '@compartido/db';
import { CategoryWithUsage, TransactionType } from '@compartido/types';
import { DIBUJO_POR_ASIGNAR, esPorAsignar } from '@compartido/por-asignar';
import { db } from '../lib/datos';
import { useCuenta } from './ContextoDeCuenta';
import { useSesion } from './ContextoDeSesion';

interface Contexto {
  categorias: CategoryWithUsage[];
  /** Las PRINCIPALES de un tipo: lo que va en la grilla. */
  para: (type: TransactionType) => CategoryWithUsage[];
  /** Las que cuelgan de una categoría, ordenadas por nombre. */
  subDe: (parentId: string) => CategoryWithUsage[];
  /** El dibujo de una categoría a partir de su nombre. */
  dibujoDe: (nombre: string, type: TransactionType) => { icon: string | null; color: string | null };
  cargando: boolean;
  /** Vacío si cargaron bien. Las pantallas lo muestran en vez de callarlo. */
  error: string;
  refrescar: () => Promise<void>;
}

const vacio: Contexto = {
  categorias: [],
  para: () => [],
  subDe: () => [],
  dibujoDe: () => ({ icon: null, color: null }),
  cargando: true,
  error: '',
  refrescar: async () => {},
};

const ContextoDeCategorias = createContext<Contexto>(vacio);

export function useCategorias() {
  return useContext(ContextoDeCategorias);
}

/**
 * Las categorías de UNA cuenta, que no tiene por qué ser la activa. El gemelo
 * de `useCategoriesOf`.
 *
 * El formulario deja elegir la cuenta del movimiento, y las categorías son de
 * cada cuenta: mostrando siempre las de la activa, al elegir otra salían las
 * que ahí no existen y no había forma de anotar bien. Si es la activa se usa la
 * lista que ya está cargada; si no, se pide aparte.
 */
export function useCategoriasDe(ledgerId: string | null): Contexto {
  const activa = useCategorias();
  const idActiva = useActiva();
  const esLaActiva = !ledgerId || ledgerId === idActiva;
  const otra = useListaDeCategorias(esLaActiva ? null : ledgerId);
  return esLaActiva ? activa : otra;
}

/** La cuenta de la que se muestran las categorías: la elegida o, viendo todas, la primera. */
function useActiva(): string | null {
  const { currentLedger, ledgers } = useCuenta();
  return currentLedger?.id ?? ledgers[0]?.id ?? null;
}

/**
 * Las categorías de la cuenta activa. El gemelo de CategoriesContext.tsx.
 *
 * Se recargan al cambiar de cuenta: las categorías son de la cuenta, no del
 * usuario.
 *
 * `categorias` por props es para la galería, que dibuja los componentes con
 * datos fijos y sin sesión. Con sesión gana lo que traiga de la base.
 */
export function ProveedorDeCategorias({
  categorias: fijas, children,
}: {
  categorias?: CategoryWithUsage[];
  children: React.ReactNode;
}) {
  const valor = useListaDeCategorias(useActiva(), fijas);
  return <ContextoDeCategorias.Provider value={valor}>{children}</ContextoDeCategorias.Provider>;
}

/** Lo último que contestó la base, y de qué cuenta era. */
interface Cargada { cuenta: string | null; lista: CategoryWithUsage[]; error: string }

const NINGUNA: CategoryWithUsage[] = [];

/** Pide las categorías de una cuenta y arma las búsquedas que usan las pantallas. */
function useListaDeCategorias(ledgerId: string | null, fijas?: CategoryWithUsage[]): Contexto {
  const { session } = useSesion();
  const usuario = session?.user?.id;

  const [cargada, setCargada] = useState<Cargada | null>(null);
  // La última cuenta pedida: cambiando rápido de una a otra, la respuesta de la
  // primera puede llegar después y tapar a la que se está esperando.
  const pedida = useRef<string | null>(null);

  // Mientras llega la lista nueva no queda a la vista la de la cuenta anterior,
  // que se podría elegir: lo cargado vale solo para la cuenta de la que es.
  const alDia = cargada !== null && cargada.cuenta === ledgerId;
  const categorias = fijas ?? (alDia ? cargada.lista : NINGUNA);
  const cargando = fijas ? false : !alDia;
  const error = alDia ? cargada.error : '';

  const refrescar = useCallback(async () => {
    pedida.current = ledgerId;
    // Sin cuenta no hay lista que pedir: recién entrado, el contexto de cuentas
    // todavía puede no haber cargado.
    if (!ledgerId || !usuario) { setCargada({ cuenta: ledgerId, lista: NINGUNA, error: '' }); return; }
    try {
      const lista = await getCategoriesWithUsage(db(usuario), ledgerId);
      if (pedida.current === ledgerId) setCargada({ cuenta: ledgerId, lista, error: '' });
    } catch (err) {
      // Antes esto se descartaba en silencio: los desplegables quedaban vacíos
      // en toda la app sin decir por qué. Si falla, se sigue con lo que ya se
      // tenía de esta misma cuenta.
      if (pedida.current !== ledgerId) return;
      const motivo = err instanceof Error ? err.message : 'No se pudieron cargar las categorías.';
      setCargada(antes => ({
        cuenta: ledgerId, lista: antes?.cuenta === ledgerId ? antes.lista : NINGUNA, error: motivo,
      }));
    }
  }, [ledgerId, usuario]);

  useEffect(() => { refrescar(); }, [refrescar]);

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
      // Sin distinguir mayúsculas: el agente anota lo que entiende y
      // "combustible" tiene que encontrar a "Combustible".
      // "Por asignar" no está en la lista de la cuenta: tiene su dibujo fijo.
      if (esPorAsignar(nombre)) return { ...DIBUJO_POR_ASIGNAR };
      const buscado = nombre.trim().toLowerCase();
      const cat = categorias.find(
        c => c.type === type && !c.parent_id && c.name.toLowerCase() === buscado,
      );
      return { icon: cat?.icon ?? null, color: cat?.color ?? null };
    },
    [categorias],
  );

  return useMemo(
    () => ({ categorias, para, subDe, dibujoDe, cargando, error, refrescar }),
    [categorias, para, subDe, dibujoDe, cargando, error, refrescar],
  );
}
