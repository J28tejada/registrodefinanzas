'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Mail } from 'lucide-react';
import type { EstadoDelCorreo } from '@/lib/db';
import { avisoDelTablero } from '@/lib/correos/textos';

/** Más vieja que esto, al abrir el tablero se revisa el correo de fondo. */
const REVISAR_SI_PASO_MS = 3 * 60 * 60 * 1000;

/**
 * El cartel del tablero: cuántos avisos del correo esperan confirmación.
 *
 * Además revisa el correo de fondo si la última revisión es de hace más de 3
 * horas. La revisión programada lo hace sola, pero solo si se configuró su
 * secreto; así, abrir la app ya alcanza para que los avisos estén.
 */
export default function EmailInbox() {
  const [n, setN] = useState(0);

  useEffect(() => {
    let vigente = true;
    const leer = async () => {
      const res = await fetch('/api/email/status').catch(() => null);
      if (!res?.ok) return null;
      const e: EstadoDelCorreo = await res.json();
      if (vigente) setN(e.pendientes ?? 0);
      return e;
    };
    leer().then(async e => {
      if (!e?.conectado || e.necesitaReconectar || e.pendientes === null) return;
      if (e.ultimoEscaneo && Date.now() - new Date(e.ultimoEscaneo).getTime() < REVISAR_SI_PASO_MS) return;
      const r = await fetch('/api/email/scan', { method: 'POST' }).catch(() => null);
      if (r?.ok) await leer();
    });
    return () => { vigente = false; };
  }, []);

  if (n === 0) return null;
  return (
    <Link
      href="/email"
      className="flex items-center gap-3 bg-panel border border-t-borde-luz border-linea rounded-2xl px-4 py-3 hover:bg-presionado transition-colors"
    >
      <div className="w-9 h-9 bg-hundido rounded-lg flex items-center justify-center flex-shrink-0">
        <Mail className="w-4 h-4 text-tinta-2" />
      </div>
      <p className="flex-1 text-sm font-medium text-tinta">{avisoDelTablero(n)}</p>
      <ChevronRight className="w-4 h-4 text-tinta-3" />
    </Link>
  );
}
