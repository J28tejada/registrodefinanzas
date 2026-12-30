import { Pressable, View } from 'react-native';
import { Link, useRouter } from 'expo-router';
import { Bell, ChevronRight, Coins, LogOut, Tags, type LucideIcon } from 'lucide-react-native';
import Texto from '../../componentes/Texto';
import Pantalla from '../../componentes/Pantalla';
import { useAjustes } from '../../componentes/ContextoDeAjustes';
import { useSesion } from '../../componentes/ContextoDeSesion';
import { supabase } from '../../lib/supabase';
import {
  SECCIONES_DE_AJUSTES, resumenGeneral, rutaDeSeccion, type SeccionDeAjustes,
} from '@compartido/ajustes-secciones';
import { useColores } from '../../lib/colores';

/** El ícono de cada sección. Va acá y no en lib/ porque es de `lucide-react-native`. */
const ICONOS: Record<SeccionDeAjustes, LucideIcon> = {
  general: Coins,
  notificaciones: Bell,
  categorias: Tags,
};

/**
 * El gemelo de app/settings/page.tsx: Configuración como los ajustes del
 * teléfono, con la cuenta arriba y una lista con el nombre de cada sección. Las
 * opciones viven en settings/<sección>.
 */
export default function Configuracion() {
  const paleta = useColores();
  const router = useRouter();
  const { settings, loaded } = useAjustes();
  const { session } = useSesion();

  const email = session?.user?.email ?? '';

  const salir = async () => {
    await supabase.auth.signOut();
    router.replace('/login');
  };

  return (
    <Pantalla className="gap-6">
      <View>
        <Texto className="text-xl font-semibold text-tinta">Configuración</Texto>
        <Texto className="text-tinta-2 text-sm">Tocá una sección para ver sus opciones</Texto>
      </View>

      {/* Cuenta */}
      <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 flex-row items-center gap-3">
        <View className="flex-1">
          <Texto className="text-sm text-tinta font-medium" numberOfLines={1}>
            {email || 'Sesión iniciada'}
          </Texto>
          <Texto className="text-xs text-tinta-2">Tus datos son solo tuyos: nadie más los ve.</Texto>
        </View>
        <Pressable
          onPress={salir}
          className="px-3 py-2 bg-hundido active:bg-peligro/85 rounded-lg flex-row items-center gap-1.5"
        >
          <LogOut size={14} color={paleta.tinta} />
          <Texto className="text-tinta text-xs font-medium">Salir</Texto>
        </Pressable>
      </View>

      {/* Las secciones: una tarjeta con la lista adentro, una fila por sección. */}
      <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl overflow-hidden">
        {SECCIONES_DE_AJUSTES.map((s, i) => {
          const Icono = ICONOS[s.id];
          // En la de moneda se lee lo elegido hoy, para no tener que entrar a ver.
          const detalle = s.id === 'general' && loaded ? resumenGeneral(settings) : s.descripcion;
          return (
            <Link key={s.id} href={rutaDeSeccion(s.id) as never} asChild>
              <Pressable
                className={`flex-row items-center gap-3 px-4 py-3.5 active:bg-hundido ${
                  i > 0 ? 'border-t border-linea' : ''
                }`}
              >
                <View className="w-8 h-8 rounded-lg bg-hundido items-center justify-center">
                  <Icono size={16} color={paleta.tinta} />
                </View>
                <View className="flex-1">
                  <Texto className="text-sm text-tinta font-medium">{s.titulo}</Texto>
                  <Texto className="text-xs text-tinta-2" numberOfLines={1}>{detalle}</Texto>
                </View>
                <ChevronRight size={16} color={paleta.tinta3} />
              </Pressable>
            </Link>
          );
        })}
      </View>
    </Pantalla>
  );
}
