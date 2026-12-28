import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { AlertCircle, Bell } from 'lucide-react-native';
import Texto from './Texto';
import { useSesion } from './ContextoDeSesion';
import { db } from '../lib/datos';
import { getAjustesDePush, guardarAjustesDePush } from '@compartido/db';
import {
  alternarHora, etiquetaDeHora, HORAS_ELEGIBLES, leerAjustesDePush, MAX_HORAS, type AjustesDePush,
} from '@compartido/notificaciones-campos';
import { useColores } from '../lib/colores';

/**
 * El gemelo de components/NotificationsPanel.tsx.
 *
 * Las horas y el aviso del correo son los mismos (`push_ajustes`, directo con
 * RLS). Lo que no está es "Activar en este aparato": las notificaciones son
 * Web Push y llegan a la web agregada a la pantalla de inicio. Para la app
 * compilada harían falta las de Expo, con su propio servicio; eso es otra
 * decisión.
 */
export default function PanelDeNotificaciones() {
  const paleta = useColores();
  const { session } = useSesion();
  const usuario = session?.user?.id ?? '';
  const [ajustes, setAjustes] = useState<AjustesDePush | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!usuario) return;
    getAjustesDePush(db(usuario)).then(setAjustes).catch(() => undefined);
  }, [usuario]);

  const guardar = async (cambios: Partial<AjustesDePush>) => {
    if (!ajustes || !usuario) return;
    const r = leerAjustesDePush({ ...cambios });
    if (!r.ok) { setError(r.error); return; }
    const antes = ajustes;
    setAjustes({ ...antes, ...r.cambios });
    setError('');
    try {
      setAjustes(await guardarAjustesDePush(db(usuario), r.cambios));
    } catch (err) {
      setAjustes(antes);
      setError(err instanceof Error ? err.message : 'No se pudo guardar');
    }
  };

  const horas = ajustes?.horas ?? [];
  const correo = ajustes?.correo ?? true;

  return (
    <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-5">
      <View className="flex-row items-center gap-2">
        <Bell size={16} color={paleta.acento} />
        <Texto className="text-sm font-medium text-tinta flex-1">Notificaciones</Texto>
      </View>

      {error ? (
        <View className="flex-row items-start gap-2 bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <View className="mt-0.5"><AlertCircle size={16} color={paleta.peligro} /></View>
          <Texto className="text-peligro text-sm flex-1">{error}</Texto>
        </View>
      ) : null}

      <Texto className="text-xs text-tinta-2">
        Llegan a la app web agregada a la pantalla de inicio: se activan desde ahí, en
        Configuración. Las horas de acá valen para todos tus aparatos.
      </Texto>

      {/* Horas */}
      <View className="gap-2">
        <Texto className="text-sm text-tinta">Recordarme anotar a las</Texto>
        <View className="flex-row flex-wrap gap-1.5">
          {HORAS_ELEGIBLES.map(h => {
            const elegida = horas.includes(h);
            const bloqueada = !ajustes || (!elegida && horas.length >= MAX_HORAS);
            return (
              <Pressable
                key={h}
                onPress={() => guardar({ horas: alternarHora(horas, h) })}
                disabled={bloqueada}
                style={bloqueada ? { opacity: 0.5 } : undefined}
                className={`px-2.5 py-1.5 rounded-lg border ${
                  elegida ? 'bg-elevado border-linea-fuerte' : 'bg-hundido border-linea'
                }`}
              >
                <Texto className={`text-xs ${elegida ? 'text-tinta font-medium' : 'text-tinta-2'}`}>
                  {etiquetaDeHora(h)}
                </Texto>
              </Pressable>
            );
          })}
        </View>
        <Texto className="text-xs text-tinta-2">
          {horas.length === 0
            ? 'Sin horas elegidas no hay recordatorios.'
            : `Hasta ${MAX_HORAS} por día, en tu zona horaria. Pueden llegar unos minutos después de la hora.`}
        </Texto>
      </View>

      {/* Correo */}
      <Pressable
        onPress={() => guardar({ correo: !correo })}
        disabled={!ajustes}
        accessibilityRole="switch"
        accessibilityState={{ checked: correo }}
        className="w-full flex-row items-center gap-3"
      >
        <View className="flex-1">
          <Texto className="text-sm text-tinta">Avisarme lo que llega del banco</Texto>
          <Texto className="text-xs text-tinta-2">
            Cada vez que se revisa el correo y hay movimientos nuevos, para confirmarlos.
          </Texto>
        </View>
        <View
          className={`w-10 h-6 rounded-full border px-0.5 flex-row items-center ${
            correo ? 'bg-primario border-primario justify-end' : 'bg-hundido border-linea-fuerte justify-start'
          }`}
        >
          <View className={`rounded-full ${correo ? 'w-5 h-5 bg-sobre-primario' : 'w-4 h-4 ml-0.5 bg-tinta-3'}`} />
        </View>
      </Pressable>
    </View>
  );
}
