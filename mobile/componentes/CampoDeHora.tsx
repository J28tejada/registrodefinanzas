import { useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { X } from 'lucide-react-native';
import Texto from './Texto';
import { useColores } from '../lib/colores';
import { MEDIO } from '@compartido/cuadre-textos';

/**
 * El reemplazo de `<input type="time">`, hermano de CampoDeFecha.
 *
 * Guarda y devuelve 'HH:MM' de 24 horas, como la web. Es un reloj de pared, sin
 * zona: se arma y se lee en la hora del teléfono, las dos veces igual.
 *
 * La hora es opcional en todos lados donde se usa, así que se puede vaciar: el
 * navegador trae su botón de borrar y acá hay que dibujarlo.
 */
export default function CampoDeHora({ value, onChange, className = '' }: {
  value: string;
  onChange: (hora: string) => void;
  className?: string;
}) {
  const paleta = useColores();
  const [abierto, setAbierto] = useState(false);

  const comoFecha = () => {
    const d = new Date();
    const m = /^(\d{2}):(\d{2})$/.exec(value);
    if (m) d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d;
  };

  return (
    <>
      <Pressable
        onPress={() => setAbierto(true)}
        className={`flex-row items-center ${className || 'w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2'}`}
      >
        <Texto className={`flex-1 text-sm ${value ? 'text-tinta' : 'text-tinta-2'}`}>{value || MEDIO.horaOpcional}</Texto>
        {value ? (
          <Pressable onPress={() => onChange('')} hitSlop={8} accessibilityLabel={MEDIO.quitarHora}>
            <X size={14} color={paleta.tinta2} />
          </Pressable>
        ) : null}
      </Pressable>

      {abierto ? (
        <DateTimePicker
          value={comoFecha()}
          mode="time"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          onChange={(evento, elegida) => {
            if (Platform.OS === 'android') setAbierto(false);
            if (evento.type === 'dismissed' || !elegida) return;
            onChange(`${String(elegida.getHours()).padStart(2, '0')}:${String(elegida.getMinutes()).padStart(2, '0')}`);
          }}
        />
      ) : null}

      {/* En iOS la rueda se queda abierta hasta que alguien la cierre. */}
      {abierto && Platform.OS === 'ios' ? (
        <View>
          <Pressable onPress={() => setAbierto(false)} className="py-2">
            <Texto className="text-xs text-acento text-center">Listo</Texto>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}
