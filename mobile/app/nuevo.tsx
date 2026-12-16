import { useEffect } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCuenta } from '../componentes/ContextoDeCuenta';

/**
 * La puerta del widget: `jobidai://nuevo?tipo=gasto` o `?tipo=ingreso`.
 *
 * El gemelo de app/nuevo/page.tsx. No es una pantalla: no dibuja nada. Abre el
 * modal de siempre, el del botón +, y se reemplaza por el tablero para que
 * "atrás" no vuelva a una página vacía. Es una ruta y no un parámetro del
 * tablero porque así un enlace nuevo a la app se agrega sin tocar la pantalla
 * principal.
 *
 * Sin sesión, la Guardia del layout manda al login antes de que esto corra, y
 * el atajo se pierde: volver a tocarlo después de entrar es más honesto que
 * guardar un gasto pendiente de alguien que todavía no se sabe quién es.
 */
export default function Nuevo() {
  const { tipo } = useLocalSearchParams<{ tipo?: string }>();
  const { nuevoMovimiento } = useCuenta();
  const router = useRouter();

  useEffect(() => {
    nuevoMovimiento(tipo === 'ingreso' ? 'income' : 'expense');
    router.replace('/');
  }, [tipo, nuevoMovimiento, router]);

  return null;
}
