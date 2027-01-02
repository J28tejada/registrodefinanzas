'use client';

import { useEffect, useState } from 'react';
import { Bell, Check, ChevronDown, Loader2, X } from 'lucide-react';
import CardTimeline from './CardTimeline';
import { useFormatters } from './SettingsContext';
import { leerCamposDeCiclo } from '@/lib/tarjetas-campos';
import { tieneSaldoPropio } from '@/lib/cuadre';
import { SALDO_INICIAL } from '@/lib/cuadre-textos';
import { useLedger } from './LedgerContext';
import CardSelect from './CardSelect';
import {
  Card, CardKind, CARD_GROUPS, CARD_KIND_LABEL, LedgerColor, LEDGER_COLOR_MAP,
  etiquetaUltimosDigitos, llevaSaldo,
} from '@/lib/types';


const COLORES = Object.keys(LEDGER_COLOR_MAP) as LedgerColor[];

interface Borrador {
  name: string;
  kind: CardKind;
  last4: string;
  issuer: string;
  color: LedgerColor;
  /** Los del ciclo van como texto: un campo vacío no es cero, es "sin poner". */
  credit_limit: string;
  statement_day: string;
  due_day: string;
  opening_balance: string;
  opening_date: string;
  opening_time: string;
  /** En una de débito, la cuenta de banco de la que sale. */
  account_id: string;
  alerts: boolean;
}

const VACIO: Borrador = {
  name: '', kind: 'credit', last4: '', issuer: '', color: 'blue',
  credit_limit: '', statement_day: '', due_day: '',
  opening_balance: '', opening_date: '', opening_time: '', account_id: '', alerts: true,
};

/** Texto a número, o null si quedó vacío. Vacío significa "sin configurar". */
function oNulo(valor: string): number | null {
  const limpio = valor.trim();
  if (!limpio) return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : null;
}

/**
 * Los dos días del ciclo, si los dos son días válidos; si no, null.
 *
 * Con la misma validación que al guardar (`leerCamposDeCiclo`), y no con una
 * propia: la vista previa no puede dibujar un ciclo que después no se guarda.
 */
function cicloDelBorrador(b: Borrador): { corte: number; pago: number } | null {
  const leido = leerCamposDeCiclo({ statement_day: b.statement_day, due_day: b.due_day });
  if (!leido.ok) return null;
  const { statement_day: corte, due_day: pago } = leido.campos;
  return corte && pago ? { corte, pago } : null;
}

/**
 * Alta y edición de una tarjeta, con el mismo formulario en los dos casos.
 *
 * Guarda por su cuenta y avisa cuando terminó: los dos lugares que lo usan
 * —la lista y el detalle— hacen exactamente lo mismo después, que es recargar.
 */
