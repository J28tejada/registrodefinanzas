import { useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import { AlertCircle } from 'lucide-react-native';
import Texto from './Texto';
import CampoDeFecha from './CampoDeFecha';
import CampoDeHora from './CampoDeHora';
import { TECLADO_CON_LISTO } from './BarraDelTeclado';
import { useFormatters } from './ContextoDeAjustes';
import { useSesion } from './ContextoDeSesion';
import { db } from '../lib/datos';
import { useColores } from '../lib/colores';
import { guardarSaldosIniciales, guardarSaldosReales } from '@compartido/db';
import { leerSaldos } from '@compartido/cuadre-campos';
import { horaDeAhora } from '@compartido/format';
import { nombreConDigitos, type CuentaEnCuadre } from '@compartido/cuadre';
import { CUADRE, etiquetaDelSaldo, SALDO_INICIAL } from '@compartido/cuadre-textos';

/**
 * El gemelo de components/BalancesForm.tsx.
 *
 * Guarda derecho contra la base: la revisión de la ruta (`leerSaldos`) corre
 * acá, que es la misma función.
 */
export default function FormularioDeSaldos({ cuentas, para, onListo, onCancelar }: {
  cuentas: CuentaEnCuadre[];
  para: 'inicio' | 'cuadre';
  onListo: () => void;
  onCancelar: () => void;
}) {
  const paleta = useColores();
  const fmt = useFormatters();
  const { session } = useSesion();
  const ahora = () => horaDeAhora(fmt.config.timezone);
  const [fecha, setFecha] = useState(fmt.today());
  const [hora, setHora] = useState(ahora);
  const [saldos, setSaldos] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const puestos = Object.entries(saldos).filter(([, v]) => v.trim() !== '');
  const bloqueado = guardando || puestos.length === 0;

  const guardar = async () => {
    if (!session?.user?.id) return;
    setGuardando(true);
    setError('');
    try {
      const leido = leerSaldos({ fecha, hora, saldos: puestos.map(([card_id, saldo]) => ({ card_id, saldo })) }, fmt.today());
      if (!leido.ok) { setError(leido.error); return; }
      const d = db(session.user.id);
      const r = para === 'inicio' ? await guardarSaldosIniciales(d, leido.pedido) : await guardarSaldosReales(d, leido.pedido);
      if (!r.ok) { setError(r.error); return; }
      onListo();
    } catch {
      setError(CUADRE.noSeGuardo);
    } finally {
      setGuardando(false);
    }
  };

  const campo = 'w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5';

  return (
    <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-4">
      <View className="gap-1">
        <Texto className="text-sm font-medium text-tinta">{para === 'inicio' ? CUADRE.ponerInicio : CUADRE.hacer}</Texto>
        <Texto className="text-xs text-tinta-2">{para === 'inicio' ? SALDO_INICIAL.explica : CUADRE.ayuda}</Texto>
        <Texto className="text-xs text-tinta-2">{CUADRE.ayudaDisponible}</Texto>
      </View>

      <View className="flex-row gap-2">
        <View className="flex-1 gap-1">
          <Texto className="text-xs text-tinta-2">{CUADRE.fecha}</Texto>
          <CampoDeFecha
            value={fecha}
            // De un día que ya pasó no se sabe la hora: cuenta hasta el final.
            onChange={v => { setFecha(v); setHora(v === fmt.today() ? ahora() : ''); }}
            className={campo}
          />
        </View>
        <View className="flex-1 gap-1">
          <Texto className="text-xs text-tinta-2">{CUADRE.hora}</Texto>
          <CampoDeHora value={hora} onChange={setHora} className={campo} />
        </View>
      </View>

      <View className="gap-3">
        {cuentas.map(c => (
          <View key={c.id} className="gap-1">
            <Texto className="text-sm text-tinta">
              {nombreConDigitos(c)}
              <Texto className="text-xs text-tinta-2"> · {etiquetaDelSaldo(c.kind)}</Texto>
            </Texto>
            <TextInput
              keyboardType={c.kind === 'cash' ? 'decimal-pad' : 'numbers-and-punctuation'}
              inputAccessoryViewID={TECLADO_CON_LISTO}
              value={saldos[c.id] ?? ''}
              onChangeText={t => setSaldos(s => ({ ...s, [c.id]: t }))}
              placeholder={para === 'inicio' && c.inicio ? fmt.money(c.inicio.saldo / 100) : '0.00'}
              placeholderTextColor={paleta.tinta3}
              className={`${campo} text-sm text-tinta`}
            />
          </View>
        ))}
      </View>

      {error ? (
        <View className="flex-row items-start gap-2 bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
          <View className="mt-0.5"><AlertCircle size={16} color={paleta.peligro} /></View>
          <Texto className="text-peligro text-sm flex-1">{error}</Texto>
        </View>
      ) : null}

      <View className="flex-row gap-2">
        <Pressable onPress={onCancelar} className="flex-1 py-2.5 bg-hundido active:bg-presionado rounded-lg items-center">
          <Texto className="text-tinta text-sm">{CUADRE.cancelar}</Texto>
        </Pressable>
        <Pressable
          onPress={guardar} disabled={bloqueado} style={bloqueado ? { opacity: 0.5 } : undefined}
          className="flex-1 py-2.5 bg-primario active:bg-primario/85 rounded-lg flex-row items-center justify-center gap-2"
        >
          {guardando ? <ActivityIndicator size="small" color={paleta.sobrePrimario} /> : null}
          <Texto className="text-sobre-primario text-sm font-medium">{guardando ? CUADRE.guardando : CUADRE.guardar}</Texto>
        </Pressable>
      </View>
    </View>
  );
}
