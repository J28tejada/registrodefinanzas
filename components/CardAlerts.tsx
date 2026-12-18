'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CalendarClock, CircleCheck, Loader2, Scissors } from 'lucide-react';
import { useFormatters } from './SettingsContext';
import { AvisoDeTarjeta, cuandoVence } from '@/lib/tarjetas';

/**
 * El cartel de "se te viene el corte" o "se te viene el pago".
 *
 * Existe además del aviso por WhatsApp porque el aviso puede no llegar: hay que
 * tener el chat vinculado, y no todos lo tienen. Acá se ve igual al abrir la
 * app, que es el respaldo.
 *
 * El del pago dice solo la fecha, sin el monto: el número del cartel sale de lo
 * anotado en la app y puede no ser el del estado de cuenta, y para acordarse de
 * pagar alcanza con el día. El monto sigue en la pantalla de la tarjeta.
 */
export default function CardAlerts({ avisos }: { avisos: AvisoDeTarjeta[] }) {
  const fmt = useFormatters();
  // Los que se marcaron en esta visita, con lo que tenían antes para poder
  // deshacerlo. Al volver a cargar, la lista ya viene sin ellos.
  const [marcados, setMarcados] = useState<Map<string, string | null>>(new Map());
  const [enCurso, setEnCurso] = useState<string | null>(null);
  const [error, setError] = useState<{ clave: string; texto: string } | null>(null);

  if (avisos.length === 0) return null;

  /** Guarda `fecha` como el vencimiento pagado de la tarjeta (null = ninguno). */
  const guardar = async (clave: string, cardId: string, fecha: string | null) => {
    setEnCurso(clave);
    setError(null);
    try {
      const res = await fetch(`/api/cards/${cardId}/pagada`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fecha }),
      });
      const datos = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError({ clave, texto: datos.error ?? 'No se pudo marcar el pago' });
        return false;
      }
      return true;
    } catch {
      setError({ clave, texto: 'No se pudo marcar el pago' });
      return false;
    } finally {
      setEnCurso(null);
    }
  };

  const marcar = async (aviso: AvisoDeTarjeta, clave: string) => {
    if (await guardar(clave, aviso.card.id, aviso.date)) {
      setMarcados(m => new Map(m).set(clave, aviso.card.paid_due_date));
    }
  };

  const deshacer = async (aviso: AvisoDeTarjeta, clave: string) => {
    const anterior = marcados.get(clave) ?? null;
    if (await guardar(clave, aviso.card.id, anterior)) {
      setMarcados(m => { const n = new Map(m); n.delete(clave); return n; });
    }
  };

  return (
    <div className="space-y-2">
      {avisos.map(aviso => {
        const clave = `${aviso.card.id}-${aviso.kind}`;
        const esPago = aviso.kind === 'due';
        const ocupado = enCurso === clave;
        const fallo = error?.clave === clave ? error.texto : '';

        // Recién marcado: queda un renglón callado con la salida, por si se
        // tocó sin querer. Sin él, el aviso desaparecería hasta el mes que viene.
        if (marcados.has(clave)) {
          return (
            <div
              key={clave}
              className="flex items-center gap-2.5 border rounded-xl px-4 py-3 text-sm bg-hundido border-linea text-tinta-2"
            >
              <CircleCheck className="w-4 h-4 flex-shrink-0 text-acento" />
              <span className="min-w-0 flex-1">
                Marcaste como pagado el vencimiento del {fmt.date(aviso.date)} de{' '}
                <span className="font-medium text-tinta">{aviso.card.name}</span>.
                {fallo && <span className="block text-peligro mt-1">{fallo}</span>}
              </span>
              <button
                onClick={() => deshacer(aviso, clave)}
                disabled={ocupado}
                className="flex-shrink-0 flex items-center gap-1.5 text-xs font-medium text-tinta hover:text-tinta-2 disabled:opacity-60 transition-colors"
              >
                {ocupado && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Deshacer
              </button>
            </div>
          );
        }

        // El pago urge y el corte solo informa: dejar pasar una fecha de pago
        // cuesta plata, un corte no.
        const tono = esPago
          ? 'bg-aviso/10 border-aviso/30 text-aviso'
          : 'bg-hundido border-linea-fuerte text-tinta';

        return (
          <div key={clave} className={`border rounded-xl px-4 py-3 text-sm ${tono}`}>
            <Link
              href={`/cards/${aviso.card.id}`}
              className="flex items-start gap-2.5 transition-colors hover:brightness-110"
            >
              {esPago
                ? <CalendarClock className="w-4 h-4 mt-0.5 flex-shrink-0" />
                : <Scissors className="w-4 h-4 mt-0.5 flex-shrink-0" />}
              <span className="min-w-0">
                {esPago ? (
                  <>
                    <span className="font-medium">{aviso.card.name}</span> vence el{' '}
                    {fmt.date(aviso.date)} — {cuandoVence(aviso.daysBefore)}.
                  </>
                ) : (
                  <>
                    <span className="font-medium">{aviso.card.name}</span> corta el{' '}
                    {fmt.date(aviso.date)} — {cuandoVence(aviso.daysBefore)}. Lo que
                    compres después entra en el estado de cuenta siguiente.
                  </>
                )}
              </span>
            </Link>

            {/* Para los bancos que no avisan cuando reciben el pago: sin esto,
                el cartel seguiría ahí hasta el día del vencimiento. */}
            {esPago && (
              <div className="flex items-center justify-end gap-3 mt-2">
                {fallo && <span className="text-xs text-peligro flex-1 min-w-0">{fallo}</span>}
                <button
                  onClick={() => marcar(aviso, clave)}
                  disabled={ocupado}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-aviso/40 text-xs font-medium text-aviso hover:bg-aviso/10 disabled:opacity-60 transition-colors"
                >
                  {ocupado
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <CircleCheck className="w-3.5 h-3.5" />}
                  Marcar como pagada
                </button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
