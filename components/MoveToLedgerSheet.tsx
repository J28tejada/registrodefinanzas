'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, ChevronDown, Loader2, X } from 'lucide-react';
import { useLedger } from './LedgerContext';
import { useCategoriesOf } from './CategoriesContext';
import { useFormatters } from './SettingsContext';
import { Category, LEDGER_COLOR_MAP, LedgerWithStats, Transaction, TransactionType } from '@/lib/types';
import { POR_ASIGNAR } from '@/lib/por-asignar';
import {
  CategoriaAlPasar, CategoriasAlPasar, eleccionInicial, etiquetaDeCategoria, explicarCategoria,
  losQueSePasan, PASE, PreviaDeTipo, previaDelPase, ResultadoDePase, textoDelBoton, textoDeLoElegido,
  textoDeLosQueYaEstan,
} from '@/lib/pasar-de-cuenta';

/** El valor del selector para "la misma que tienen": ninguna categoría se llama así. */
const MISMA = '__misma';

/**
 * La hoja para pasar movimientos a otra cuenta: a cuál, y con qué categoría.
 *
 * Con estado y con la red; lo que se dibuja está en `PanelDePase`, que es lo que
 * muestra la galería. Su gemelo es mobile/componentes/HojaDePase.tsx.
 */
export default function MoveToLedgerSheet({ movimientos, onCerrar, onPasados }: {
  movimientos: Transaction[];
  onCerrar: () => void;
  onPasados: (r: ResultadoDePase, destino: LedgerWithStats) => void;
}) {
  const { ledgers } = useLedger();
  const fmt = useFormatters();
  // Una cuenta donde ya están todos no es un destino.
  const cuentas = ledgers.filter(l => losQueSePasan(movimientos, l.id).length > 0);

  const [destinoId, setDestinoId] = useState(cuentas.length === 1 ? cuentas[0].id : '');
  const [elegidas, setElegidas] = useState<CategoriasAlPasar>({});
  const [pasando, setPasando] = useState(false);
  const [error, setError] = useState('');
  const { categorias, cargando, error: errorCats, refrescar } = useCategoriesOf(destinoId || null);

  const pasar = async (pedidas: CategoriasAlPasar) => {
    const destino = cuentas.find(l => l.id === destinoId);
    if (!destino) return;
    setPasando(true);
    setError('');
    try {
      const res = await fetch('/api/transactions/pasar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: losQueSePasan(movimientos, destino.id).map(m => m.id), ledger_id: destino.id, categorias: pedidas,
        }),
      });
      const datos = await res.json();
      if (!res.ok) { setError(datos.error ?? PASE.fallo); return; }
      refrescar();
      onPasados(datos as ResultadoDePase, destino);
    } catch {
      setError(PASE.fallo);
    } finally {
      setPasando(false);
    }
  };

  return (
    <PanelDePase
      movimientos={movimientos} cuentas={cuentas} destinoId={destinoId}
      onDestino={id => { setDestinoId(id); setElegidas({}); setError(''); }}
      categorias={categorias} cargando={cargando}
      elegidas={elegidas} onElegir={(tipo, c) => setElegidas(p => ({ ...p, [tipo]: c }))}
      dinero={fmt.money} pasando={pasando} error={error || (destinoId ? errorCats : '')}
      // Sin las categorías cargadas no se puede decir cuáles se van a crear.
      bloqueada={!!errorCats}
      onPasar={pasar} onCerrar={onCerrar}
    />
  );
}

