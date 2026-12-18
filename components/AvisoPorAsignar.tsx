'use client';

import Link from 'next/link';
import { Hourglass } from 'lucide-react';
import { useFormatters } from './SettingsContext';
import { ResumenPorAsignar, rutaDePorAsignar, textoDelAviso } from '@/lib/por-asignar';

/**
 * "Tenés movimientos por asignar": el recordatorio de lo que quedó pendiente.
 *
 * Va en el tablero y no solo en la lista porque lo pendiente no es de un mes:
 * un retiro de noviembre sin asignar sigue ahí aunque se esté mirando
 * diciembre, y si el aviso dependiera del mes elegido se perdería de vista.
 */
export default function AvisoPorAsignar({ resumen }: { resumen: ResumenPorAsignar | null }) {
  const fmt = useFormatters();
  if (!resumen || resumen.cantidad === 0) return null;
  const { titulo, detalle } = textoDelAviso(resumen, fmt.money);

  return (
    <Link
      href={rutaDePorAsignar()}
      className="flex items-start gap-2.5 border rounded-xl px-4 py-3 text-sm transition-colors hover:brightness-110 bg-aviso/10 border-aviso/30 text-aviso"
    >
      <Hourglass className="w-4 h-4 mt-0.5 flex-shrink-0" />
      <span className="min-w-0">
        <span className="font-medium">{titulo}.</span> {detalle}
      </span>
    </Link>
  );
}
