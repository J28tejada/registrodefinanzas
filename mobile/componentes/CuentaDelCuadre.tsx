import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { Check, ChevronDown, ChevronRight, CircleAlert, CircleDashed } from 'lucide-react-native';
import Texto from './Texto';
import { useFormatters } from './ContextoDeAjustes';
import { useColores } from '../lib/colores';
import { CARD_KIND_LABEL, LEDGER_COLOR_MAP } from '@compartido/types';
import { nombreConDigitos, type CuentaEnCuadre, type Pista } from '@compartido/cuadre';
import {
  consejosDe, CUADRE, estadoEnPalabras, fechaDePista, montoConSigno, montoDePista, motivoDePista, textoDelMomento,
} from '@compartido/cuadre-textos';

/** Cuántas pistas se ven antes de pedir el resto. */
const A_LA_VISTA = 6;

/** El gemelo de components/AccountCheck.tsx. */
export default function CuentaDelCuadre({ cuenta: c, onPista, onAnotarDiferencia }: {
  cuenta: CuentaEnCuadre;
  onPista: (p: Pista) => void;
  onAnotarDiferencia: () => void;
}) {
  const paleta = useColores();
  const fmt = useFormatters();
  const noDa = c.estado === 'no-cuadra' && c.ultimo !== null;
  const [abierta, setAbierta] = useState(noDa);
  const [todas, setTodas] = useState(false);
  const colores = LEDGER_COLOR_MAP[c.color];
  const visibles = todas ? c.pistas : c.pistas.slice(0, A_LA_VISTA);
  const plata = (centavos: number) => montoConSigno(centavos, fmt);

  const Icono = c.estado === 'cuadra' ? Check : noDa ? CircleAlert : CircleDashed;
  const tono = c.estado === 'cuadra' ? 'text-acento' : noDa || c.estado === 'sin-inicio' ? 'text-aviso' : 'text-tinta-2';
  const colorDelTono = c.estado === 'cuadra' ? paleta.acento : noDa || c.estado === 'sin-inicio' ? paleta.aviso : paleta.tinta2;

  return (
    <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl">
      <Pressable
        onPress={() => setAbierta(v => !v)}
        accessibilityState={{ expanded: abierta }}
        className="p-4 gap-2"
      >
        <View className="flex-row items-center gap-3">
          <View className="w-11 h-8 rounded-md overflow-hidden flex-row">
            <View style={{ flex: 35, backgroundColor: colores.dark }} />
            <View style={{ flex: 65, backgroundColor: colores.main }} />
          </View>
          {/* Sin cortar: los últimos cuatro son lo que distingue dos cuentas del
              mismo banco, y van al final. */}
          <Texto className="flex-1 min-w-0 text-sm font-medium text-tinta">{nombreConDigitos(c)}</Texto>
          {c.saldo !== null ? (
            <View className="items-end">
              <Texto className="text-sm font-semibold text-tinta" style={{ fontVariant: ['tabular-nums'] }}>{plata(c.saldo)}</Texto>
              <Texto className="text-2xs text-tinta-2">{CUADRE.segunLaApp}</Texto>
            </View>
          ) : null}
          <View style={abierta ? { transform: [{ rotate: '180deg' }] } : undefined}>
            <ChevronDown size={16} color={paleta.tinta3} />
          </View>
        </View>
        {/* En su propio renglón: al lado del saldo se partía en cuatro. */}
        <View className="flex-row items-start gap-1">
          <View className="mt-px"><Icono size={14} color={colorDelTono} /></View>
          <Texto className={`text-xs flex-1 ${tono}`}>{estadoEnPalabras(c, fmt)}</Texto>
        </View>
      </Pressable>

      {abierta ? (
        <View className="border-t border-linea p-4 gap-4">
          {c.ultimo && c.ultimo.app !== null && c.ultimo.diferencia !== null ? (
            <View className="gap-2">
              <Texto className="text-xs text-tinta-2">{textoDelMomento(c.ultimo, fmt)}</Texto>
              {/* Uno debajo del otro, alineados: así se restan con la vista, y un
                  monto de cinco cifras no se corta. */}
              <View className="bg-hundido rounded-lg px-3 py-2.5 gap-1.5">
                {([
                  [CUADRE.banco, plata(c.ultimo.real)], [CUADRE.app, plata(c.ultimo.app)],
                  [CUADRE.diferencia, plata(c.ultimo.diferencia)],
                ] as const).map(([etiqueta, monto], i) => (
                  <View key={etiqueta} className="flex-row items-baseline justify-between gap-3">
                    <Texto className="text-xs text-tinta-2">{etiqueta}</Texto>
                    <Texto className={`text-sm font-medium ${i === 2 ? tono : 'text-tinta'}`}
                      style={{ fontVariant: ['tabular-nums'] }}>{monto}</Texto>
                  </View>
                ))}
              </View>
            </View>
          ) : null}

          {noDa ? (
            <View className="gap-2">
              <Texto className="text-xs font-medium text-tinta">{CUADRE.queRevisar}</Texto>
              {c.pistas.length === 0 ? <Texto className="text-xs text-tinta-2">{CUADRE.nadaQueMostrar}</Texto> : null}
              <View className="gap-1.5">
                {visibles.map(p => (
                  <Pressable
                    key={p.id}
                    onPress={() => onPista(p)}
                    className={`rounded-lg px-3 py-2.5 border ${
                      p.cuadra ? 'bg-acento/10 border-acento/30' : 'bg-hundido border-transparent active:border-linea-fuerte'
                    }`}
                  >
                    <View className="flex-row items-start justify-between gap-3">
                      <Texto className="text-sm text-tinta flex-1" numberOfLines={1}>{p.titulo}</Texto>
                      <Texto className="text-sm text-tinta" style={{ fontVariant: ['tabular-nums'] }}>{montoDePista(p, fmt)}</Texto>
                    </View>
                    <Texto className="text-xs text-tinta-2 mt-0.5">{fechaDePista(p, fmt)}</Texto>
                    <Texto className="text-xs text-tinta-2 mt-0.5">{motivoDePista(p, fmt)}</Texto>
                    {p.cuadra ? (
                      <View className="flex-row items-center gap-1 mt-1">
                        <Check size={14} color={paleta.acento} />
                        <Texto className="text-xs font-medium text-acento">{p.juntas ? CUADRE.entreTodas : CUADRE.estaEs}</Texto>
                      </View>
                    ) : null}
                  </Pressable>
                ))}
              </View>
              {c.pistas.length > A_LA_VISTA ? (
                <Pressable onPress={() => setTodas(v => !v)}>
                  <Texto className="text-xs font-medium text-tinta">
                    {todas ? CUADRE.verMenos : `${CUADRE.verTodas} (${c.pistas.length})`}
                  </Texto>
                </Pressable>
              ) : null}
              <View className="gap-1 pt-1">
                {consejosDe(c.kind, c.ultimo?.diferencia ?? 0).map(t => (
                  <Texto key={t} className="text-xs text-tinta-2">{t}</Texto>
                ))}
              </View>
              <Pressable onPress={onAnotarDiferencia} className="w-full py-2.5 bg-hundido active:bg-presionado rounded-lg items-center">
                <Texto className="text-tinta text-sm font-medium">{CUADRE.anotarDiferencia}</Texto>
              </Pressable>
            </View>
          ) : null}

          <View className="flex-row items-center justify-between gap-3">
            <Texto className="text-xs text-tinta-2 flex-1" numberOfLines={1}>
              {CARD_KIND_LABEL[c.kind]}{c.debitos.length > 0 ? ` · ${c.debitos.join(', ')}` : ''}
            </Texto>
            <Link href={`/cards/${c.id}` as never} asChild>
              <Pressable className="flex-row items-center gap-1">
                <Texto className="text-xs font-medium text-tinta">{CUADRE.verCuenta}</Texto>
                <ChevronRight size={14} color={paleta.tinta} />
              </Pressable>
            </Link>
          </View>
        </View>
      ) : null}
    </View>
  );
}