/** Lo que se dibuja, solo con props. Con `enLinea` va suelto, para la galería. */
export function PanelDePase({
  movimientos, cuentas, destinoId, onDestino, categorias, cargando, elegidas, onElegir,
  dinero, pasando, error, bloqueada = false, onPasar, onCerrar, enLinea = false,
}: {
  movimientos: Transaction[];
  /** Las que sirven de destino. */
  cuentas: LedgerWithStats[];
  /** Vacío = todavía no se eligió. */
  destinoId: string;
  onDestino: (id: string) => void;
  /** Las de la cuenta elegida. */
  categorias: Category[];
  cargando: boolean;
  elegidas: CategoriasAlPasar;
  onElegir: (tipo: TransactionType, c: CategoriaAlPasar) => void;
  dinero: (n: number) => string;
  pasando: boolean;
  error: string;
  bloqueada?: boolean;
  onPasar: (categorias: CategoriasAlPasar) => void;
  onCerrar: () => void;
  enLinea?: boolean;
}) {
  const destino = cuentas.find(l => l.id === destinoId) ?? null;
  const aPasar = destino ? losQueSePasan(movimientos, destino.id) : [];
  const yaEstan = destino ? movimientos.length - aPasar.length : 0;
  const previas = destino && !cargando ? previaDelPase(aPasar, categorias) : [];
  const eleccionDe = (p: PreviaDeTipo) => elegidas[p.tipo] ?? eleccionInicial(p);
  const lista = !!destino && !cargando && !pasando && !bloqueada;

  // Escape cierra, como en las otras hojas; mientras se pasan, no.
  const cerrarRef = useRef(() => {});
  cerrarRef.current = () => { if (!pasando) onCerrar(); };
  useEffect(() => {
    if (enLinea) return;
    const alTeclear = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrarRef.current(); };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  }, [enLinea]);

  const panel = (
    <div
      className={`vidrio border border-t-borde-luz border-linea flex flex-col ${
        enLinea ? 'rounded-2xl' : 'relative w-full md:max-w-lg rounded-t-2xl md:rounded-2xl shadow-2xl max-h-[92vh]'
      }`}
      role={enLinea ? undefined : 'dialog'}
      aria-modal={enLinea ? undefined : true}
      aria-label={PASE.titulo}
    >
      <div className="px-5 py-4 border-b border-linea flex items-center justify-between gap-3">
        <h2 className="font-semibold text-tinta">{PASE.titulo}</h2>
        <button
          type="button"
          onClick={() => cerrarRef.current()}
          aria-label={PASE.cerrar}
          className="p-1 -m-1 text-tinta-2 hover:text-tinta transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-5">
        <p className="text-sm text-tinta">{textoDeLoElegido(movimientos, dinero)}</p>

        {cuentas.length === 0 ? (
          <p className="text-sm text-aviso">{PASE.sinOtraCuenta}</p>
        ) : (
          <div className="flex flex-col gap-1.5">
            <p className="text-xs text-tinta-2 font-medium">{PASE.cuenta}</p>
            {cuentas.map(l => {
              const esta = l.id === destinoId;
              return (
                <button
                  key={l.id}
                  type="button"
                  role="radio"
                  aria-checked={esta}
                  onClick={() => onDestino(l.id)}
                  disabled={pasando}
                  className={`w-full px-3 py-2.5 rounded-xl border flex items-center gap-3 text-left transition-colors ${
                    esta ? 'bg-elevado border-linea-fuerte shadow-sm' : 'bg-hundido border-transparent'
                  }`}
                >
                  <span className="w-4 h-4 rounded flex-shrink-0" style={{ backgroundColor: LEDGER_COLOR_MAP[l.color].main }} />
                  <span className="flex-1 min-w-0 text-sm text-tinta">{l.name}</span>
                  <span
                    className={`w-4 h-4 rounded-full border-2 flex items-center justify-center flex-shrink-0 ${
                      esta ? 'border-tinta' : 'border-tinta-3'
                    }`}
                  >
                    {esta && <span className="w-2 h-2 rounded-full bg-tinta" />}
                  </span>
                </button>
              );
            })}
            {destino && destino.memberCount > 1 && <p className="text-xs text-aviso">{PASE.compartida}</p>}
            {destino && yaEstan > 0 && (
              <p className="text-xs text-tinta-2">{textoDeLosQueYaEstan(yaEstan, destino.name)}</p>
            )}
          </div>
        )}

        {destino && cargando && <p className="text-xs text-tinta-2">{PASE.cargando}</p>}

        {previas.map(p => (
          <SelectorDeCategoria
            key={p.tipo}
            previa={p}
            etiqueta={etiquetaDeCategoria(p.tipo, previas.length > 1)}
            categorias={categorias}
            cuenta={destino?.name ?? ''}
            eleccion={eleccionDe(p)}
            onElegir={c => onElegir(p.tipo, c)}
          />
        ))}

        {cuentas.length > 0 && <p className="text-xs text-tinta-2">{PASE.nota}</p>}

        {error && (
          <div className="flex items-center gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span className="flex-1 min-w-0">{error}</span>
          </div>
        )}
      </div>

      {/* pb-safe: en un teléfono la hoja llega al borde, y sin el margen los
          botones quedan debajo de la barra de gestos. */}
      <div className={`px-5 pt-4 border-t border-linea flex gap-3 ${enLinea ? 'pb-4' : 'pb-safe'}`}>
        <button
          type="button"
          onClick={() => cerrarRef.current()}
          disabled={pasando}
          className="flex-1 py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm transition-colors"
        >
          {PASE.cancelar}
        </button>
        <button
          type="button"
          onClick={() => onPasar(Object.fromEntries(previas.map(p => [p.tipo, eleccionDe(p)])))}
          disabled={!lista}
          className="flex-[2] py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
        >
          {pasando && <Loader2 className="w-4 h-4 animate-spin" />}
          {pasando ? PASE.pasando : textoDelBoton(aPasar.length)}
        </button>
      </div>
    </div>
  );

  if (enLinea) return panel;

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={() => cerrarRef.current()} />
      {panel}
    </div>
  );
}

