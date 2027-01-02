'use client';

import { useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { useFormatters } from './SettingsContext';
import { horaDeAhora } from '@/lib/format';
import { nombreConDigitos, type CuentaEnCuadre } from '@/lib/cuadre';
import { CUADRE, etiquetaDelSaldo, SALDO_INICIAL } from '@/lib/cuadre-textos';

/**
 * El saldo de varias cuentas mirado en un mismo momento. Sirve para las dos
 * cosas: con cuánto se empieza (`inicio`) y lo que dice el banco en un cuadre.
 *
 * Lo que se deja vacío no se guarda: se puede cuadrar hoy una cuenta y mañana
 * las otras. Su gemelo es mobile/componentes/FormularioDeSaldos.tsx.
 */
export default function BalancesForm({ cuentas, para, onListo, onCancelar }: {
  cuentas: CuentaEnCuadre[];
  para: 'inicio' | 'cuadre';
  onListo: () => void;
  onCancelar: () => void;
}) {
  const fmt = useFormatters();
  const ahora = () => horaDeAhora(fmt.config.timezone);
  const [fecha, setFecha] = useState(fmt.today());
  const [hora, setHora] = useState(ahora);
  const [saldos, setSaldos] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const puestos = Object.entries(saldos).filter(([, v]) => v.trim() !== '');

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setGuardando(true);
    setError('');
    try {
      const res = await fetch(para === 'inicio' ? '/api/cuadre/inicio' : '/api/cuadre', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fecha, hora, saldos: puestos.map(([card_id, saldo]) => ({ card_id, saldo })) }),
      });
      const datos = await res.json();
      if (!res.ok) { setError(datos.error ?? CUADRE.noSeGuardo); return; }
      onListo();
    } catch {
      setError(CUADRE.noSeGuardo);
    } finally {
      setGuardando(false);
    }
  };

  const campo = 'w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3';

  return (
    <form onSubmit={guardar} className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="space-y-1">
        <p className="text-sm font-medium text-tinta">{para === 'inicio' ? CUADRE.ponerInicio : CUADRE.hacer}</p>
        <p className="text-xs text-tinta-2">{para === 'inicio' ? SALDO_INICIAL.explica : CUADRE.ayuda}</p>
        <p className="text-xs text-tinta-2">{CUADRE.ayudaDisponible}</p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-tinta-2">{CUADRE.fecha}</label>
          <input
            type="date" value={fecha} max={fmt.today()} required
            // De un día que ya pasó no se sabe la hora: cuenta hasta el final.
            onChange={e => { setFecha(e.target.value); setHora(e.target.value === fmt.today() ? ahora() : ''); }}
            className={campo}
          />
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-tinta-2">{CUADRE.hora}</label>
          <input type="time" value={hora} onChange={e => setHora(e.target.value)} className={campo} />
        </div>
      </div>

      <div className="space-y-3">
        {cuentas.map(c => (
          <div key={c.id} className="space-y-1">
            <label className="text-sm text-tinta">
              {nombreConDigitos(c)}
              <span className="text-xs text-tinta-2"> · {etiquetaDelSaldo(c.kind)}</span>
            </label>
            <input
              type="number" step="0.01" inputMode="decimal"
              value={saldos[c.id] ?? ''}
              onChange={e => setSaldos(s => ({ ...s, [c.id]: e.target.value }))}
              placeholder={para === 'inicio' && c.inicio ? fmt.money(c.inicio.saldo / 100) : '0.00'}
              className={campo}
            />
          </div>
        ))}
      </div>

      {error && (
        <p className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> <span>{error}</span>
        </p>
      )}

      <div className="flex gap-2">
        <button
          type="button" onClick={onCancelar}
          className="flex-1 py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm transition-colors"
        >
          {CUADRE.cancelar}
        </button>
        <button
          type="submit" disabled={guardando || puestos.length === 0}
          className="flex-1 py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
        >
          {guardando && <Loader2 className="w-4 h-4 animate-spin" />}
          {guardando ? CUADRE.guardando : CUADRE.guardar}
        </button>
      </div>
    </form>
  );
}
