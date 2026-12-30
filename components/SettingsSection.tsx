'use client';

import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { SECCIONES_DE_AJUSTES, type SeccionDeAjustes } from '@/lib/ajustes-secciones';

/**
 * El marco de una sección de Configuración: la vuelta a la lista arriba, como
 * el "‹ Ajustes" del iPhone, y el nombre de la sección.
 *
 * La vuelta es un enlace y no un `router.back()` a propósito: si la sección se
 * abrió directo —desde una notificación, por ejemplo— no hay nada atrás en el
 * historial, y el botón no haría nada.
 */
export default function SettingsSection({
  seccion,
  children,
}: {
  seccion: SeccionDeAjustes;
  children: React.ReactNode;
}) {
  const datos = SECCIONES_DE_AJUSTES.find(s => s.id === seccion)!;
  return (
    <div className="max-w-2xl mx-auto space-y-6 pt-14 md:pt-0">
      <div className="space-y-2">
        <Link
          href="/settings"
          className="inline-flex items-center gap-0.5 -ml-1 py-1 pr-2 text-sm text-tinta-2 hover:text-tinta transition-colors"
        >
          <ChevronLeft className="w-4 h-4" /> Configuración
        </Link>
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-tinta">{datos.titulo}</h1>
          <p className="text-tinta-2 text-sm">{datos.descripcion}</p>
        </div>
      </div>
      {children}
    </div>
  );
}
