'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { Plus, Search, CalendarDays, X, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import TransactionList from '@/components/TransactionList';
import AddTransactionModal from '@/components/AddTransactionModal';
import { useLedger } from '@/components/LedgerContext';
import { useFormatters } from '@/components/SettingsContext';
import { Transaction, TransactionType } from '@/lib/types';
import {
  ORDENES, OrdenDeMovimientos, Periodo, fechasDelPeriodo, inicioDeMes, moverMes,
  ordenValido, ordenarMovimientos, periodoInicial, textoDelRango,
} from '@/lib/movimientos-filtros';

const TYPE_TABS: { value: TransactionType | ''; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'income', label: 'Ingresos' },
  { value: 'expense', label: 'Gastos' },
];

export default function TransactionsPage() {
  return (
    <Suspense fallback={
      <div className="max-w-4xl mx-auto pt-14 md:pt-0 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-tinta-2" />
      </div>
    }>
      <TransactionsInner />
    </Suspense>
  );
}

function TransactionsInner() {
  const { currentLedger, refreshLedgers, transactionVersion } = useLedger();
  const searchParams = useSearchParams();
  const fmt = useFormatters();
  const mesDeHoy = inicioDeMes(fmt.today());

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);

  // Initialize filters from URL params
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TransactionType | ''>('');
  const [categoryFilter, setCategoryFilter] = useState('');
  // Siempre hay un periodo: por defecto el mes actual. Ver todo lo que hubo
  // desde siempre es posible (rango sin fechas), pero hay que pedirlo.
  const [periodo, setPeriodo] = useState<Periodo>({ modo: 'mes', mes: mesDeHoy });
  const [orden, setOrden] = useState<OrdenDeMovimientos>('recientes');
  const [showFilters, setShowFilters] = useState(false);
  const [paramsLoaded, setParamsLoaded] = useState(false);

  // Load URL params once on mount
  useEffect(() => {
    const cat = searchParams.get('category') ?? '';
    const type = searchParams.get('type') ?? '';
    const inicial = periodoInicial(
      searchParams.get('startDate'), searchParams.get('endDate'), fmt.today(), cat,
    );

    if (cat) setCategoryFilter(cat);
    if (type === 'income' || type === 'expense') setTypeFilter(type);
    setPeriodo(inicial);
    if (inicial.modo === 'rango' && (inicial.desde || inicial.hasta)) setShowFilters(true);
    setOrden(ordenValido(searchParams.get('orden')));
    setParamsLoaded(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { desde: startDate, hasta: endDate } = fechasDelPeriodo(periodo);

  const load = useCallback(async () => {
    if (!paramsLoaded) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (currentLedger) params.set('ledger_id', currentLedger.id);
    if (search) params.set('search', search);
    if (typeFilter) params.set('type', typeFilter);
    if (categoryFilter) params.set('category', categoryFilter);
    if (startDate) params.set('startDate', startDate);
    if (endDate) params.set('endDate', endDate);

    try {
      const res = await fetch(`/api/transactions?${params}`);
      const data = await res.json();
      if (!res.ok || data.error) {
        // El motivo real: un mensaje genérico no dice qué hay que arreglar.
        setError(data.error ?? 'No se pudieron cargar las transacciones.');
        setTransactions([]);
      } else {
        setError(null);
        setTransactions(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar los datos.');
      setTransactions([]);
    } finally {
      setLoading(false);
    }
  }, [search, typeFilter, categoryFilter, startDate, endDate, currentLedger, paramsLoaded, transactionVersion]);

  useEffect(() => {
    const timeout = setTimeout(load, 300);
    return () => clearTimeout(timeout);
  }, [load]);

  const handleDelete = async (id: string) => {
    if (!confirm('¿Eliminar esta transacción?')) return;
    await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
    load();
    refreshLedgers();
  };

  const handleSave = () => { load(); refreshLedgers(); };

  // Tocar una fecha pasa a rango a medida, arrancando de lo que se estaba viendo.
  const cambiarDesde = (v: string) => setPeriodo({ modo: 'rango', desde: v, hasta: endDate });
  const cambiarHasta = (v: string) => setPeriodo({ modo: 'rango', desde: startDate, hasta: v });
  const volverAlMes = () => {
    setPeriodo({ modo: 'mes', mes: startDate ? inicioDeMes(startDate) : mesDeHoy });
    setShowFilters(false);
  };
  const esMesActual = periodo.modo === 'mes' && periodo.mes === mesDeHoy;
  const moverPeriodo = (pasos: number) => {
    if (periodo.modo !== 'mes') return;
    const siguiente = moverMes(periodo.mes, pasos);
    // No hay movimientos del futuro que mirar: el mes actual es el tope.
    if (siguiente > mesDeHoy) return;
    setPeriodo({ modo: 'mes', mes: siguiente });
  };

  // El orden se hace acá y no en la base: es la misma lista del periodo,
  // solo dada vuelta, y cambiarlo no tiene por qué volver a pedirla.
  const visibles = ordenarMovimientos(transactions, orden);

  return (
    <div className="max-w-4xl mx-auto space-y-5 pt-14 md:pt-0">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-tinta">
            {currentLedger ? currentLedger.name : 'Todos los movimientos'}
          </h1>
          <p className="text-tinta-2 text-sm">{transactions.length} {transactions.length === 1 ? 'movimiento' : 'movimientos'}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setShowFilters(v => !v)}
            className={`p-2 rounded-lg border transition-colors ${
              showFilters || periodo.modo === 'rango'
                ? 'bg-hundido border-linea-fuerte text-tinta'
                : 'border-linea-fuerte text-tinta-2 hover:text-tinta hover:bg-hundido'
            }`}
            title="Elegir fechas"
          >
            <CalendarDays className="w-4 h-4" />
          </button>
          <button
            onClick={() => { setEditing(null); setModalOpen(true); }}
            className="flex items-center gap-2 px-4 py-2 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Nuevo</span>
          </button>
        </div>
      </div>

      {/* Error state */}
      {error && !loading && (
        <div className="bg-peligro/10 border border-peligro/30 rounded-xl p-4 text-peligro text-sm">
          {error}
        </div>
      )}

      {/* El periodo, siempre a la vista: se sabe de qué fechas es la lista sin
          abrir nada. Un mes se recorre con las flechas, como en el tablero. */}
      <div className="flex items-center gap-1 min-h-7">
        {periodo.modo === 'mes' ? (
          <>
            <button
              onClick={() => moverPeriodo(-1)}
              className="p-0.5 text-tinta-2 hover:text-tinta rounded transition-colors"
              title="Mes anterior"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm text-tinta min-w-[130px] text-center">{fmt.monthLabel(periodo.mes)}</span>
            <button
              onClick={() => moverPeriodo(1)}
              disabled={esMesActual}
              className="p-0.5 text-tinta-2 hover:text-tinta disabled:opacity-30 disabled:cursor-not-allowed rounded transition-colors"
              title="Mes siguiente"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {!esMesActual && (
              <button
                onClick={() => setPeriodo({ modo: 'mes', mes: mesDeHoy })}
                className="text-xs font-medium text-tinta hover:text-tinta-2 ml-1 transition-colors"
              >
                Hoy
              </button>
            )}
          </>
        ) : (
          <>
            <span className="text-sm text-tinta">{textoDelRango(startDate, endDate, fmt.date)}</span>
            <button
              onClick={volverAlMes}
              className="text-xs font-medium text-tinta-2 hover:text-tinta ml-2 transition-colors"
            >
              Ver por mes
            </button>
          </>
        )}
      </div>

      {/* Tipo, orden y buscador */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex gap-0.5 bg-hundido rounded-lg p-0.5">
            {TYPE_TABS.map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setTypeFilter(value)}
                className={`flex-1 sm:flex-none px-3 sm:px-4 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                  typeFilter === value ? 'bg-elevado text-tinta' : 'text-tinta-2 hover:text-tinta'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex gap-0.5 bg-hundido rounded-lg p-0.5">
            {ORDENES.map(({ value, label }) => (
              <button
                key={value}
                onClick={() => setOrden(value)}
                className={`flex-1 sm:flex-none px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium transition-colors ${
                  orden === value ? 'bg-elevado text-tinta' : 'text-tinta-2 hover:text-tinta'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar..."
            className="w-full bg-hundido border border-linea rounded-lg pl-9 pr-8 py-2 text-tinta placeholder-tinta-3 focus:outline-none focus:border-tinta-3 text-sm"
          />
          {search && (
            <button onClick={() => setSearch('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-tinta-2 hover:text-tinta">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* La categoría, cuando se llegó desde el tablero. Las fechas ya se leen
          arriba, en el periodo. */}
      {categoryFilter && (
        <div className="flex flex-wrap gap-2">
          <span className="flex items-center gap-1.5 px-3 py-1 bg-hundido border border-linea-fuerte text-tinta rounded-full text-xs">
            Categoría: {categoryFilter}
            <button onClick={() => setCategoryFilter('')} className="hover:text-tinta transition-colors">
              <X className="w-3 h-3" />
            </button>
          </span>
        </div>
      )}

      {/* Fechas a medida (se abre con el calendario de arriba) */}
      {showFilters && (
        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 space-y-3">
          <p className="text-xs text-tinta-2 font-medium">Elegir fechas</p>
          <div className="grid grid-cols-2 gap-3">
            {/* min-w-0: sin esto el item de la grilla mide su contenido mínimo,
                que en iOS es el ancho intrínseco del campo de fecha. */}
            <div className="space-y-1.5 min-w-0">
              <label className="text-xs text-tinta-2">Desde</label>
              <input
                type="date"
                value={startDate}
                onChange={e => cambiarDesde(e.target.value)}
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2 text-sm text-tinta focus:outline-none focus:border-tinta-3"
              />
            </div>
            <div className="space-y-1.5 min-w-0">
              <label className="text-xs text-tinta-2">Hasta</label>
              <input
                type="date"
                value={endDate}
                onChange={e => cambiarHasta(e.target.value)}
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2 text-sm text-tinta focus:outline-none focus:border-tinta-3"
              />
            </div>
          </div>
          {periodo.modo === 'rango' && (
            <button onClick={volverAlMes} className="text-xs text-tinta-2 hover:text-tinta flex items-center gap-1 transition-colors">
              <X className="w-3.5 h-3.5" /> Volver al mes
            </button>
          )}
        </div>
      )}

      <TransactionList
        transactions={visibles}
        loading={loading}
        onEdit={tx => { setEditing(tx); setModalOpen(true); }}
        onDelete={handleDelete}
      />

      <AddTransactionModal
        isOpen={modalOpen}
        onClose={() => { setModalOpen(false); setEditing(null); }}
        onSave={handleSave}
        editingTransaction={editing}
      />
    </div>
  );
}
