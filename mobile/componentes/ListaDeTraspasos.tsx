import { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { ArrowLeftRight, Trash2 } from 'lucide-react-native';
import Texto from './Texto';
import { useFormatters } from './ContextoDeAjustes';
import { useSesion } from './ContextoDeSesion';
import { db } from '../lib/datos';
import { useColores } from '../lib/colores';
import { borrarTraspaso } from '@compartido/db';
import type { Traspaso } from '@compartido/types';
import { CUADRE, rutaDelTraspaso, textoDelMomento, TRASPASO } from '@compartido/cuadre-textos';

/** El gemelo de components/TransferList.tsx. */
export default function ListaDeTraspasos({ traspasos, cards, onEditar, onBorrado }: {
  traspasos: Traspaso[];
  cards: { id: string; name: string; last4: string }[];
  onEditar: (t: Traspaso) => void;
  onBorrado: () => void;
}) {
  const paleta = useColores();
  const fmt = useFormatters();
  const { session } = useSesion();
  const [error, setError] = useState('');

  const borrar = (t: Traspaso) => {
    Alert.alert(TRASPASO.confirmarBorrar, undefined, [
      { text: CUADRE.cancelar, style: 'cancel' },
      {
        text: TRASPASO.eliminar, style: 'destructive',
        onPress: async () => {
          if (!session?.user?.id) return;
          setError('');
          try {
            await borrarTraspaso(db(session.user.id), t.clase, t.id);
            onBorrado();
          } catch {
            setError(TRASPASO.noSeElimino);
          }
        },
      },
    ]);
  };

  return (
    <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl px-3">
      {error ? <Texto className="text-xs text-peligro px-1 pt-3">{error}</Texto> : null}
      {traspasos.map((t, i) => (
        <Pressable
          key={`${t.clase}-${t.id}`}
          onPress={() => onEditar(t)}
          className={`px-1 py-3 flex-row items-center gap-3 active:bg-hundido ${
            i < traspasos.length - 1 ? 'border-b border-linea' : ''
          }`}
        >
          <View className="w-8 h-8 rounded-full bg-info/20 items-center justify-center">
            <ArrowLeftRight size={16} color={paleta.info} />
          </View>
          <View className="flex-1 min-w-0">
            <Texto className="text-sm text-tinta font-medium" numberOfLines={1}>{rutaDelTraspaso(t, cards)}</Texto>
            <Texto className="text-xs text-tinta-2 mt-0.5" numberOfLines={1}>
              {textoDelMomento({ fecha: t.date, hora: t.hora }, fmt)}{t.notes ? ` · ${t.notes}` : ''}
            </Texto>
          </View>
          <Texto className="font-medium text-tinta" style={{ fontVariant: ['tabular-nums'] }}>{fmt.money(t.amount)}</Texto>
          <Pressable onPress={() => borrar(t)} accessibilityLabel={TRASPASO.borrar} className="p-1.5 active:bg-peligro/10 rounded-lg">
            <Trash2 size={14} color={paleta.tinta2} />
          </Pressable>
        </Pressable>
      ))}
    </View>
  );
}
