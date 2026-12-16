import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight, Mail } from 'lucide-react-native';
import Texto from './Texto';
import { useSesion } from './ContextoDeSesion';
import { db } from '../lib/datos';
import { hayApi, llamarApi } from '../lib/api';
import { useColores } from '../lib/colores';
import { getEstadoDelCorreo } from '@compartido/db';
import { avisoDelTablero } from '@compartido/correos/textos';

/** Más vieja que esto, al abrir el tablero se revisa el correo de fondo. */
const REVISAR_SI_PASO_MS = 3 * 60 * 60 * 1000;

/**
 * El gemelo de components/EmailInbox.tsx: el cartel del tablero con los avisos
 * del correo por confirmar. El estado se lee directo de la base; la revisión
 * de fondo pasa por la web, porque leer Gmail pide la clave de Google.
 */
export default function AvisoDelCorreo() {
  const paleta = useColores();
  const router = useRouter();
  const { session } = useSesion();
  const usuario = session?.user?.id;
  const [n, setN] = useState(0);

  useEffect(() => {
    if (!usuario) return;
    let vigente = true;
    const leer = async () => {
      const e = await getEstadoDelCorreo(db(usuario)).catch(() => null);
      if (vigente && e) setN(e.pendientes ?? 0);
      return e;
    };
    leer().then(async e => {
      if (!e?.conectado || e.necesitaReconectar || e.pendientes === null || !hayApi) return;
      if (e.ultimoEscaneo && Date.now() - new Date(e.ultimoEscaneo).getTime() < REVISAR_SI_PASO_MS) return;
      const r = await llamarApi('/api/email/scan', { method: 'POST' }).catch(() => null);
      if (r?.ok) await leer();
    });
    return () => { vigente = false; };
  }, [usuario]);

  if (n === 0) return null;
  return (
    <Pressable
      onPress={() => router.push('/email')}
      className="flex-row items-center gap-3 bg-panel border border-t-borde-luz border-linea rounded-2xl px-4 py-3 active:bg-presionado"
    >
      <View className="w-9 h-9 bg-hundido rounded-lg items-center justify-center">
        <Mail size={16} color={paleta.tinta2} />
      </View>
      <Texto className="flex-1 text-sm font-medium text-tinta">{avisoDelTablero(n)}</Texto>
      <ChevronRight size={16} color={paleta.tinta3} />
    </Pressable>
  );
}
