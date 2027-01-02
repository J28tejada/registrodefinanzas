'use client';

import { ChevronDown } from 'lucide-react';
import { Card, CARD_GROUPS } from '@/lib/types';

/**
 * Elegir un medio de la Billetera, agrupado. Lo usan el formulario de un
 * movimiento (con qué se pagó, a dónde entró) y el de un traspaso (las dos
 * puntas). En el teléfono eso ya lo hace `Selector`, con sus grupos.
 */
export default function CardSelect({ cards, value, onChange, vacio }: {
  cards: Pick<Card, 'id' | 'name' | 'kind' | 'last4'>[];
  value: string;
  onChange: (id: string) => void;
  /** Lo que dice cuando no hay ninguno elegido. */
  vacio: string;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 pr-8 text-tinta focus:outline-none focus:border-tinta-3 text-sm appearance-none"
      >
        <option value="">{vacio}</option>
        {CARD_GROUPS.map(({ titulo, kinds }) => {
          const delGrupo = cards.filter(c => kinds.includes(c.kind));
          if (delGrupo.length === 0) return null;
          return (
            <optgroup key={titulo} label={titulo}>
              {delGrupo.map(c => (
                <option key={c.id} value={c.id}>
                  {c.name}{c.last4 ? ` ···· ${c.last4}` : ''}
                </option>
              ))}
            </optgroup>
          );
        })}
      </select>
      <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
    </div>
  );
}