export default function CardForm({
  card, onListo, onCancelar,
}: {
  /** Presente = edición. Ausente = alta. */
  card?: Card;
  onListo: () => void | Promise<void>;
  onCancelar: () => void;
}) {
  const [borrador, setBorrador] = useState<Borrador>(
    card
      ? {
          name: card.name, kind: card.kind, last4: card.last4,
          issuer: card.issuer, color: card.color,
          credit_limit: card.credit_limit != null ? String(card.credit_limit) : '',
          statement_day: card.statement_day != null ? String(card.statement_day) : '',
          due_day: card.due_day != null ? String(card.due_day) : '',
          // El saldo inicial en cero no se muestra si no tiene fecha: es el
          // valor por defecto, y llenarlo con un "0" hace parecer que se
          // configuró algo. Con fecha sí: esa cuenta empezó en cero de verdad.
          opening_balance: card.opening_balance || card.opening_date ? String(card.opening_balance) : '',
          opening_date: card.opening_date ?? '',
          opening_time: card.opening_time ?? '',
          account_id: card.account_id ?? '',
          alerts: card.alerts,
        }
      : VACIO,
  );
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const fmt = useFormatters();
  const ciclo = cicloDelBorrador(borrador);
  const { refrescarInicio } = useLedger();
  // Las cuentas de banco, para decir de cuál sale una débito.
  const [cuentas, setCuentas] = useState<Card[]>([]);
  const esDebito = borrador.kind === 'debit';
  useEffect(() => {
    if (!esDebito) return;
    fetch('/api/cards')
      .then(r => r.ok ? r.json() : { cards: [] })
      .then((d: { cards?: Card[] }) => setCuentas((d.cards ?? []).filter(c => c.kind === 'checking' || c.kind === 'savings')))
      .catch(() => setCuentas([]));
  }, [esDebito]);

  const guardar = async () => {
    const name = borrador.name.trim();
    if (!name) return;
    setGuardando(true);
    setError('');
    try {
      // Solo las de crédito llevan ciclo. Si se cambió el tipo, los campos se
      // mandan en null para que no quede un día de corte colgado en una tarjeta
      // de débito.
      const deCredito = llevaSaldo(borrador);
      // Con saldo propio (banco, efectivo, crédito) hay un punto de partida. Una
      // de débito no tiene: su plata es la de su cuenta.
      const conSaldo = tieneSaldoPropio(borrador);
      const res = await fetch(card ? `/api/cards/${card.id}` : '/api/cards', {
        method: card ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          kind: borrador.kind,
          last4: borrador.last4,
          issuer: borrador.issuer,
          color: borrador.color,
          credit_limit: deCredito ? oNulo(borrador.credit_limit) : null,
          statement_day: deCredito ? oNulo(borrador.statement_day) : null,
          due_day: deCredito ? oNulo(borrador.due_day) : null,
          opening_balance: conSaldo ? oNulo(borrador.opening_balance) ?? 0 : 0,
          opening_date: conSaldo ? borrador.opening_date || null : null,
          opening_time: conSaldo && borrador.opening_date ? borrador.opening_time || null : null,
          account_id: borrador.kind === 'debit' ? borrador.account_id || null : null,
          alerts: deCredito ? borrador.alerts : true,
        }),
      });
      const datos = await res.json();
      if (!res.ok) { setError(datos.error ?? 'No se pudo guardar'); return; }
      refrescarInicio();
      await onListo();
    } catch {
      setError('No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-2.5">
      <p className="text-sm font-medium text-tinta">
        {card ? 'Editar medio de pago' : 'Nuevo medio de pago'}
      </p>

      <input
        type="text"
        value={borrador.name}
        onChange={e => setBorrador(b => ({ ...b, name: e.target.value }))}
        placeholder="Nombre — ej: Visa Popular, Ahorros BHD"
        autoFocus
        maxLength={40}
        className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
      />

      <div className="grid grid-cols-2 gap-2">
        <div className="relative min-w-0">
          <select
            value={borrador.kind}
            onChange={e => setBorrador(b => ({ ...b, kind: e.target.value as CardKind }))}
            className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 pr-8 text-sm text-tinta focus:outline-none focus:border-tinta-3 appearance-none"
          >
            {/* Agrupado: con siete tipos sueltos hay que leerlos todos para
                encontrar "Cuenta de ahorro" entre las tarjetas. */}
            {CARD_GROUPS.map(({ titulo, kinds }) => (
              <optgroup key={titulo} label={titulo}>
                {kinds.map(t => <option key={t} value={t}>{CARD_KIND_LABEL[t]}</option>)}
              </optgroup>
            ))}
          </select>
          <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
        </div>
        <input
          type="text"
          inputMode="numeric"
          value={borrador.last4}
          onChange={e => setBorrador(b => ({ ...b, last4: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
          placeholder={etiquetaUltimosDigitos(borrador.kind)}
          className="min-w-0 bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
        />
      </div>

      <input
        type="text"
        value={borrador.issuer}
        onChange={e => setBorrador(b => ({ ...b, issuer: e.target.value }))}
        placeholder={borrador.kind === 'checking' || borrador.kind === 'savings'
          ? 'Banco'
          : 'Banco (opcional)'}
        maxLength={40}
        className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
      />

      {/* Lo propio de una tarjeta de crédito: el cupo y el ciclo. Solo acá,
          porque el efectivo y una cuenta de ahorro no deben nada ni tienen
          fecha de corte. Todo opcional: la tarjeta se puede cargar hoy y
          configurarse después. */}
      {llevaSaldo(borrador) && (
        <div className="border border-linea rounded-xl p-3 space-y-2.5 bg-fondo">
          <p className="text-xs font-medium text-tinta-2">
            Saldo y ciclo
          </p>

          <div className="space-y-1">
            <label className="text-xs text-tinta-2">Límite de crédito</label>
            <input
              type="number" min="0" step="0.01" inputMode="decimal"
              value={borrador.credit_limit}
              onChange={e => setBorrador(b => ({ ...b, credit_limit: e.target.value }))}
              placeholder="Opcional — para ver cuánto llevás consumido"
              className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1 min-w-0">
              <label className="text-xs text-tinta-2">Día de corte</label>
              <input
                type="number" min="1" max="31" step="1" inputMode="numeric"
                value={borrador.statement_day}
                onChange={e => setBorrador(b => ({ ...b, statement_day: e.target.value }))}
                placeholder="25"
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <label className="text-xs text-tinta-2">Día de pago</label>
              <input
                type="number" min="1" max="31" step="1" inputMode="numeric"
                value={borrador.due_day}
                onChange={e => setBorrador(b => ({ ...b, due_day: e.target.value }))}
                placeholder="10"
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
              />
            </div>
          </div>
          <p className="text-2xs text-tinta-2">
            Si el día de pago es anterior al de corte, se entiende que vence el mes
            siguiente. En los meses cortos se corre al último día.
          </p>

          {/* Apenas los dos días son válidos, lo que significan: cuántos días
              da la tarjeta según cuándo se use. Es más fácil de entender que
              la regla de arriba, y de paso confirma que se cargó lo que se
              quería y no los días al revés. */}
          {ciclo && (
            <div className="py-3 border-y border-linea">
              <CardTimeline diaDeCorte={ciclo.corte} diaDePago={ciclo.pago} hoy={fmt.today()} enLinea />
            </div>
          )}

          <CamposDeInicio monto="Ya debías" borrador={borrador} onCambio={c => setBorrador(b => ({ ...b, ...c }))} />
          <p className="text-2xs text-tinta-2">
            Lo que ya debías cuando empezaste a seguirla acá. Los movimientos
            anteriores a esa fecha no se suman: ya están adentro de ese monto.
          </p>

          <label className="flex items-start gap-2 cursor-pointer pt-0.5">
            <input
              type="checkbox"
              checked={borrador.alerts}
              onChange={e => setBorrador(b => ({ ...b, alerts: e.target.checked }))}
              className="mt-0.5 accent-primario"
            />
            <span className="text-xs text-tinta-2 flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-tinta-2 flex-shrink-0" />
              Avisarme tres días antes del corte y del pago
            </span>
          </label>
        </div>
      )}

      {/* Con cuánto empezó una cuenta de banco o el efectivo. Opcional: sin
          esto la cuenta sirve igual para etiquetar, pero no tiene saldo. */}
      {tieneSaldoPropio(borrador) && !llevaSaldo(borrador) && (
        <div className="border border-linea rounded-xl p-3 space-y-2.5 bg-fondo">
          <p className="text-xs font-medium text-tinta-2">{SALDO_INICIAL.titulo}</p>
          <CamposDeInicio monto={SALDO_INICIAL.monto} borrador={borrador} onCambio={c => setBorrador(b => ({ ...b, ...c }))} />
          <p className="text-2xs text-tinta-2">{SALDO_INICIAL.explica}</p>
        </div>
      )}

      {esDebito && (
        <div className="border border-linea rounded-xl p-3 space-y-2.5 bg-fondo">
          <p className="text-xs font-medium text-tinta-2">{SALDO_INICIAL.cuenta}</p>
          {cuentas.length > 0 ? (
            <CardSelect
              cards={cuentas}
              value={borrador.account_id}
              onChange={id => setBorrador(b => ({ ...b, account_id: id }))}
              vacio={SALDO_INICIAL.cuentaVacia}
            />
          ) : (
            <p className="text-xs text-aviso">{SALDO_INICIAL.cuentaNinguna}</p>
          )}
          <p className="text-2xs text-tinta-2">{SALDO_INICIAL.cuentaExplica}</p>
        </div>
      )}

      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {COLORES.map(c => (
          <button
            key={c}
            type="button"
            onClick={() => setBorrador(b => ({ ...b, color: c }))}
            aria-label={`Color ${c}`}
            className={`w-7 h-7 rounded-md transition-transform ${borrador.color === c ? 'ring-2 ring-tinta scale-110' : ''}`}
            style={{ background: `linear-gradient(to right, ${LEDGER_COLOR_MAP[c].dark} 35%, ${LEDGER_COLOR_MAP[c].main} 35%)` }}
          />
        ))}
      </div>

      {error && <p className="text-xs text-peligro">{error}</p>}

      <div className="flex gap-2 pt-0.5">
        <button
          onClick={onCancelar}
          className="flex-1 py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm transition-colors flex items-center justify-center gap-1.5"
        >
          <X className="w-4 h-4" /> Cancelar
        </button>
        <button
          onClick={guardar}
          disabled={guardando || !borrador.name.trim()}
          className="flex-1 py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-1.5"
        >
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
          Guardar
        </button>
      </div>
    </div>
  );
}

/**
 * El punto de partida: cuánto, y desde qué momento. La hora importa el primer
 * día: lo que se gastó a la mañana ya estaba adentro del saldo de la tarde.
 */
function CamposDeInicio({ monto, borrador, onCambio }: {
  monto: string;
  borrador: Pick<Borrador, 'opening_balance' | 'opening_date' | 'opening_time'>;
  onCambio: (c: Partial<Borrador>) => void;
}) {
  const campo = 'w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3';
  return (
    <div className="space-y-2.5">
      <div className="space-y-1">
        <label className="text-xs text-tinta-2">{monto}</label>
        <input
          type="number" min="0" step="0.01" inputMode="decimal"
          value={borrador.opening_balance}
          onChange={e => onCambio({ opening_balance: e.target.value })}
          placeholder="0"
          className={campo}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-tinta-2">{SALDO_INICIAL.desde}</label>
          <input
            type="date"
            value={borrador.opening_date}
            onChange={e => onCambio({ opening_date: e.target.value })}
            className={campo}
          />
        </div>
        <div className="space-y-1 min-w-0">
          <label className="text-xs text-tinta-2">{SALDO_INICIAL.hora}</label>
          <input
            type="time"
            value={borrador.opening_time}
            onChange={e => onCambio({ opening_time: e.target.value })}
            className={campo}
          />
        </div>
      </div>
    </div>
  );
}
