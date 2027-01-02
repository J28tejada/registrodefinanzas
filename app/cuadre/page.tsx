'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, ArrowLeftRight, ChevronRight, Loader2, Plus, Scale, Trash2 } from 'lucide-react';
import AccountCheck from '@/components/AccountCheck';
import AddTransactionModal from '@/components/AddTransactionModal';
import BalancesForm from '@/components/BalancesForm';
import CardSelect from '@/components/CardSelect';
import TransferList from '@/components/TransferList';
import { useFormatters } from '@/components/SettingsContext';
import { useLedger } from '@/components/LedgerContext';
import type { Card, Transaction, Traspaso } from '@/lib/types';
import {
  borradorDeDiferencia, borradorDePista, type Cuadre, type CuentaEnCuadre, type MovimientoDeCuenta, type Pista,
} from '@/lib/cuadre';
import {
  CUADRE, loQueFalta, preguntaDeCuenta, resumenDelDia, textoDeDiferencia, textoDelMomento, TRASPASO,
} from '@/lib/cuadre-textos';
import { controlDeCarga } from '@/lib/carga';

/** Cuántos movimientos sin cuenta se listan antes de pedir el resto. */
const SIN_CUENTA_A_LA_VISTA = 8;

/**
 * El cuadre: lo que dice el banco contra lo que dice la app, cuenta por cuenta.
 *
 * El orden es el de las preguntas: qué falta para empezar, cómo está cada
 * cuenta, qué no dice de dónde salió, qué se movió entre cuentas y cómo dio las
 * otras veces. Su gemelo es mobile/app/cuadre.tsx.
 */
