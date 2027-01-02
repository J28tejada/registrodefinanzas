'use client';

import { useState, useEffect, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Mail, RefreshCw, CheckCircle2, AlertCircle, AlertTriangle, Loader2, Unlink, ExternalLink,
  ShoppingBag, Banknote, ArrowDownLeft, ArrowUpRight, Info,
} from 'lucide-react';
import { useLedger } from '@/components/LedgerContext';
import { useCategories } from '@/components/CategoriesContext';
import { useFormatters } from '@/components/SettingsContext';
import type { Card } from '@/lib/types';
import type { EstadoDelCorreo } from '@/lib/db';
import type { Aprendido } from '@/lib/extractos/tipos';
import type { TipoDeCorreo } from '@/lib/correos/leer';
import { borradorDelCorreo, tipoDeMovimiento, traspasoDelCorreo, type CorreoPorConfirmar } from '@/lib/correos/sugerir';
import { CORREO, metaDe, pistasDe, textoRevisado, tituloPorConfirmar } from '@/lib/correos/textos';

/** Más vieja que esto, la revisión se hace sola al abrir: el cron de 3 horas puede no estar configurado. */
const REVISAR_SI_PASO_MS = 60 * 60 * 1000;

const ICONO: Record<TipoDeCorreo, typeof ShoppingBag> = {
  consumo: ShoppingBag,
  retiro: Banknote,
  deposito: ArrowDownLeft,
  transferencia_recibida: ArrowDownLeft,
  transferencia_enviada: ArrowUpRight,
};

export default function EmailPage() {
  return (
    <Suspense fallback={<div className="max-w-2xl mx-auto pt-14 md:pt-0 flex items-center justify-center h-64"><Loader2 className="w-6 h-6 animate-spin text-tinta-2" /></div>}>
      <EmailPageInner />
    </Suspense>
  );
}