/** La categoría que les queda allá a los de un tipo y, si tiene, la subcategoría. */
function SelectorDeCategoria({ previa, etiqueta, categorias, cuenta, eleccion, onElegir }: {
  previa: PreviaDeTipo;
  etiqueta: string;
  categorias: Category[];
  /** El nombre de la cuenta a la que van. */
  cuenta: string;
  eleccion: CategoriaAlPasar;
  onElegir: (c: CategoriaAlPasar) => void;
}) {
  const principales = categorias.filter(c => c.type === previa.tipo && !c.parent_id);
  const elegida = eleccion.modo === 'elegida' ? eleccion : null;
  const actual = elegida ? principales.find(c => c.name === elegida.category) : undefined;
  const subs = actual
    ? categorias.filter(c => c.parent_id === actual.id).sort((a, b) => a.name.localeCompare(b.name, 'es'))
    : [];
  const explicacion = explicarCategoria(previa, eleccion, cuenta);
  const clase = 'w-full bg-hundido border border-linea-fuerte rounded-lg pl-3 pr-8 py-2.5 text-sm text-tinta appearance-none focus:outline-none focus:border-tinta-3';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`pase-categoria-${previa.tipo}`} className="text-xs text-tinta-2 font-medium">{etiqueta}</label>
        <div className="relative">
          <select
            id={`pase-categoria-${previa.tipo}`}
            value={elegida ? elegida.category : MISMA}
            onChange={e => onElegir(e.target.value === MISMA
              ? { modo: 'misma' }
              : { modo: 'elegida', category: e.target.value, subcategory: null })}
            className={clase}
          >
            {/* Con todos en "Por asignar", "la misma" sería esa: no hace falta dos veces. */}
            {previa.conCategoria > 0 && <option value={MISMA}>{PASE.misma}</option>}
            <option value={POR_ASIGNAR}>{POR_ASIGNAR}</option>
            {principales.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
          </select>
          <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
        </div>
        {explicacion && <p className="text-xs text-tinta-2">{explicacion}</p>}
      </div>

      {actual && subs.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`pase-subcategoria-${previa.tipo}`} className="text-xs text-tinta-2 font-medium">{PASE.subcategoria}</label>
          <div className="relative">
            <select
              id={`pase-subcategoria-${previa.tipo}`}
              value={elegida?.subcategory ?? ''}
              onChange={e => onElegir({ modo: 'elegida', category: actual.name, subcategory: e.target.value || null })}
              className={clase}
            >
              <option value="">{PASE.sinSubcategoria}</option>
              {subs.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
            </select>
            <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
          </div>
        </div>
      )}
    </div>
  );
}
