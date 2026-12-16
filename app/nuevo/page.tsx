'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLedger } from '@/components/LedgerContext';

/**
 * La puerta de los atajos: `/nuevo?tipo=gasto` o `?tipo=ingreso`.
 *
 * No es una pantalla: abre el modal de siempre, el del botón +, y se
 * reemplaza por el tablero para que "atrás" no vuelva a una página vacía. La
 * usa el widget del iPhone hecho con Claude, que abre la web en Safari porque
 * no puede escribir en la base. Gemela de mobile/app/nuevo.tsx, que hace lo
 * mismo con `jobidai://nuevo` para la app compilada.
 *
 * Sin sesión, el middleware manda al login con `next` y la query entera:
 * después de entrar se vuelve acá y el formulario se abre igual.
 */
export default function NuevoPage() {
  return (
    <Suspense fallback={null}>
      <Nuevo />
    </Suspense>
  );
}

function Nuevo() {
  const tipo = useSearchParams().get('tipo');
  const { nuevoMovimiento } = useLedger();
  const router = useRouter();

  useEffect(() => {
    nuevoMovimiento(tipo === 'ingreso' ? 'income' : 'expense');
    router.replace('/');
  }, [tipo, nuevoMovimiento, router]);

  return null;
}
