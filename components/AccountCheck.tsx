'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronDown, ChevronRight, CircleAlert, CircleDashed } from 'lucide-react';
import { useFormatters } from './SettingsContext';
import { CARD_KIND_LABEL, LEDGER_COLOR_MAP } from '@/lib/types';
import { nombreConDigitos, type CuentaEnCuadre, type Pista } from '@/lib/cuadre';
import {
  consejosDe, CUADRE, estadoEnPalabras, fechaDePista, montoConSigno, montoDePista, motivoDePista, textoDelMomento,
} from '@/lib/cuadre-textos';

/** Cuántas pistas se ven antes de pedir el resto. */
const A_LA_VISTA = 6;

/**
 * Una cuenta del cuadre: cuánto hay según la app, cómo dio la última vez y, si
 * no dio, qué puede ser. La que no cuadra viene abierta: es a lo que se entra.
 *
 * Solo dibuja; abrir un movimiento o anotar lo que falta lo hace la pantalla.
 * Su gemelo es mobile/componentes/CuentaDelCuadre.tsx.
 */
export default function AccountCheck({ cuenta: c, onPista, onAnotarDiferencia }: {
  cuenta: CuentaEnCuadre;
  onPista: (p: Pista) => void;
  onAnotarDiferencia: () => void;
}) {
  const fmt = useFormatters();
  const noDa = c.estado === 'no-cuadra' && c.ultimo !== null;
  const [abierta, setAbierta] = useState(noDa);
  const [todas, setTodas] = useState(false);
  const colores = LEDGER_COLOR_MAP[c.color];
  const visibles = todas ? c.pistas : c.pistas.slice(0, A_LA_VISTA);
  const plata = (centavos: number) => montoConSigno(centavos, fmt);

  const Icono = c.estado === 'cuadra' ? Check : noDa ? CircleAlert : CircleDashed;
  const tono = c.estado === 'cuadra' ? 'text-acento' : noDa || c.estado === 'sin-inicio' ? 'text-aviso' : 'text-tinta-2';

  return (
    <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl">
      <button
        type="button"
        onClick={() => setAbierta(v => !v)}
        aria-expanded={abierta}
        className="w-full p-4 space-y-2 text-left"
      >
        <div className="flex items-center gap-3">
          <div
            className="w-11 h-8 rounded-md flex-shrink-0"
            style={{ background: `linear-gradient(to right, ${colores.dark} 35%, ${colores.main} 35%)` }}
            aria-hidden
          />
          {/* Sin cortar: los últimos cuatro son lo que distingue dos cuentas del
              mismo banco, y van al final. */}
          <p className="flex-1 min-w-0 text-sm font-medium text-tinta">{nombreConDigitos(c)}</p>
          {c.saldo !== null && (
            <div className="text-right flex-shrink-0">
              <p className="text-sm font-semibold text-tinta tabular-nums">{plata(c.saldo)}</p>
              <p className="text-2xs text-tinta-2">{CUADRE.segunLaApp}</p>
            </div>
          )}
          <ChevronDown className={`w-4 h-4 text-tinta-3 flex-shrink-0 transition-transform ${abierta ? 'rotate-180' : ''}`} />
        </div>
        {/* En su propio renglón: al lado del saldo, en un teléfono, se partía en cuatro. */}
        <p className={`flex items-start gap-1 text-xs ${tono}`}>
          <Icono className="w-3.5 h-3.5 mt-px flex-shrink-0" />
          <span>{estadoEnPalabras(c, fmt)}</span>
        </p>
      </button>

      {abierta && (
        <div className="border-t border-linea p-4 space-y-4">
          {c.ultimo && c.ultimo.app !== null && c.ultimo.diferencia !== null && (
            <div className="space-y-2">
              <p className="text-xs text-tinta-2">{textoDelMomento(c.ultimo, fmt)}</p>
              {/* Uno debajo del otro, alineados: así se restan con la vista, y un
                  monto de cinco cifras no se corta en un teléfono. */}
              <div className="bg-hundido rounded-lg px-3 py-2.5 space-y-1.5">
                {([
                  [CUADRE.banco, plata(c.ultimo.real)], [CUADRE.app, plata(c.ultimo.app)],
                  [CUADRE.diferencia, plata(c.ultimo.diferencia)],
                ] as const).map(([etiqueta, monto], i) => (
                  <div key={etiqueta} className="flex items-baseline justify-between gap-3">
                    <p className="text-xs text-tinta-2">{etiqueta}</p>
                    <p className={`text-sm font-medium tabular-nums ${i === 2 ? tono : 'text-tinta'}`}>{monto}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {noDa && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-tinta">{CUADRE.queRevisar}</p>
              {c.pistas.length === 0 && <p className="text-xs text-tinta-2">{CUADRE.nadaQueMostrar}</p>}
              <ul className="space-y-1.5">
                {visibles.map(p => (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => onPista(p)}
                      className={`w-full text-left rounded-lg px-3 py-2.5 border transition-colors ${
                        p.cuadra ? 'bg-acento/10 border-acento/30' : 'bg-hundido border-transparent hover:border-linea-fuerte'
                      }`}
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="text-sm text-tinta min-w-0 truncate">{p.titulo}</span>
                        <span className="text-sm text-tinta tabular-nums flex-shrink-0">{montoDePista(p, fmt)}</span>
                      </span>
                      <span className="block text-xs text-tinta-2 mt-0.5">{fechaDePista(p, fmt)}</span>
                      <span className="block text-xs text-tinta-2 mt-0.5">{motivoDePista(p, fmt)}</span>
                      {p.cuadra && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-acento mt-1">
                          <Check className="w-3.5 h-3.5" /> {p.juntas ? CUADRE.entreTodas : CUADRE.estaEs}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
              {c.pistas.length > A_LA_VISTA && (
                <button
                  type="button" onClick={() => setTodas(v => !v)}
                  className="text-xs font-medium text-tinta hover:text-tinta-2 transition-colors"
                >
                  {todas ? CUADRE.verMenos : `${CUADRE.verTodas} (${c.pistas.length})`}
                </button>
              )}
              <ul className="space-y-1 pt-1">
                {consejosDe(c.kind, c.ultimo?.diferencia ?? 0).map(t => (
                  <li key={t} className="text-xs text-tinta-2">{t}</li>
                ))}
              </ul>
              <button
                type="button" onClick={onAnotarDiferencia}
                className="w-full py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm font-medium transition-colors"
              >
                {CUADRE.anotarDiferencia}
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-tinta-2 min-w-0 truncate">
              {CARD_KIND_LABEL[c.kind]}{c.debitos.length > 0 && ` · ${c.debitos.join(', ')}`}
            </p>
            <Link href={`/cards/${c.id}`} className="text-xs font-medium text-tinta hover:text-tinta-2 flex items-center gap-1 flex-shrink-0 transition-colors">
              {CUADRE.verCuenta} <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
