'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CreditCard, Plus, AlertCircle, ChevronLeft, ChevronRight, ChevronRight as Flecha, FileUp, Scale,
} from 'lucide-react';
import CardForm from '@/components/CardForm';
import CardAlerts from '@/components/CardAlerts';
import { budgetTone } from '@/components/BudgetBar';
import { useFormatters } from '@/components/SettingsContext';
import { useLedger } from '@/components/LedgerContext';
import { CardWithUsage, CARD_GROUPS, CARD_KIND_LABEL, LEDGER_COLOR_MAP, llevaSaldo } from '@/lib/types';
import { avisosDeTarjetas } from '@/lib/tarjetas';
import { resumenDeDiasParaPagar } from '@/lib/linea-de-tiempo';
import { ENTRADAS } from '@/lib/extractos/textos-plan';
import { controlDeCarga } from '@/lib/carga';
import { CUADRE } from '@/lib/cuadre-textos';

export default function CardsPage() {
  const fmt = useFormatters();
  const { transactionVersion } = useLedger();

  const [mes, setMes] = useState<string>(() => fmt.today().slice(0, 7));
  const [cards, setCards] = useState<CardWithUsage[]>([]);
  const [verArchivadas, setVerArchivadas] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [pedirCarga] = useState(() => controlDeCarga(setCargando));
  const [error, setError] = useState('');
  const [creando, setCreando] = useState(false);

  const cargar = useCallback(async () => {
    const carga = pedirCarga(`${mes}|${verArchivadas}`);
    let ok = false;
    setError('');
    try {
      const params = new URLSearchParams({ month: mes });
      if (verArchivadas) params.set('archivadas', '1');
      const res = await fetch(`/api/cards?${params}`);
      const datos = await res.json();
      if (!carga.vigente()) return;
      if (!res.ok) { setError(datos.error ?? 'No se pudo cargar la billetera'); return; }
      setCards(datos.cards ?? []);
      ok = true;
    } catch (err) {
      if (!carga.vigente()) return;
      setError(err instanceof Error ? err.message : 'No se pudo cargar la billetera');
    } finally {
      carga.terminar(ok);
    }
  }, [mes, verArchivadas, pedirCarga]);

  useEffect(() => { cargar(); }, [cargar, transactionVersion]);

  const moverMes = (delta: number) => {
    const [a, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 1 + delta, 1));
    setMes(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };

  // El saldo y las fechas ya vienen calculados de la API; acá solo se filtra
  // qué vence pronto.
  const avisos = avisosDeTarjetas(
    cards, new Map(cards.filter(c => c.balance).map(c => [c.id, c.balance!])),
  );

  const total = cards.reduce((s, c) => s + c.gastoDelMes, 0);
  const activas = cards.filter(c => !c.archived);
  // La que más pesa en el mes: es la respuesta a "¿con qué estoy gastando?".
  const lider = cards.reduce<CardWithUsage | null>(
    (mayor, c) => (c.gastoDelMes > (mayor?.gastoDelMes ?? 0) ? c : mayor),
    null,
  );

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-tinta">Billetera</h1>
          <p className="text-tinta-2 text-sm">Tus tarjetas, cuentas y efectivo, con cuánto va por cada uno</p>
        </div>
        {/* Los dos del mismo alto aunque uno lleve borde: items-stretch. */}
        <div className="flex items-stretch gap-2 flex-shrink-0">
          {/* Secundario, de vidrio: importar es de una vez al mes, "Nueva" es
              lo que se viene a hacer acá. En el teléfono queda solo el ícono,
              igual que "Nueva", y el nombre entero va en el title. */}
          <Link
            href="/cuadre"
            title={CUADRE.titulo}
            aria-label={CUADRE.titulo}
            className="px-[11px] py-2 bg-panel border border-t-borde-luz border-linea-fuerte hover:bg-presionado text-tinta rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
          >
            <Scale className="w-4 h-4" />
            <span className="hidden sm:inline">{CUADRE.titulo}</span>
          </Link>
          <Link
            href="/cards/importar"
            title={ENTRADAS.botonCompleto}
            aria-label={ENTRADAS.botonCompleto}
            // 11px y no 12: con el borde mide lo mismo que "Nueva", que no lo tiene.
            className="px-[11px] py-2 bg-panel border border-t-borde-luz border-linea-fuerte hover:bg-presionado text-tinta rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
          >
            <FileUp className="w-4 h-4" />
            <span className="hidden sm:inline">{ENTRADAS.boton}</span>
          </Link>
          <button
            onClick={() => setCreando(v => !v)}
            className="px-3 py-2 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Nueva</span>
          </button>
        </div>
      </div>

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

      {error && (
        <p className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /> <span>{error}</span>
        </p>
      )}

      <CardAlerts avisos={avisos} />

      {cards.length > 0 && (
        // Dos columnas en el teléfono: con tres, "RD$2,250.00" no entra en su
        // tercio y el número —que es a lo que se viene— sale cortado.
        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="min-w-0">
            <p className="text-2xs sm:text-xs text-tinta-2">Gastado</p>
            <p className="text-lg sm:text-xl font-semibold text-tinta mt-1 truncate">{fmt.money(total)}</p>
          </div>
          <div className="min-w-0">
            <p className="text-2xs sm:text-xs text-tinta-2">En uso</p>
            <p className="text-lg sm:text-xl font-semibold text-tinta mt-1">{activas.length}</p>
          </div>
          <div className="min-w-0 col-span-2 sm:col-span-1">
            <p className="text-2xs sm:text-xs text-tinta-2">La que más</p>
            <p className="text-sm sm:text-base font-semibold text-acento mt-1.5 truncate">
              {lider && lider.gastoDelMes > 0 ? lider.name : '—'}
            </p>
          </div>
        </div>
      )}

      {creando && (
        <CardForm
          onListo={async () => { setCreando(false); await cargar(); }}
          onCancelar={() => setCreando(false)}
        />
      )}

      {cargando ? (
        <div className="space-y-2">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="h-20 bg-hundido rounded-xl animate-pulse" />
          ))}
        </div>
      ) : cards.length === 0 ? (
        <div className="text-center py-12 text-tinta-2 bg-panel border border-t-borde-luz border-linea rounded-2xl">
          <CreditCard className="w-8 h-8 mx-auto mb-3 text-tinta-3" />
          <p className="text-sm">
            {verArchivadas ? 'No tenés nada archivado.' : 'Todavía no cargaste ninguno.'}
          </p>
          <p className="text-xs mt-1">Una tarjeta, tu cuenta corriente o de ahorro, el efectivo.</p>
        </div>
      ) : (
        // Agrupado: una tarjeta y una cuenta de banco no se leen igual, y en una
        // lista sola hay que mirar el subtítulo de cada fila para distinguirlas.
        <div className="space-y-5">
          {CARD_GROUPS.map(({ titulo, kinds }) => {
            const delGrupo = cards.filter(c => kinds.includes(c.kind));
            if (delGrupo.length === 0) return null;
            return (
              <div key={titulo} className="space-y-2">
                <p className="text-xs font-medium text-tinta-2 px-1">
                  {titulo}
                </p>
                {delGrupo.map(c => (
                  <FilaTarjeta key={c.id} card={c} total={total} fmt={fmt} hoy={fmt.today()} />
                ))}
              </div>
            );
          })}
        </div>
      )}

      <button
        onClick={() => setVerArchivadas(v => !v)}
        className="text-xs text-tinta-2 hover:text-tinta transition-colors"
      >
        {verArchivadas ? 'Ver solo las activas' : 'Ver también las archivadas'}
      </button>
    </div>
  );
}

