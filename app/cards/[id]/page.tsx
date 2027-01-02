'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertCircle, Archive, ArchiveRestore, ArrowLeft, ChevronLeft, ChevronRight,
  FileUp, Loader2, Pencil, Trash2,
} from 'lucide-react';
import AddTransactionModal from '@/components/AddTransactionModal';
import CardForm from '@/components/CardForm';
import CardStatement from '@/components/CardStatement';
import CardTimeline from '@/components/CardTimeline';
import TransactionList from '@/components/TransactionList';
import TransferList from '@/components/TransferList';
import { useFormatters } from '@/components/SettingsContext';
import { useLedger } from '@/components/LedgerContext';
import {
  CardDetail, CARD_KIND_LABEL, LEDGER_COLOR_MAP, Transaction, Traspaso, llevaSaldo,
} from '@/lib/types';
import { ENTRADAS } from '@/lib/extractos/textos-plan';
import { CUADRE } from '@/lib/cuadre-textos';

export default function CardDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const fmt = useFormatters();
  const { transactionVersion, notifyTransactionSaved, refreshLedgers } = useLedger();

  const [mes, setMes] = useState<string>(() => fmt.today().slice(0, 7));
  const [detalle, setDetalle] = useState<CardDetail | null>(null);
  const [movimientos, setMovimientos] = useState<Transaction[]>([]);
  const [mediosDePago, setMediosDePago] = useState<{ id: string; name: string }[]>([]);
  const [cuentas, setCuentas] = useState<{ id: string; name: string; last4: string }[]>([]);
  const [traspasoEditando, setTraspasoEditando] = useState<Traspaso | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [txEditando, setTxEditando] = useState<Transaction | null>(null);
  const [modalAbierto, setModalAbierto] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const res = await fetch(`/api/cards/${id}?month=${mes}`);
      const datos = await res.json();
      if (!res.ok) { setError(datos.error ?? 'No se pudo cargar el medio de pago'); return; }
      setDetalle(datos.detail);
      setMovimientos(datos.transactions ?? []);
      setMediosDePago(datos.mediosDePago ?? []);
      setCuentas(datos.cuentas ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el medio de pago');
    } finally {
      setCargando(false);
    }
  }, [id, mes]);

  useEffect(() => { cargar(); }, [cargar, transactionVersion]);

  const moverMes = (delta: number) => {
    const [a, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 1 + delta, 1));
    setMes(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };

  /**
   * Después de tocar un movimiento se recarga todo, no solo su fila.
   *
   * Cambiarle el medio de pago es de las correcciones más comunes, y ahí el
   * movimiento deja de ser de esta tarjeta: tiene que irse de la lista y salir
   * de las cifras del mes. Avisar por el contexto alcanza para las dos cosas,
   * porque de ese contador cuelga la recarga de esta pantalla y la del resto.
   */
  const movimientoGuardado = () => { notifyTransactionSaved(); refreshLedgers(); };

  const borrarMovimiento = async (idMovimiento: string) => {
    if (!confirm('¿Eliminar esta transacción?')) return;
    await fetch(`/api/transactions/${idMovimiento}`, { method: 'DELETE' });
    movimientoGuardado();
  };

  const archivar = async () => {
    if (!detalle) return;
    setOcupado(true);
    setError('');
    try {
      const res = await fetch(`/api/cards/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ archived: !detalle.card.archived }),
      });
      if (!res.ok) { setError((await res.json()).error ?? 'No se pudo archivar'); return; }
      await cargar();
    } finally {
      setOcupado(false);
    }
  };

  const eliminar = async () => {
    if (!detalle) return;
    if (!confirm(`¿Eliminar ${detalle.card.name}?`)) return;
    setOcupado(true);
    setError('');
    try {
      const res = await fetch(`/api/cards/${id}`, { method: 'DELETE' });
      if (!res.ok) { setError((await res.json()).error ?? 'No se pudo eliminar'); return; }
      router.push('/cards');
    } finally {
      setOcupado(false);
    }
  };

  if (cargando && !detalle) {
    return (
      <div className="max-w-2xl mx-auto pt-14 md:pt-0 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-tinta-2" />
      </div>
    );
  }

  if (!detalle) {
    return (
      <div className="max-w-2xl mx-auto space-y-4 pt-14 md:pt-0">
        <Volver />
        <p className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error || 'Ese medio de pago no existe.'}</span>
        </p>
      </div>
    );
  }

  const { card } = detalle;
  const colores = LEDGER_COLOR_MAP[card.color] ?? { dark: '#334155', main: '#475569', text: '#e2e8f0' };
  const maxMes = Math.max(...detalle.monthly.map(m => m.total), 0);
  const maxCategoria = detalle.byCategory[0]?.total ?? 0;

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <Volver />

      {/* La tarjeta, con su color y sus datos. */}
      <div
        className="rounded-2xl p-5 space-y-6"
        style={{ background: `linear-gradient(135deg, ${colores.dark}, ${colores.main})` }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-lg font-semibold text-tinta truncate">{card.name}</p>
            <p className="text-sm truncate" style={{ color: colores.text }}>
              {CARD_KIND_LABEL[card.kind]}
              {card.issuer && ` · ${card.issuer}`}
              {card.archived && ' · archivada'}
            </p>
          </div>
          <div className="flex gap-1 flex-shrink-0">
            <button
              onClick={() => setEditando(v => !v)}
              className="p-2 bg-black/20 hover:bg-black/30 text-white rounded-lg transition-colors"
              aria-label="Editar"
            >
              <Pencil className="w-4 h-4" />
            </button>
            <button
              onClick={archivar}
              disabled={ocupado}
              className="p-2 bg-black/20 hover:bg-black/30 disabled:opacity-50 text-white rounded-lg transition-colors"
              aria-label={card.archived ? 'Restaurar' : 'Archivar'}
            >
              {card.archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
            </button>
            {/* Con movimientos anotados no se borra: perderían con qué se pagaron.
                Ahí el camino es archivarla, que la saca de la lista sin tocar el
                historial. */}
            {detalle.countAllTime === 0 && (
              <button
                onClick={eliminar}
                disabled={ocupado}
                className="p-2 bg-black/20 hover:bg-peligro/85 disabled:opacity-50 text-white rounded-lg transition-colors"
                aria-label="Eliminar"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-end justify-between gap-3">
          <p className="text-xl text-tinta font-mono tracking-widest">
            ···· {card.last4 || '····'}
          </p>
          <p className="text-xs text-right" style={{ color: colores.text }}>
            {fmt.money(detalle.spentAllTime)} en total
            <br />
            <span className="opacity-80">{detalle.countAllTime} movimientos</span>
          </p>
        </div>
      </div>

      {error && (
        <p className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> <span>{error}</span>
        </p>
      )}

      {editando && (
        <CardForm
          card={card}
          onListo={async () => { setEditando(false); await cargar(); }}
          onCancelar={() => setEditando(false)}
        />
      )}

      {/* Lo que hay ahora en una cuenta de banco o en el efectivo. */}
      {detalle.saldo !== null && (
        <Link
          href="/cuadre"
          className="bg-panel border border-t-borde-luz border-linea hover:border-linea-fuerte rounded-2xl p-4 sm:p-5 flex items-center gap-3 transition-colors"
        >
          <div className="flex-1 min-w-0">
            <p className="text-xs text-tinta-2">{CUADRE.segunLaApp}</p>
            <p className="text-xl font-semibold text-tinta mt-1 truncate">{fmt.money(detalle.saldo)}</p>
          </div>
          <span className="text-xs font-medium text-tinta-2">{CUADRE.titulo}</span>
          <ChevronRight className="w-4 h-4 text-tinta-3 flex-shrink-0" />
        </Link>
      )}

      {/* Cuánto se debe, cuánto queda de cupo y cuándo vence. Va arriba del
          historial: es la pregunta con la que uno entra a una tarjeta de
          crédito, el gasto del mes viene después. */}
      {llevaSaldo(card) && detalle.balance && (
        <CardStatement
          card={card}
          balance={detalle.balance}
          payments={detalle.payments}
          mediosDePago={mediosDePago}
          onCambio={cargar}
        />
      )}

      {/* Cuántos días da para pagar según el día en que se use. Pegado al
          estado de cuenta porque sale de las mismas dos fechas, y antes del
          historial: es lo que se mira ANTES de comprar. */}
      {llevaSaldo(card) && card.statement_day != null && card.due_day != null && (
        <CardTimeline diaDeCorte={card.statement_day} diaDePago={card.due_day} hoy={fmt.today()} />
      )}

      {/* Mes */}
      <div className="flex items-center justify-center gap-1">
        <button onClick={() => moverMes(-1)} className="p-1 text-tinta-2 hover:text-tinta rounded transition-colors" aria-label="Mes anterior">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-sm text-tinta min-w-[140px] text-center">
          {fmt.monthLabel(`${mes}-01`)}
        </span>
        <button onClick={() => moverMes(1)} className="p-1 text-tinta-2 hover:text-tinta rounded transition-colors" aria-label="Mes siguiente">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Dos columnas en el teléfono, igual que en la lista: en un tercio de
          pantalla los montos salen cortados. */}
      <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="min-w-0">
          <p className="text-2xs sm:text-xs text-tinta-2">Gastado</p>
          <p className="text-lg sm:text-xl font-semibold text-tinta mt-1 truncate">{fmt.money(detalle.spent)}</p>
        </div>
        <div className="min-w-0">
          <p className="text-2xs sm:text-xs text-tinta-2">Movimientos</p>
          <p className="text-lg sm:text-xl font-semibold text-tinta mt-1">{detalle.count}</p>
        </div>
        <div className="min-w-0 col-span-2 sm:col-span-1">
          <p className="text-2xs sm:text-xs text-tinta-2">Promedio</p>
          <p className="text-lg sm:text-xl font-semibold text-tinta mt-1 truncate">{fmt.money(detalle.average)}</p>
        </div>
      </div>

      {/* Los últimos meses: un mes suelto no dice si la estás usando más. */}
      <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-3">
        <p className="text-sm font-medium text-tinta">Últimos meses</p>
        {maxMes === 0 ? (
          <p className="text-xs text-tinta-2 py-4 text-center">
            No hay gastos por acá en este período.
          </p>
        ) : (
          <div className="flex items-end gap-2 h-28">
            {detalle.monthly.map(m => (
              <div key={m.month} className="flex-1 flex flex-col items-center gap-1.5 min-w-0">
                <span className="text-3xs text-tinta-2 tabular-nums">
                  {m.total > 0 ? Math.round(m.total).toLocaleString(fmt.config.locale) : ''}
                </span>
                <div
                  className="w-full rounded-t transition-all"
                  style={{
                    // Un mínimo visible: con 1px de barra no se distingue un mes
                    // flojo de uno sin gastos, y son cosas distintas.
                    height: `${m.total > 0 ? Math.max((m.total / maxMes) * 100, 4) : 0}%`,
                    background: m.month === mes ? colores.main : 'rgb(var(--c-linea-fuerte))',
                  }}
                  title={`${m.month}: ${fmt.money(m.total)} en ${m.count} mov.`}
                />
                <span className={`text-3xs truncate w-full text-center ${m.month === mes ? 'text-tinta' : 'text-tinta-2'}`}>
                  {fmt.monthLabel(`${m.month}-01`).slice(0, 3)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* En qué se fue: la pregunta que sigue a "gasté tanto con esta tarjeta". */}
      {detalle.byCategory.length > 0 && (
        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-3">
          <p className="text-sm font-medium text-tinta">En qué se fue</p>
          <div className="space-y-2.5">
            {detalle.byCategory.map(c => (
              <div key={c.category} className="space-y-1">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="text-tinta truncate">{c.category}</span>
                  <span className="text-tinta-2 tabular-nums flex-shrink-0">
                    {fmt.money(c.total)} · {c.count}
                  </span>
                </div>
                <div className="h-1.5 bg-hundido rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${maxCategoria > 0 ? (c.total / maxCategoria) * 100 : 0}%`,
                      background: colores.main,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Solo en las cuentas de banco: es lo único que el lector sabe leer, y
          entrar desde acá le dice a la importación de qué cuenta tiene que ser
          el PDF (si es de otra, avisa en vez de anotarlo donde no va). */}
      {(card.kind === 'savings' || card.kind === 'checking') && (
        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-hundido rounded-xl flex items-center justify-center flex-shrink-0">
              <FileUp className="w-5 h-5 text-tinta-2" />
            </div>
            <div className="flex-1 min-w-0 flex flex-col gap-0.5">
              <p className="text-sm font-medium text-tinta">{ENTRADAS.tarjetaTitulo}</p>
              <p className="text-xs text-tinta-2">{ENTRADAS.tarjetaTexto}</p>
            </div>
          </div>
          <Link
            href={`/cards/importar?card=${card.id}`}
            className="w-full py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
          >
            <FileUp className="w-4 h-4" />
            {ENTRADAS.botonCompleto}
          </Link>
        </div>
      )}

      {/* Movimientos */}
      <div className="space-y-2">
        <p className="text-sm font-medium text-tinta">
          Movimientos del mes
          {movimientos.length > 0 && <span className="text-tinta-2"> · {movimientos.length}</span>}
        </p>
        {movimientos.length === 0 ? (
          <p className="text-xs text-tinta-2 py-6 text-center bg-panel border border-t-borde-luz border-linea rounded-2xl">
            Nada pagado por acá en {fmt.monthLabel(`${mes}-01`)}.
          </p>
        ) : (
          // Las mismas piezas que Movimientos: un gasto corregido desde acá
          // tiene que comportarse igual que corregido allá, y con el modal
          // completo se le puede cambiar hasta la tarjeta.
          <TransactionList
            transactions={movimientos}
            onEdit={t => { setTxEditando(t); setModalAbierto(true); }}
            onDelete={borrarMovimiento}
          />
        )}
      </div>

      {/* Lo que entró y salió sin ser gasto ni ingreso: sin esto la lista de
          arriba no explica el saldo. Los pagos de una de crédito ya están en su
          estado de cuenta. */}
      {!llevaSaldo(card) && detalle.traspasos.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-tinta">{CUADRE.traspasosTitulo}</p>
          <TransferList
            traspasos={detalle.traspasos} cards={cuentas}
            onEditar={t => { setTraspasoEditando(t); setModalAbierto(true); }}
            onBorrado={movimientoGuardado}
          />
        </div>
      )}

      <AddTransactionModal
        isOpen={modalAbierto}
        onClose={() => { setModalAbierto(false); setTxEditando(null); setTraspasoEditando(null); }}
        onSave={movimientoGuardado}
        editingTransaction={txEditando}
        traspasoEnEdicion={traspasoEditando}
      />
    </div>
  );
}

function Volver() {
  return (
    <Link
      href="/cards"
      className="inline-flex items-center gap-1.5 text-sm text-tinta-2 hover:text-tinta transition-colors"
    >
      <ArrowLeft className="w-4 h-4" /> Billetera
    </Link>
  );
}
