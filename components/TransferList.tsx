'use client';

import { useState } from 'react';
import { ArrowLeftRight, Trash2 } from 'lucide-react';
import { useFormatters } from './SettingsContext';
import type { Traspaso } from '@/lib/types';
import { rutaDelTraspaso, textoDelMomento, TRASPASO } from '@/lib/cuadre-textos';

/**
 * Los traspasos entre cuentas propias, con la misma forma que la lista de
 * movimientos: tocar la fila la edita. El monto va sin signo ni color, porque no
 * entró ni salió plata: cambió de lugar.
 *
 * Su gemelo es mobile/componentes/ListaDeTraspasos.tsx.
 */
export default function TransferList({ traspasos, cards, onEditar, onBorrado }: {
  traspasos: Traspaso[];
  cards: { id: string; name: string; last4: string }[];
  onEditar: (t: Traspaso) => void;
  onBorrado: () => void;
}) {
  const fmt = useFormatters();
  const [error, setError] = useState('');

  const borrar = async (t: Traspaso) => {
    if (!confirm(TRASPASO.confirmarBorrar)) return;
    setError('');
    const res = await fetch(`/api/traspasos?${new URLSearchParams({ clase: t.clase, id: t.id })}`, { method: 'DELETE' });
    if (!res.ok) { setError((await res.json().catch(() => null))?.error ?? TRASPASO.noSeElimino); return; }
    onBorrado();
  };

  return (
    <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl px-3">
      {error && <p className="text-xs text-peligro px-1 pt-3">{error}</p>}
      {traspasos.map(t => (
        <div
          key={`${t.clase}-${t.id}`}
          onClick={() => onEditar(t)}
          className="border-b border-linea last:border-b-0 hover:bg-hundido px-1 py-3 flex items-center gap-3 transition-colors cursor-pointer"
        >
          <div className="w-8 h-8 rounded-full bg-info/20 flex items-center justify-center flex-shrink-0">
            <ArrowLeftRight className="w-4 h-4 text-info" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm text-tinta font-medium truncate">{rutaDelTraspaso(t, cards)}</p>
            <p className="text-xs text-tinta-2 mt-0.5 truncate">
              {textoDelMomento({ fecha: t.date, hora: t.hora }, fmt)}{t.notes && ` · ${t.notes}`}
            </p>
          </div>
          <p className="font-medium tabular-nums text-tinta flex-shrink-0">{fmt.money(t.amount)}</p>
          <button
            onClick={e => { e.stopPropagation(); borrar(t); }}
            aria-label={TRASPASO.borrar}
            className="p-1.5 text-tinta-2 hover:text-peligro hover:bg-peligro/10 rounded-lg transition-colors flex-shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