function EmailPageInner() {
  const searchParams = useSearchParams();
  const { nuevoMovimiento, refreshLedgers } = useLedger();
  const { categorias } = useCategories();
  const fmt = useFormatters();

  const [estado, setEstado] = useState<EstadoDelCorreo | null>(null);
  const [configMissing, setConfigMissing] = useState(false);
  const [revisando, setRevisando] = useState(false);
  const [correos, setCorreos] = useState<CorreoPorConfirmar[]>([]);
  const [aprendido, setAprendido] = useState<Aprendido[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState('');

  const cargarEstado = useCallback(async (): Promise<EstadoDelCorreo | null> => {
    try {
      const res = await fetch('/api/email/status');
      const data: EstadoDelCorreo = await res.json();
      setEstado(data);
      return data;
    } catch {
      setEstado({ conectado: false, email: null, ultimoEscaneo: null, necesitaReconectar: false, pendientes: 0 });
      return null;
    }
  }, []);

  const cargarCorreos = useCallback(async () => {
    const res = await fetch('/api/email/pendientes');
    if (!res.ok) return;
    const data = await res.json();
    setCorreos(data.correos ?? []);
    setAprendido(data.aprendido ?? []);
  }, []);

  const revisar = useCallback(async () => {
    setRevisando(true);
    setError('');
    try {
      const res = await fetch('/api/email/scan', { method: 'POST' });
      if (!res.ok) throw new Error();
      await Promise.all([cargarEstado(), cargarCorreos()]);
    } catch {
      setError(CORREO.errorDeRevision);
    } finally {
      setRevisando(false);
    }
  }, [cargarEstado, cargarCorreos]);

  // Al abrir: el estado, la lista, y una revisión si la última es vieja.
  useEffect(() => {
    (async () => {
      const e = await cargarEstado();
      if (!e?.conectado) return;
      await cargarCorreos();
      const vieja = !e.ultimoEscaneo || Date.now() - new Date(e.ultimoEscaneo).getTime() > REVISAR_SI_PASO_MS;
      if (vieja && !e.necesitaReconectar && e.pendientes !== null) revisar();
    })();
    fetch('/api/cards').then(r => r.ok ? r.json() : { cards: [] }).then(d => setCards(d.cards ?? [])).catch(() => {});
  }, [cargarEstado, cargarCorreos, revisar]);

  // Lo que vuelve de Google después de conectar.
  useEffect(() => {
    const err = searchParams.get('error');
    if (err === 'access_denied') setError('Acceso denegado. Intentá de nuevo.');
    if (err === 'auth_failed') setError('Error al autenticar con Google. Verificá la configuración.');
  }, [searchParams]);

  const conectar = async () => {
    setError('');
    const res = await fetch('/api/email/connect', { redirect: 'manual' });
    if (res.status === 503) {
      const data = await res.json();
      setError(data.error);
      setConfigMissing(true);
      return;
    }
    window.location.href = '/api/email/connect';
  };

  const desconectar = async () => {
    if (!confirm(CORREO.confirmarDesconectar)) return;
    await fetch('/api/email/disconnect', { method: 'POST' });
    setCorreos([]);
    await cargarEstado();
  };

  const marcar = async (id: string, cuerpo: Record<string, unknown>) => {
    const res = await fetch(`/api/email/pendientes/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo),
    });
    if (!res.ok) throw new Error();
    setCorreos(cs => cs.filter(c => c.id !== id));
    setEstado(e => e && e.pendientes ? { ...e, pendientes: e.pendientes - 1 } : e);
  };

  // El formulario de siempre, ya lleno: lo que se guarda ahí es lo que se anota.
  const anotar = (c: CorreoPorConfirmar) => {
    const { tipo, borrador } = borradorDelCorreo(c, categorias, aprendido, cards);
    nuevoMovimiento(tipo, borrador, tx => {
      // El traspaso confirma su aviso en el mismo paso en que se guarda.
      if (tx) marcar(c.id, { estado: 'anotado', transaction_id: tx.id }).catch(() => cargarCorreos());
      else { cargarCorreos(); cargarEstado(); }
      refreshLedgers();
    });
  };

  const descartar = async (c: CorreoPorConfirmar) => {
    setOcupado(c.id);
    try { await marcar(c.id, { estado: 'descartado' }); }
    catch { setError(CORREO.errorDeRevision); }
    finally { setOcupado(null); }
  };

  if (!estado) {
    return (
      <div className="max-w-2xl mx-auto pt-14 md:pt-0 flex items-center justify-center h-64">
        <Loader2 className="w-6 h-6 animate-spin text-tinta-2" />
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold text-tinta">{CORREO.titulo}</h1>
        <p className="text-tinta-2 text-sm">{CORREO.subtitulo}</p>
      </div>

      {error && (
        <div className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!estado.conectado && (
        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 bg-hundido rounded-xl flex items-center justify-center">
              <Mail className="w-6 h-6 text-tinta-2" />
            </div>
            <div>
              <p className="font-semibold text-tinta">{CORREO.conectarTitulo}</p>
              <p className="text-sm text-tinta-2">{CORREO.conectarTexto}</p>
            </div>
          </div>

          <ul className="space-y-2 text-sm text-tinta-2">
            {CORREO.conectarPuntos.map(item => (
              <li key={item} className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 mt-0.5 text-tinta-3 flex-shrink-0" />
                {item}
              </li>
            ))}
          </ul>

          {configMissing ? (
            <div className="bg-aviso/10 border border-aviso/20 rounded-xl p-4 space-y-2">
              <p className="text-aviso text-sm font-medium">Configuración requerida</p>
              <p className="text-tinta-2 text-xs">
                Para conectar Gmail hacen falta credenciales OAuth de Google Cloud, cargadas como
                variables de entorno en Vercel.
              </p>
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-info transition-colors"
              >
                Ir a Google Cloud Console <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          ) : (
            <button
              onClick={conectar}
              className="w-full py-3 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              <Mail className="w-4 h-4" />
              {CORREO.conectarBoton}
            </button>
          )}
        </div>
      )}

      {estado.conectado && (
        <>
          <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-hundido rounded-lg flex items-center justify-center">
                <Mail className="w-5 h-5 text-tinta-2" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-tinta truncate">{estado.email}</p>
                <p className="text-xs text-tinta-2">{textoRevisado(estado.ultimoEscaneo, Date.now())}</p>
              </div>
              <button
                onClick={revisar}
                disabled={revisando || estado.necesitaReconectar}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-tinta bg-hundido hover:bg-presionado disabled:opacity-50 rounded-lg transition-colors"
              >
                {revisando ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {revisando ? CORREO.revisando : CORREO.revisarAhora}
              </button>
              <button
                onClick={desconectar}
                className="p-2 text-tinta-2 hover:text-peligro hover:bg-peligro/10 rounded-lg transition-colors"
                title={CORREO.desconectar}
                aria-label={CORREO.desconectar}
              >
                <Unlink className="w-4 h-4" />
              </button>
            </div>
            {estado.necesitaReconectar && (
              <div className="flex items-center gap-3 bg-aviso/10 rounded-xl px-3 py-2.5">
                <AlertTriangle className="w-4 h-4 text-aviso flex-shrink-0" />
                <p className="flex-1 text-xs text-tinta">{CORREO.reconectarTexto}</p>
                <button onClick={conectar} className="text-xs font-medium text-tinta underline">{CORREO.reconectarBoton}</button>
              </div>
            )}
            {estado.pendientes === null && (
              <p className="text-xs text-aviso">{CORREO.faltaMigracion}</p>
            )}
          </div>

          <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl">
            <p className="px-4 pt-4 pb-2 text-sm font-semibold text-tinta">{tituloPorConfirmar(correos.length)}</p>
            {correos.length === 0 ? (
              <div className="px-4 pb-6 pt-2 text-center">
                <CheckCircle2 className="w-8 h-8 mx-auto mb-2 text-tinta-3" />
                <p className="text-sm text-tinta">{CORREO.vacioTitulo}</p>
                <p className="text-xs text-tinta-2 mt-1">{CORREO.vacioTexto}</p>
              </div>
            ) : (
              <ul>
                {correos.map(c => {
                  const Icono = ICONO[c.tipo];
                  const entra = tipoDeMovimiento(c) === 'income';
                  const pistas = pistasDe(c, fmt.date, traspasoDelCorreo(c, cards) !== null);
                  return (
                    <li key={c.id} className="flex gap-3 px-4 py-3 border-t border-linea">
                      <div className="w-9 h-9 bg-hundido rounded-lg flex items-center justify-center flex-shrink-0">
                        <Icono className="w-4 h-4 text-tinta-2" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-3">
                          <p className="text-sm font-medium text-tinta truncate">{c.descripcion || c.comercio}</p>
                          <p className={`text-sm font-medium tabular-nums flex-shrink-0 ${entra ? 'text-acento' : 'text-tinta'}`}>
                            {entra ? '+' : '−'}{fmt.money(c.centavos / 100)}
                          </p>
                        </div>
                        <p className="text-xs text-tinta-2 mt-0.5">{metaDe(c, fmt.date, fmt.time)}</p>
                        {pistas.map(p => (
                          <p key={p} className="flex items-start gap-1.5 text-xs text-tinta-2 mt-1">
                            <Info className="w-3.5 h-3.5 mt-px text-tinta-3 flex-shrink-0" />
                            {p}
                          </p>
                        ))}
                        <div className="flex gap-2 mt-2.5">
                          <button
                            onClick={() => anotar(c)}
                            disabled={ocupado === c.id}
                            className="px-3 py-1.5 text-xs font-medium bg-primario text-sobre-primario hover:bg-primario/85 disabled:opacity-50 rounded-lg transition-colors"
                          >
                            {CORREO.anotar}
                          </button>
                          <button
                            onClick={() => descartar(c)}
                            disabled={ocupado === c.id}
                            className="px-3 py-1.5 text-xs font-medium text-tinta-2 bg-hundido hover:bg-presionado disabled:opacity-50 rounded-lg transition-colors"
                          >
                            {CORREO.noAnotar}
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
