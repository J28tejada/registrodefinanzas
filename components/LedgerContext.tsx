'use client';

import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { InicioDelCuadre, SIN_CUADRE } from '@/lib/cuadre';
import { BorradorDeMovimiento, Ledger, LedgerWithStats, TipoDelFormulario, Transaction } from '@/lib/types';

interface LedgerContextType {
  currentLedger: Ledger | null;
  setCurrentLedger: (l: Ledger | null) => void;
  ledgers: LedgerWithStats[];
  refreshLedgers: () => Promise<void>;
  selectorOpen: boolean;
  setSelectorOpen: (open: boolean) => void;
  // Global add-transaction modal
  globalAddOpen: boolean;
  setGlobalAddOpen: (v: boolean) => void;
  /** Con qué tipo arranca el modal en blanco. Lo cambian los atajos de /nuevo. */
  tipoNuevo: TipoDelFormulario;
  /** Lo que el modal nuevo trae ya puesto (un aviso del correo). */
  borradorNuevo: BorradorDeMovimiento | null;
  /**
   * Abre el modal ya en gasto, en ingreso o en traspaso, con un borrador si
   * viene, y avisa cuando se guarda: con el movimiento creado, o con null si fue
   * un traspaso, que no es un movimiento.
   */
  nuevoMovimiento: (tipo: TipoDelFormulario, borrador?: BorradorDeMovimiento, alGuardar?: (tx: Transaction | null) => void) => void;
  /** Lo llama el modal global al guardar uno nuevo. */
  avisarNuevoGuardado: (tx: Transaction | null) => void;
  // Version counter — increments every time a transaction is saved anywhere
  transactionVersion: number;
  notifyTransactionSaved: () => void;
  /** Desde cuándo se lleva el cuadre, para señalar lo que no dice de qué cuenta es. */
  inicioDelCuadre: InicioDelCuadre;
  /** Después de tocar la Billetera o un saldo inicial. */
  refrescarInicio: () => Promise<void>;
}

export const LedgerContext = createContext<LedgerContextType>({
  currentLedger: null,
  setCurrentLedger: () => {},
  ledgers: [],
  refreshLedgers: async () => {},
  selectorOpen: false,
  setSelectorOpen: () => {},
  globalAddOpen: false,
  setGlobalAddOpen: () => {},
  tipoNuevo: 'expense',
  borradorNuevo: null,
  nuevoMovimiento: () => {},
  avisarNuevoGuardado: () => {},
  transactionVersion: 0,
  notifyTransactionSaved: () => {},
  inicioDelCuadre: SIN_CUADRE,
  refrescarInicio: async () => {},
});

export function useLedger() {
  return useContext(LedgerContext);
}

export function LedgerProvider({ children }: { children: React.ReactNode }) {
  const [currentLedger, setCurrentLedgerState] = useState<Ledger | null>(null);
  const [ledgers, setLedgers] = useState<LedgerWithStats[]>([]);
  const [selectorOpen, setSelectorOpen] = useState(false);
  const [globalAddOpen, setGlobalAddOpenState] = useState(false);
  const [tipoNuevo, setTipoNuevo] = useState<TipoDelFormulario>('expense');
  const [borradorNuevo, setBorradorNuevo] = useState<BorradorDeMovimiento | null>(null);
  // En una ref y no en el estado: es una función de quien abrió el modal, y
  // guardarla como estado la haría llamar a React con ella como actualizador.
  const alGuardarNuevo = useRef<((tx: Transaction | null) => void) | null>(null);
  const [transactionVersion, setTransactionVersion] = useState(0);
  const restoredRef = useRef(false);

  // Al cerrar vuelve a gasto, que es lo que espera el botón + de siempre.
  const setGlobalAddOpen = useCallback((v: boolean) => {
    if (!v) { setTipoNuevo('expense'); setBorradorNuevo(null); alGuardarNuevo.current = null; }
    setGlobalAddOpenState(v);
  }, []);

  // El atajo «Ingreso» del widget tiene que abrir el formulario ya en ingreso:
  // si abriera en gasto, el atajo ahorraría un toque y costaría otro.
  const nuevoMovimiento = useCallback((
    tipo: TipoDelFormulario, borrador?: BorradorDeMovimiento, alGuardar?: (tx: Transaction | null) => void,
  ) => {
    setTipoNuevo(tipo);
    setBorradorNuevo(borrador ?? null);
    alGuardarNuevo.current = alGuardar ?? null;
    setGlobalAddOpenState(true);
  }, []);

  const avisarNuevoGuardado = useCallback((tx: Transaction | null) => { alGuardarNuevo.current?.(tx); }, []);

  const notifyTransactionSaved = useCallback(() => {
    setTransactionVersion(v => v + 1);
  }, []);

  const refreshLedgers = useCallback(async () => {
    try {
      const res = await fetch('/api/ledgers');
      const data = await res.json();
      if (Array.isArray(data)) {
        setLedgers(data);
      }
    } catch {
      // ignore network errors
    }
  }, []);

  const [inicioDelCuadre, setInicioDelCuadre] = useState<InicioDelCuadre>(SIN_CUADRE);
  const refrescarInicio = useCallback(async () => {
    try {
      const res = await fetch('/api/cuadre/inicio');
      if (res.ok) setInicioDelCuadre(await res.json());
    } catch {
      // Sin esto solo falta la etiqueta de las listas; el cuadre avisa igual.
    }
  }, []);

  useEffect(() => {
    refreshLedgers();
    refrescarInicio();
  }, [refreshLedgers, refrescarInicio]);

  // Restore saved ledger from localStorage once ledgers are loaded
  useEffect(() => {
    if (ledgers.length === 0 || restoredRef.current) return;
    restoredRef.current = true;
    const savedId = localStorage.getItem('currentLedgerId');
    if (savedId) {
      const found = ledgers.find(l => l.id === savedId);
      if (found) setCurrentLedgerState(found);
    }
  }, [ledgers]);

  // Keep currentLedger in sync with fresh stats after refresh
  useEffect(() => {
    if (!currentLedger || ledgers.length === 0) return;
    const updated = ledgers.find(l => l.id === currentLedger.id);
    if (updated && (
      updated.transactionCount !== (currentLedger as LedgerWithStats).transactionCount ||
      updated.balance !== (currentLedger as LedgerWithStats).balance
    )) {
      setCurrentLedgerState(updated);
    }
  }, [ledgers, currentLedger]);

  const setCurrentLedger = useCallback((l: Ledger | null) => {
    setCurrentLedgerState(l);
    if (l) localStorage.setItem('currentLedgerId', l.id);
    else localStorage.removeItem('currentLedgerId');
  }, []);

  return (
    <LedgerContext.Provider value={{
      currentLedger,
      setCurrentLedger,
      ledgers,
      refreshLedgers,
      selectorOpen,
      setSelectorOpen,
      globalAddOpen,
      setGlobalAddOpen,
      tipoNuevo,
      borradorNuevo,
      nuevoMovimiento,
      avisarNuevoGuardado,
      transactionVersion,
      notifyTransactionSaved,
      inicioDelCuadre,
      refrescarInicio,
    }}>
      {children}
    </LedgerContext.Provider>
  );
}
