'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, ChevronRight, Coins, LogOut, Tags, type LucideIcon } from 'lucide-react';
import { useSettings } from '@/components/SettingsContext';
import { createClient } from '@/lib/supabase/browser';
import {
  SECCIONES_DE_AJUSTES, resumenGeneral, rutaDeSeccion, type SeccionDeAjustes,
} from '@/lib/ajustes-secciones';

/** El ícono de cada sección. Va acá y no en lib/ porque es de `lucide-react`. */
const ICONOS: Record<SeccionDeAjustes, LucideIcon> = {
  general: Coins,
  notificaciones: Bell,
  categorias: Tags,
};

/**
 * Configuración como los ajustes del teléfono: la cuenta arriba y una lista con
 * el nombre de cada sección. Las opciones viven en /settings/<sección>.
 */
export default function SettingsPage() {
  const router = useRouter();
  const { settings, loaded } = useSettings();
  const [email, setEmail] = useState('');

  useEffect(() => {
    try {
      createClient().auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''));
    } catch {
      // Supabase sin configurar: la pantalla sigue sirviendo para ver la config.
    }
  }, []);

  const salir = async () => {
    await fetch('/api/auth/signout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold text-tinta">Configuración</h1>
        <p className="text-tinta-2 text-sm">Tocá una sección para ver sus opciones</p>
      </div>

      {/* Cuenta */}
      <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 sm:p-5 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-tinta font-medium truncate">{email || 'Sesión iniciada'}</p>
          <p className="text-xs text-tinta-2">Tus datos son solo tuyos: nadie más los ve.</p>
        </div>
        <button
          onClick={salir}
          className="px-3 py-2 bg-hundido hover:bg-peligro/85 text-tinta rounded-lg text-xs font-medium transition-colors flex items-center gap-1.5 flex-shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" /> Salir
        </button>
      </div>

      {/* Las secciones: una tarjeta con la lista adentro, una fila por sección. */}
      <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl overflow-hidden">
        {SECCIONES_DE_AJUSTES.map((s, i) => {
          const Icono = ICONOS[s.id];
          // En la de moneda se lee lo elegido hoy, para no tener que entrar a ver.
          const detalle = s.id === 'general' && loaded ? resumenGeneral(settings) : s.descripcion;
          return (
            <Link
              key={s.id}
              href={rutaDeSeccion(s.id)}
              className={`flex items-center gap-3 px-4 sm:px-5 py-3.5 hover:bg-hundido active:bg-hundido transition-colors ${
                i > 0 ? 'border-t border-linea' : ''
              }`}
            >
              <span className="w-8 h-8 rounded-lg bg-hundido flex items-center justify-center flex-shrink-0">
                <Icono className="w-4 h-4 text-tinta" />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-sm text-tinta font-medium">{s.titulo}</span>
                <span className="block text-xs text-tinta-2 truncate">{detalle}</span>
              </span>
              <ChevronRight className="w-4 h-4 text-tinta-3 flex-shrink-0" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
