import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { Hourglass } from 'lucide-react-native';
import Texto from './Texto';
import { useFormatters } from './ContextoDeAjustes';
import { ResumenPorAsignar, rutaDePorAsignar, textoDelAviso } from '@compartido/por-asignar';
import { useColores } from '../lib/colores';

/**
 * "Tenés movimientos por asignar": el recordatorio de lo que quedó pendiente.
 *
 * El gemelo de components/AvisoPorAsignar.tsx. No depende del mes que se esté
 * mirando: un retiro de noviembre sin asignar sigue pendiente en diciembre.
 */
export default function AvisoPorAsignar({ resumen }: { resumen: ResumenPorAsignar | null }) {
  const paleta = useColores();
  const fmt = useFormatters();
  if (!resumen || resumen.cantidad === 0) return null;
  const { titulo, detalle } = textoDelAviso(resumen, fmt.money);

  return (
    <Link href={rutaDePorAsignar() as never} asChild>
      <Pressable className="flex-row items-start gap-2.5 border rounded-xl px-4 py-3 bg-aviso/10 border-aviso/30">
        <View className="mt-0.5">
          <Hourglass size={16} color={paleta.aviso} />
        </View>
        <Texto className="text-sm flex-1" style={{ color: paleta.aviso }}>
          <Texto className="text-sm font-medium" style={{ color: paleta.aviso }}>{`${titulo}.`}</Texto>
          {` ${detalle}`}
        </Texto>
      </Pressable>
    </Link>
  );
}
