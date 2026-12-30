import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import Texto from './Texto';
import Pantalla from './Pantalla';
import { SECCIONES_DE_AJUSTES, type SeccionDeAjustes } from '@compartido/ajustes-secciones';
import { useColores } from '../lib/colores';

/**
 * El gemelo de components/SettingsSection.tsx: la vuelta a la lista arriba y el
 * nombre de la sección.
 *
 * Allá la vuelta es un enlace; acá es volver en la pila, porque un enlace a
 * /settings apilaría la lista encima de la sección y el gesto de deslizar desde
 * el borde llevaría de vuelta a la sección. Si la sección se abrió directo y no
 * hay nada atrás, recién ahí se reemplaza por la lista.
 */
export default function SeccionDeAjustesMarco({
  seccion,
  children,
}: {
  seccion: SeccionDeAjustes;
  children: React.ReactNode;
}) {
  const paleta = useColores();
  const router = useRouter();
  const datos = SECCIONES_DE_AJUSTES.find(s => s.id === seccion)!;

  const volver = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/settings');
  };

  return (
    <Pantalla className="gap-6" keyboardShouldPersistTaps="handled">
      <View className="gap-2">
        <Pressable onPress={volver} className="flex-row items-center gap-0.5 -ml-1 py-1 pr-2 self-start">
          <ChevronLeft size={16} color={paleta.tinta2} />
          <Texto className="text-sm text-tinta-2">Configuración</Texto>
        </Pressable>
        <View>
          <Texto className="text-xl font-semibold text-tinta">{datos.titulo}</Texto>
          <Texto className="text-tinta-2 text-sm">{datos.descripcion}</Texto>
        </View>
      </View>
      {children}
    </Pantalla>
  );
}