export default function CuadrePage() {
  const fmt = useFormatters();
  const { transactionVersion, notifyTransactionSaved, refreshLedgers, refrescarInicio, nuevoMovimiento } = useLedger();

  const [cuadre, setCuadre] = useState<Cuadre | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [cargando, setCargando] = useState(true);
  const [pedirCarga] = useState(() => controlDeCarga(setCargando));
  const [error, setError] = useState('');
  const [formulario, setFormulario] = useState<'inicio' | 'cuadre' | null>(null);
  const [todosLosSueltos, setTodosLosSueltos] = useState(false);
  const [tx, setTx] = useState<Transaction | null>(null);
  const [traspaso, setTraspaso] = useState<Traspaso | null>(null);

  const cargar = useCallback(async () => {
    const carga = pedirCarga('cuadre');
    let ok = false;
    try {
      const res = await fetch('/api/cuadre');
      const datos = await res.json();
      if (!carga.vigente()) return;
      if (!res.ok) { setError(datos.error ?? CUADRE.noCargo); return; }
      setError('');
      setCuadre(datos.cuadre);
      setCards(datos.cards);
      ok = true;
    } catch {
      if (carga.vigente()) setError(CUADRE.noCargo);
    } finally {
      carga.terminar(ok);
    }
  }, [pedirCarga]);

  useEffect(() => { cargar(); }, [cargar, transactionVersion]);

  const guardado = () => { notifyTransactionSaved(); refreshLedgers(); };

  const abrirMovimiento = async (id: string) => {
    const res = await fetch(`/api/transactions/${id}`);
    if (res.ok) setTx(await res.json()); else cargar();
  };

  const abrirPista = async (p: Pista, c: CuentaEnCuadre) => {
    if (p.ref.tipo === 'movimiento') { await abrirMovimiento(p.ref.id); return; }
    if (p.ref.tipo !== 'aviso') {
      const res = await fetch(`/api/traspasos?${new URLSearchParams({ clase: p.ref.tipo, id: p.ref.id })}`);
      if (res.ok) setTraspaso(await res.json()); else cargar();
      return;
    }
    const { tipo, borrador } = borradorDePista(p, c.id, CUADRE.descripcionDelCargo);
    nuevoMovimiento(tipo, borrador, nuevo => {
      if (!nuevo || !borrador.email_id) return;
      fetch(`/api/email/pendientes/${borrador.email_id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ estado: 'anotado', transaction_id: nuevo.id }),
      }).then(cargar, cargar);
    });
  };

  const anotarDiferencia = (c: CuentaEnCuadre) => {
    const b = borradorDeDiferencia(c, CUADRE.descripcionDelAjuste);
    if (b) nuevoMovimiento(b.tipo, b.borrador);
  };

  const unir = async (debitoId: string, cuentaId: string) => {
    setError('');
    const res = await fetch(`/api/cards/${debitoId}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account_id: cuentaId }),
    });
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? CUADRE.noSeGuardo); return; }
    refrescarInicio();
    cargar();
  };

  const borrarDia = async (fecha: string) => {
    if (!confirm(CUADRE.confirmarBorrarDia)) return;
    await fetch(`/api/cuadre?fecha=${fecha}`, { method: 'DELETE' });
    cargar();
  };

  if (cargando && !cuadre) {
    return (
      <div className="max-w-2xl mx-auto pt-14 md:pt-0 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-tinta-2" />
      </div>
    );
  }

  const cuentas = cuadre?.cuentas ?? [];
  const conInicio = cuentas.filter(c => c.inicio !== null);
  const falta = loQueFalta(cuentas);
  const deBanco = cards.filter(c => !c.archived && (c.kind === 'checking' || c.kind === 'savings'));
  const sueltos = cuadre?.sinCuenta ?? [];
  const caja = 'bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-3';

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-tinta">{CUADRE.titulo}</h1>
          <p className="text-tinta-2 text-sm">{CUADRE.subtitulo}</p>
        </div>
        {conInicio.length > 0 && (
          <button
            onClick={() => setFormulario(f => (f === 'cuadre' ? null : 'cuadre'))}
            className="px-3 py-2 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5 flex-shrink-0"
          >
            <Scale className="w-4 h-4" /> {CUADRE.hacer}
          </button>
        )}
      </div>

      {error && (
        <p className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> <span>{error}</span>
        </p>
      )}
      {cuadre?.faltaMigracion && (
        <p className="text-aviso text-sm bg-aviso/10 border border-aviso/20 rounded-xl px-4 py-3">{CUADRE.faltaMigracion}</p>
      )}

      {formulario && (
        <BalancesForm
          key={formulario}
          para={formulario}
          // Para empezar, solo las que faltan; si no falta ninguna, es que se vino a cambiarlos.
          cuentas={formulario === 'cuadre' ? conInicio : falta ? cuentas.filter(c => !c.inicio) : cuentas}
          onListo={() => { setFormulario(null); refrescarInicio(); guardado(); }}
          onCancelar={() => setFormulario(null)}
        />
      )}

      {/* Lo que falta para que el cuadre sirva */}
      {cuadre && !cuadre.faltaMigracion && formulario !== 'inicio' && (falta || cuentas.length === 0) && (
        <div className={caja}>
          <p className="text-sm font-medium text-tinta">{CUADRE.empezarTitulo}</p>
          <p className="text-xs text-tinta-2">{cuentas.length === 0 ? CUADRE.sinCuentas : CUADRE.empezarTexto}</p>
          {falta && <p className="text-xs text-aviso">{falta}</p>}
          {cuentas.length === 0 ? (
            <Link href="/cards" className="block text-center w-full py-2.5 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors">
              {CUADRE.irABilletera}
            </Link>
          ) : (
            <button
              onClick={() => setFormulario('inicio')}
              className="w-full py-2.5 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors"
            >
              {CUADRE.ponerInicio}
            </button>
          )}
        </div>
      )}

      {cuadre && cuadre.debitosSinCuenta.length > 0 && deBanco.length > 0 && (
        <div className={caja}>
          <p className="text-sm font-medium text-tinta">{CUADRE.debitosTitulo}</p>
          {cuadre.debitosSinCuenta.map(d => (
            <div key={d.id} className="space-y-1">
              <p className="text-xs text-tinta-2">{d.name}{d.last4 && ` ···· ${d.last4}`}</p>
              <CardSelect cards={deBanco} value="" onChange={id => { if (id) unir(d.id, id); }} vacio={TRASPASO.elegir} />
            </div>
          ))}
        </div>
      )}

      {cuentas.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-tinta-2 px-1">{CUADRE.cuentasTitulo}</p>
          {cuentas.map(c => (
            <AccountCheck
              // Con el estado en la clave: la que pasa a no dar se abre sola.
              key={`${c.id}-${c.estado}`} cuenta={c}
              onPista={p => abrirPista(p, c)} onAnotarDiferencia={() => anotarDiferencia(c)}
            />
          ))}
          {conInicio.length > 0 && !falta && (
            <button
              onClick={() => setFormulario('inicio')}
              className="text-xs text-tinta-2 hover:text-tinta px-1 transition-colors"
            >
              {CUADRE.editarInicio}
            </button>
          )}
        </div>
      )}

      {sueltos.length > 0 && (
        <div className={caja}>
          <div className="space-y-1">
            <p className="text-sm font-medium text-tinta">{CUADRE.sinCuentaTitulo} · {sueltos.length}</p>
            <p className="text-xs text-tinta-2">{CUADRE.sinCuentaTexto}</p>
          </div>
          <ul>
            {(todosLosSueltos ? sueltos : sueltos.slice(0, SIN_CUENTA_A_LA_VISTA)).map(m => (
              <Suelto key={m.ref_id} m={m} onAbrir={() => abrirMovimiento(m.ref_id)} />
            ))}
          </ul>
          {sueltos.length > SIN_CUENTA_A_LA_VISTA && (
            <button
              onClick={() => setTodosLosSueltos(v => !v)}
              className="text-xs font-medium text-tinta hover:text-tinta-2 transition-colors"
            >
              {todosLosSueltos ? CUADRE.verMenos : `${CUADRE.verTodas} (${sueltos.length})`}
            </button>
          )}
        </div>
      )}

      {cuadre && !cuadre.faltaMigracion && cards.length > 1 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3 px-1">
            <p className="text-xs font-medium text-tinta-2">{CUADRE.traspasosTitulo}</p>
            <button
              onClick={() => nuevoMovimiento('traspaso')}
              className="flex items-center gap-1 text-xs font-medium text-tinta hover:text-tinta-2 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" /> {TRASPASO.nuevo}
            </button>
          </div>
          {cuadre.traspasos.length > 0 ? (
            <TransferList traspasos={cuadre.traspasos} cards={cards} onEditar={setTraspaso} onBorrado={guardado} />
          ) : (
            <p className="text-xs text-tinta-2 py-6 px-4 text-center bg-panel border border-t-borde-luz border-linea rounded-2xl">
              <ArrowLeftRight className="w-5 h-5 mx-auto mb-2 text-tinta-3" />
              {CUADRE.traspasosVacio}
            </p>
          )}
        </div>
      )}

      {conInicio.length > 0 && cuadre && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-tinta-2 px-1">{CUADRE.historialTitulo}</p>
          {cuadre.historial.length === 0 && (
            <p className="text-xs text-tinta-2 py-6 text-center bg-panel border border-t-borde-luz border-linea rounded-2xl">
              {CUADRE.historialVacio}
            </p>
          )}
          {cuadre.historial.map(d => (
            <div key={d.fecha} className={caja}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-tinta">{textoDelMomento(d, fmt)}</p>
                  <p className="text-xs text-tinta-2">{resumenDelDia(d)}</p>
                </div>
                <button
                  onClick={() => borrarDia(d.fecha)}
                  aria-label={CUADRE.borrarDia}
                  className="p-1.5 text-tinta-2 hover:text-peligro hover:bg-peligro/10 rounded-lg transition-colors flex-shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
              <ul className="space-y-2">
                {d.renglones.map(r => (
                  <li key={r.card_id} className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm text-tinta truncate">{r.name}</p>
                      <p className={`text-xs ${r.diferencia === 0 ? 'text-acento' : r.diferencia === null ? 'text-tinta-2' : 'text-aviso'}`}>
                        {r.diferencia === null ? CUADRE.sinInicio
                          : textoDeDiferencia(r, cuentas.find(c => c.id === r.card_id)?.kind ?? 'checking', fmt)}
                      </p>
                    </div>
                    <p className="text-sm text-tinta tabular-nums flex-shrink-0">{fmt.money(r.real / 100)}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <AddTransactionModal
        isOpen={tx !== null || traspaso !== null}
        onClose={() => { setTx(null); setTraspaso(null); }}
        onSave={guardado}
        editingTransaction={tx}
        traspasoEnEdicion={traspaso}
      />
    </div>
  );
}

/** Un movimiento que no dice de qué cuenta es: tocarlo lo abre para ponérsela. */
function Suelto({ m, onAbrir }: { m: MovimientoDeCuenta; onAbrir: () => void }) {
  const fmt = useFormatters();
  return (
    <li className="border-b border-linea last:border-b-0">
      <button onClick={onAbrir} className="w-full py-2.5 flex items-center gap-3 text-left">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-tinta truncate">{m.descripcion || m.categoria}</p>
          <p className="text-xs text-tinta-2 mt-0.5">
            {fmt.date(m.fecha)} · <span className="text-aviso font-medium">{preguntaDeCuenta(m.entra ? 'income' : 'expense')}</span>
          </p>
        </div>
        <p className={`text-sm font-medium tabular-nums flex-shrink-0 ${m.entra ? 'text-acento' : 'text-tinta'}`}>
          {m.entra ? '+' : '−'}{fmt.money(m.centavos / 100)}
        </p>
        <ChevronRight className="w-4 h-4 text-tinta-3 flex-shrink-0" />
      </button>
    </li>
  );
}