/** Una tarjeta de la lista. Toda la fila entra al detalle. */
function FilaTarjeta({
  card, total, fmt, hoy,
}: {
  card: CardWithUsage;
  total: number;
  fmt: { money: (n: number) => string; date: (iso: string) => string };
  hoy: string;
}) {
  const money = fmt.money;
  const colores = LEDGER_COLOR_MAP[card.color] ?? { dark: '#334155', main: '#475569' };
  const parte = total > 0 ? (card.gastoDelMes / total) * 100 : 0;
  const saldo = card.balance;
  // Solo las de crédito: las demás no tienen ciclo aunque les quede un día
  // de corte guardado de antes de cambiarles el tipo.
  const plazo = llevaSaldo(card) ? resumenDeDiasParaPagar(hoy, card.statement_day, card.due_day) : null;

  return (
    <Link
      href={`/cards/${card.id}`}
      className={`block bg-panel border border-linea hover:border-linea-fuerte rounded-xl p-4 transition-colors ${card.archived ? 'opacity-60' : ''}`}
    >
      <div className="flex items-center gap-3">
        <div
          className="w-11 h-8 rounded-md flex-shrink-0"
          style={{ background: `linear-gradient(to right, ${colores.dark} 35%, ${colores.main} 35%)` }}
          aria-hidden
        />
        <div className="flex-1 min-w-0">
          {/* El nombre se queda con el renglón entero. Los últimos cuatro bajan
              a la línea de abajo: en un teléfono le comían la mitad al nombre,
              que es lo que uno lee para saber cuál es. */}
          <p className="text-sm font-medium text-tinta truncate">{card.name}</p>
          <p className="text-xs text-tinta-2 truncate">
            {CARD_KIND_LABEL[card.kind]}
            {card.issuer && ` · ${card.issuer}`}
            {card.last4 && ` · ···· ${card.last4}`}
            {card.archived && ' · archivada'}
          </p>
        </div>
        {/* En una cuenta con saldo, lo que hay: es la pregunta. Lo gastado en el
            mes baja a la línea chica. */}
        <div className="text-right flex-shrink-0">
          <p className="text-sm font-semibold text-tinta tabular-nums">{money(card.saldo ?? card.gastoDelMes)}</p>
          <p className="text-2xs text-tinta-2">
            {card.saldo !== null ? `${money(card.gastoDelMes)} gastado` : `${card.usos} mov.`}
          </p>
        </div>
        <Flecha className="w-4 h-4 text-tinta-3 flex-shrink-0" />
      </div>

      {/* En una tarjeta de crédito lo que se quiere saber no es cuánto se gastó
          este mes sino cuánto se debe, y cuánto queda de cupo. Eso reemplaza a la
          barra de reparto: dos barras en la misma fila no se distinguen. */}
      {saldo ? (
        <div className="mt-3 space-y-1.5">
          {card.credit_limit != null && (
            <div className="h-1.5 bg-hundido rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all ${budgetTone(saldo.usoDelLimite ?? 0).bar}`}
                style={{ width: `${Math.min(saldo.usoDelLimite ?? 0, 100)}%` }}
              />
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-2xs">
            <span className="text-tinta-2">
              {saldo.saldo > 0 ? `Debés ${money(saldo.saldo)}` : 'Al día'}
              {card.credit_limit != null && saldo.usoDelLimite != null && (
                <span className="text-tinta-3"> · {Math.round(saldo.usoDelLimite)}% del límite</span>
              )}
            </span>
            {saldo.ciclo && (
              <span className={`flex-shrink-0 ${saldo.ciclo.daysToDue <= 3 ? 'text-aviso' : 'text-tinta-2'}`}>
                paga {fmt.date(saldo.ciclo.nextDue)}
              </span>
            )}
          </div>
          {/* Para elegir con cuál pagar hoy sin entrar a cada una: la que da
              más días es la que conviene. */}
          {plazo && <p className="text-2xs text-tinta-2">{plazo}</p>}
        </div>
      ) : parte > 0 ? (
        /* Cuánto del gasto del mes se fue por acá: comparar dos tarjetas por sus
           montos obliga a hacer la cuenta; la barra la muestra hecha. */
        <div className="mt-3 h-1.5 bg-hundido rounded-full overflow-hidden">
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${parte}%`, background: colores.main }}
          />
        </div>
      ) : null}
    </Link>
  );
}
