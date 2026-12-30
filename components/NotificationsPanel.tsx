'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Bell, BellOff, CheckCircle2, Loader2, Send } from 'lucide-react';
import {
  alternarHora, etiquetaDeHora, HORAS_ELEGIBLES, MAX_HORAS, type AjustesDePush,
} from '@/lib/notificaciones-campos';

interface EstadoDelServidor {
  listo: boolean;
  clavePublica: string | null;
  ajustes: AjustesDePush;
  aparatos: number;
}

/**
 * Qué puede este navegador. En el iPhone las notificaciones existen solo con
 * la app agregada a la pantalla de inicio (iOS 16.4 o más nuevo) y abierta
 * desde ese ícono: en una pestaña de Safari no hay `PushManager`.
 */
type Soporte = 'cargando' | 'si' | 'instalar-en-iphone' | 'no';

function soporteDelNavegador(): Soporte {
  if (typeof window === 'undefined') return 'cargando';
  const hay = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (hay) return 'si';
  const esIos = /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalada = window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return esIos && !instalada ? 'instalar-en-iphone' : 'no';
}

/** La clave VAPID viene en base64 "url"; `subscribe` la quiere en bytes. */
function aBytes(base64url: string): ArrayBuffer {
  const relleno = '='.repeat((4 - (base64url.length % 4)) % 4);
  const crudo = atob((base64url + relleno).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(crudo.length);
  for (let i = 0; i < crudo.length; i++) bytes[i] = crudo.charCodeAt(i);
  return bytes.buffer as ArrayBuffer;
}

function nombreDelAparato(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Navegador';
}

/**
 * El panel de notificaciones de Configuración: activarlas en este aparato,
 * elegir a qué horas recordar y si avisar lo que trae el correo.
 *
 * Gemelo de mobile/componentes/PanelDeNotificaciones.tsx. Allá no se activa
 * nada (la app compilada no tiene Web Push): se eligen las mismas horas, que
 * valen para todos los aparatos donde se activaron.
 */
export default function NotificationsPanel() {
  const [soporte, setSoporte] = useState<Soporte>('cargando');
  const [servidor, setServidor] = useState<EstadoDelServidor | null>(null);
  const [activas, setActivas] = useState(false);
  const [permiso, setPermiso] = useState<NotificationPermission>('default');
  const [trabajando, setTrabajando] = useState<'' | 'activar' | 'desactivar' | 'probar' | 'guardar'>('');
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');

  const leer = useCallback(async () => {
    const res = await fetch('/api/push').catch(() => null);
    if (res?.ok) setServidor(await res.json());
  }, []);

  useEffect(() => {
    const s = soporteDelNavegador();
    setSoporte(s);
    leer();
    if (s !== 'si') return;
    setPermiso(Notification.permission);
    // ¿Este aparato ya está suscripto? Lo dice el navegador, no la base: la
    // base sabe cuántos hay, no cuál es este.
    navigator.serviceWorker.getRegistration('/').then(async reg => {
      const sus = await reg?.pushManager.getSubscription();
      setActivas(!!sus);
    }).catch(() => undefined);
  }, [leer]);

  const activar = async () => {
    if (!servidor?.clavePublica) return;
    setTrabajando('activar');
    setError('');
    setAviso('');
    try {
      // El permiso se pide acá, en el toque: Safari no deja pedirlo de otra forma.
      const p = await Notification.requestPermission();
      setPermiso(p);
      if (p !== 'granted') {
        setError(p === 'denied'
          ? 'Las notificaciones están bloqueadas. Prendélas en Ajustes del teléfono › Notificaciones › Jobidai.'
          : 'No diste permiso. Tocá de nuevo cuando quieras.');
        return;
      }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const sus = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: aBytes(servidor.clavePublica),
      });
      const res = await fetch('/api/push/suscripcion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...sus.toJSON(), dispositivo: nombreDelAparato() }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'No se pudo guardar la suscripción');
      }
      setActivas(true);
      setAviso('Listo: este aparato ya recibe notificaciones. Tocá "Probar" para ver una.');
      await leer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron activar');
    } finally {
      setTrabajando('');
    }
  };

  const desactivar = async () => {
    setTrabajando('desactivar');
    setError('');
    setAviso('');
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sus = await reg?.pushManager.getSubscription();
      if (sus) {
        await fetch('/api/push/suscripcion', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sus.endpoint }),
        });
        await sus.unsubscribe();
      }
      setActivas(false);
      await leer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron desactivar');
    } finally {
      setTrabajando('');
    }
  };

  const probar = async () => {
    setTrabajando('probar');
    setError('');
    setAviso('');
    try {
      const res = await fetch('/api/push/prueba', { method: 'POST' });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'No se pudo mandar');
      setAviso('Mandada. Si no aparece en unos segundos, mirá que el teléfono no esté en modo concentración.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo mandar');
    } finally {
      setTrabajando('');
    }
  };

  const guardar = async (cambios: Partial<AjustesDePush>) => {
    if (!servidor) return;
    const antes = servidor.ajustes;
    // Se ve el cambio al instante; si falla, vuelve a como estaba.
    setServidor({ ...servidor, ajustes: { ...antes, ...cambios } });
    setTrabajando('guardar');
    setError('');
    try {
      const res = await fetch('/api/push', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cambios),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error || 'No se pudo guardar');
      setServidor(s => (s ? { ...s, ajustes: j } : s));
    } catch (err) {
      setServidor(s => (s ? { ...s, ajustes: antes } : s));
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    } finally {
      setTrabajando('');
    }
  };

  const horas = servidor?.ajustes.horas ?? [];
  const correo = servidor?.ajustes.correo ?? true;

  return (
    <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 space-y-5">
      <div className="flex items-center gap-2">
        <Bell className="w-4 h-4 text-acento" />
        <h2 className="text-sm font-medium text-tinta flex-1">Notificaciones</h2>
        {servidor && servidor.aparatos > 0 && (
          <span className="text-xs text-tinta-2">
            {servidor.aparatos === 1 ? 'En 1 aparato' : `En ${servidor.aparatos} aparatos`}
          </span>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {aviso && (
        <div className="flex items-start gap-2 text-acento text-sm bg-acento/10 border border-acento/20 rounded-xl px-4 py-3">
          <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{aviso}</span>
        </div>
      )}

      {/* Este aparato */}
      <div className="space-y-2">
        {soporte === 'instalar-en-iphone' ? (
          <p className="text-xs text-tinta-2">
            En el iPhone las notificaciones llegan solo a la app de la pantalla de inicio. En
            Safari tocá Compartir › Agregar a inicio, abrí Jobidai desde ese ícono y volvé acá.
          </p>
        ) : soporte === 'no' ? (
          <p className="text-xs text-tinta-2">Este navegador no recibe notificaciones.</p>
        ) : servidor && !servidor.listo ? (
          <p className="text-xs text-tinta-2">
            Falta configurar el servidor (las claves VAPID en Vercel). Hasta entonces no se puede activar.
          </p>
        ) : activas ? (
          <div className="flex gap-2">
            <button
              onClick={probar}
              disabled={!!trabajando}
              className="flex-1 py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              {trabajando === 'probar' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Probar
            </button>
            <button
              onClick={desactivar}
              disabled={!!trabajando}
              className="px-3 py-2.5 bg-hundido hover:bg-presionado disabled:opacity-50 text-tinta rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              {trabajando === 'desactivar' ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellOff className="w-4 h-4" />}
              Desactivar aquí
            </button>
          </div>
        ) : (
          <button
            onClick={activar}
            disabled={!!trabajando || !servidor?.clavePublica || soporte === 'cargando'}
            className="w-full py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
          >
            {trabajando === 'activar' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
            Activar en este aparato
          </button>
        )}
        {soporte === 'si' && permiso === 'denied' && !activas && (
          <p className="text-xs text-tinta-2">
            Están bloqueadas para esta app. Se prenden desde los ajustes del teléfono o del navegador.
          </p>
        )}
      </div>

      {/* Horas */}
      <div className="space-y-2">
        <p className="text-sm text-tinta">Recordarme anotar a las</p>
        <div className="flex flex-wrap gap-1.5">
          {HORAS_ELEGIBLES.map(h => {
            const elegida = horas.includes(h);
            return (
              <button
                key={h}
                onClick={() => guardar({ horas: alternarHora(horas, h) })}
                disabled={!servidor || (!elegida && horas.length >= MAX_HORAS)}
                aria-pressed={elegida}
                className={`px-2.5 py-1.5 rounded-lg border text-xs transition-colors disabled:opacity-50 ${
                  elegida
                    ? 'bg-elevado border-linea-fuerte text-tinta font-medium'
                    : 'bg-hundido border-linea text-tinta-2'
                }`}
              >
                {etiquetaDeHora(h)}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-tinta-2">
          {horas.length === 0
            ? 'Sin horas elegidas no hay recordatorios.'
            : `Hasta ${MAX_HORAS} por día, en tu zona horaria. Pueden llegar unos minutos después de la hora.`}
        </p>
      </div>

      {/* Correo */}
      <button
        type="button"
        role="switch"
        aria-checked={correo}
        disabled={!servidor}
        onClick={() => guardar({ correo: !correo })}
        className="w-full flex items-center gap-3 text-left disabled:opacity-50"
      >
        <span className="flex-1 min-w-0">
          <span className="block text-sm text-tinta">Avisarme lo que llega del banco</span>
          <span className="block text-xs text-tinta-2">
            Cada vez que se revisa el correo y hay movimientos nuevos, para confirmarlos.
          </span>
        </span>
        <span
          className={`w-10 h-6 rounded-full border px-0.5 flex items-center flex-shrink-0 transition-colors ${
            correo ? 'bg-primario border-primario justify-end' : 'bg-hundido border-linea-fuerte justify-start'
          }`}
        >
          <span className={`rounded-full ${correo ? 'w-5 h-5 bg-sobre-primario' : 'w-4 h-4 ml-0.5 bg-tinta-3'}`} />
        </span>
      </button>
    </div>
  );
}
