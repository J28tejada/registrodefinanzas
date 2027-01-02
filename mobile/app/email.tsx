import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import {
  AlertCircle, AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, CheckCircle2, Info, Loader2, Mail,
  RefreshCw, ShoppingBag, Unlink,
} from 'lucide-react-native';
import Texto from '../componentes/Texto';
import Pantalla from '../componentes/Pantalla';
import { useCuenta } from '../componentes/ContextoDeCuenta';
import { useCategorias } from '../componentes/ContextoDeCategorias';
import { useSesion } from '../componentes/ContextoDeSesion';
import { useFormatters } from '../componentes/ContextoDeAjustes';
import { db } from '../lib/datos';
import { BASE, FALTA_LA_API, hayApi, llamarApi } from '../lib/api';
import {
  getAprendidoDelCorreo, getCards, getCorreosPorConfirmar, getEstadoDelCorreo, marcarCorreo,
  type EstadoDelCorreo,
} from '@compartido/db';
import type { Card } from '@compartido/types';
import type { Aprendido } from '@compartido/extractos/tipos';
import type { TipoDeCorreo } from '@compartido/correos/leer';
import { borradorDelCorreo, tipoDeMovimiento, traspasoDelCorreo, type CorreoPorConfirmar } from '@compartido/correos/sugerir';
import { leerCambioDeCorreo } from '@compartido/correos-campos';
import { CORREO, metaDe, pistasDe, textoRevisado, tituloPorConfirmar } from '@compartido/correos/textos';
import { useColores } from '../lib/colores';

/** Más vieja que esto, la revisión se hace sola al abrir: el cron de 3 horas puede no estar configurado. */
const REVISAR_SI_PASO_MS = 60 * 60 * 1000;

const ICONO: Record<TipoDeCorreo, typeof ShoppingBag> = {
  consumo: ShoppingBag,
  retiro: Banknote,
  deposito: ArrowDownLeft,
  transferencia_recibida: ArrowDownLeft,
  transferencia_enviada: ArrowUpRight,
};

/**
 * El gemelo de app/email/page.tsx.
 *
 * Dos cosas pasan por la web y no por la base, las dos porque piden la clave
 * de Google, que vive en el servidor: CONECTAR (se abre la pantalla de la web
 * en el navegador del sistema, porque es su dominio el que Google tiene
 * registrado) y REVISAR el correo. Todo lo demás —el estado, la lista, anotar y
 * descartar— va directo a la base con las mismas funciones de `lib/db.ts`.
 */
export default function Correo() {
  const paleta = useColores();
  const { nuevoMovimiento, refreshLedgers } = useCuenta();
  const { categorias } = useCategorias();
  const { session } = useSesion();
  const fmt = useFormatters();
  const usuario = session?.user?.id;

  const [estado, setEstado] = useState<EstadoDelCorreo | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [correos, setCorreos] = useState<CorreoPorConfirmar[]>([]);
  const [aprendido, setAprendido] = useState<Aprendido[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [error, setError] = useState('');

  const cargarEstado = useCallback(async (): Promise<EstadoDelCorreo | null> => {
    if (!usuario) return null;
    try {
      const e = await getEstadoDelCorreo(db(usuario));
      setEstado(e);
      return e;
    } catch {
      setEstado({ conectado: false, email: null, ultimoEscaneo: null, necesitaReconectar: false, pendientes: 0 });
      return null;
    }
  }, [usuario]);

  const cargarCorreos = useCallback(async () => {
    if (!usuario) return;
    const d = db(usuario);
    const [lista, aprendidos] = await Promise.all([getCorreosPorConfirmar(d), getAprendidoDelCorreo(d)]);
    setCorreos(lista);
    setAprendido(aprendidos);
  }, [usuario]);

  const revisar = useCallback(async () => {
    if (!hayApi) { setError(FALTA_LA_API); return; }
    setRevisando(true);
    setError('');
    try {
      const res = await llamarApi('/api/email/scan', { method: 'POST' });
      if (!res.ok) throw new Error();
      await Promise.all([cargarEstado(), cargarCorreos()]);
    } catch {
      setError(CORREO.errorDeRevision);
    } finally {
      setRevisando(false);
    }
  }, [cargarEstado, cargarCorreos]);

  // Al abrir: el estado, la lista, y una revisión si la última es vieja.
  useEffect(() => {
    if (!usuario) return;
    (async () => {
      const e = await cargarEstado();
      if (!e?.conectado) return;
      await cargarCorreos().catch(() => {});
      const vieja = !e.ultimoEscaneo || Date.now() - new Date(e.ultimoEscaneo).getTime() > REVISAR_SI_PASO_MS;
      if (vieja && !e.necesitaReconectar && e.pendientes !== null && hayApi) revisar();
    })();
    getCards(db(usuario)).then(setCards).catch(() => {});
  }, [usuario, cargarEstado, cargarCorreos, revisar]);

  const conectar = async () => {
    setError('');
    if (!hayApi) { setError(FALTA_LA_API); return; }
    // Vuelve cuando la persona cierra el navegador; ahí se vuelve a preguntar.
    await WebBrowser.openBrowserAsync(`${BASE}/email`);
    const e = await cargarEstado();
    if (e?.conectado) await cargarCorreos().catch(() => {});
  };

  const desconectar = () => {
    const botones = [
      { text: 'Cancelar', style: 'cancel' as const },
      {
        text: CORREO.desconectar, style: 'destructive' as const,
        onPress: async () => {
          await llamarApi('/api/email/disconnect', { method: 'POST' });
          setCorreos([]);
          await cargarEstado();
        },
      },
    ];
    Alert.alert(CORREO.confirmarDesconectar, undefined, botones);
  };

  const marcar = async (id: string, cuerpo: Record<string, unknown>) => {
    if (!usuario) return;
    const leido = leerCambioDeCorreo(cuerpo);
    if (!leido.ok) throw new Error(leido.error);
    await marcarCorreo(db(usuario), id, leido.cambio);
    setCorreos(cs => cs.filter(c => c.id !== id));
    setEstado(e => e && e.pendientes ? { ...e, pendientes: e.pendientes - 1 } : e);
  };

  // El formulario de siempre, ya lleno: lo que se guarda ahí es lo que se anota.
  const anotar = (c: CorreoPorConfirmar) => {
    const { tipo, borrador } = borradorDelCorreo(c, categorias, aprendido, cards);
    nuevoMovimiento(tipo, borrador, tx => {
      // El traspaso confirma su aviso en el mismo paso en que se guarda.
      if (tx) marcar(c.id, { estado: 'anotado', transaction_id: tx.id }).catch(() => cargarCorreos());
      else { cargarCorreos().catch(() => {}); cargarEstado(); }
      refreshLedgers();
    });
  };

  const descartar = async (c: CorreoPorConfirmar) => {
    setOcupado(c.id);
    try { await marcar(c.id, { estado: 'descartado' }); }
    catch { setError(CORREO.errorDeRevision); }
    finally { setOcupado(null); }
  };

  if (!estado) {
    return (
      <View className="flex-1 items-center justify-center">
        <Loader2 size={24} color={paleta.tinta2} />
      </View>
    );
  }

  return (
    <Pantalla className="gap-6" keyboardShouldPersistTaps="handled">
      <View>
        <Texto className="text-xl font-semibold text-tinta">{CORREO.titulo}</Texto>
        <Texto className="text-tinta-2 text-sm">{CORREO.subtitulo}</Texto>
      </View>

      {error ? (
        <View className="flex-row items-start gap-2 bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <View className="mt-0.5"><AlertCircle size={16} color={paleta.peligro} /></View>
          <Texto className="text-peligro text-sm flex-1">{error}</Texto>
        </View>
      ) : null}

      {!estado.conectado ? (
        <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-5 gap-5">
          <View className="flex-row items-center gap-3">
            <View className="w-12 h-12 bg-hundido rounded-xl items-center justify-center">
              <Mail size={24} color={paleta.tinta2} />
            </View>
            <View className="flex-1">
              <Texto className="font-semibold text-tinta">{CORREO.conectarTitulo}</Texto>
              <Texto className="text-sm text-tinta-2">{CORREO.conectarTexto}</Texto>
            </View>
          </View>

          <View className="gap-2">
            {CORREO.conectarPuntos.map(item => (
              <View key={item} className="flex-row items-start gap-2">
                <View className="mt-0.5"><CheckCircle2 size={16} color={paleta.tinta3} /></View>
                <Texto className="text-sm text-tinta-2 flex-1">{item}</Texto>
              </View>
            ))}
          </View>

          <Pressable
            onPress={conectar}
            className="w-full py-3 bg-primario active:bg-primario/85 rounded-lg flex-row items-center justify-center gap-2"
          >
            <Mail size={16} color={paleta.sobrePrimario} />
            <Texto className="text-sobre-primario text-sm font-medium">{CORREO.conectarBoton}</Texto>
          </Pressable>
        </View>
      ) : (
        <>
          <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-3">
            <View className="flex-row items-center gap-3">
              <View className="w-10 h-10 bg-hundido rounded-lg items-center justify-center">
                <Mail size={20} color={paleta.tinta2} />
              </View>
              <View className="flex-1">
                <Texto className="text-sm font-medium text-tinta" numberOfLines={1}>{estado.email}</Texto>
                <Texto className="text-xs text-tinta-2">{textoRevisado(estado.ultimoEscaneo, Date.now())}</Texto>
              </View>
              <Pressable
                onPress={revisar}
                disabled={revisando || estado.necesitaReconectar}
                style={revisando || estado.necesitaReconectar ? { opacity: 0.5 } : undefined}
                className="flex-row items-center gap-1.5 px-3 py-2 bg-hundido active:bg-presionado rounded-lg"
              >
                {revisando ? <Loader2 size={14} color={paleta.tinta} /> : <RefreshCw size={14} color={paleta.tinta} />}
                <Texto className="text-xs font-medium text-tinta">{revisando ? CORREO.revisando : CORREO.revisarAhora}</Texto>
              </Pressable>
              <Pressable onPress={desconectar} accessibilityLabel={CORREO.desconectar} className="p-2">
                <Unlink size={16} color={paleta.tinta2} />
              </Pressable>
            </View>
            {estado.necesitaReconectar ? (
              <View className="flex-row items-center gap-3 bg-aviso/10 rounded-xl px-3 py-2.5">
                <AlertTriangle size={16} color={paleta.aviso} />
                <Texto className="flex-1 text-xs text-tinta">{CORREO.reconectarTexto}</Texto>
                <Pressable onPress={conectar}>
                  <Texto className="text-xs font-medium text-tinta underline">{CORREO.reconectarBoton}</Texto>
                </Pressable>
              </View>
            ) : null}
            {estado.pendientes === null ? (
              <Texto className="text-xs text-aviso">{CORREO.faltaMigracion}</Texto>
            ) : null}
          </View>

          <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl">
            <Texto className="px-4 pt-4 pb-2 text-sm font-semibold text-tinta">{tituloPorConfirmar(correos.length)}</Texto>
            {correos.length === 0 ? (
              <View className="px-4 pb-6 pt-2 items-center">
                <View className="mb-2"><CheckCircle2 size={32} color={paleta.tinta3} /></View>
                <Texto className="text-sm text-tinta">{CORREO.vacioTitulo}</Texto>
                <Texto className="text-xs text-tinta-2 mt-1">{CORREO.vacioTexto}</Texto>
              </View>
            ) : (
              correos.map(c => {
                const Icono = ICONO[c.tipo];
                const entra = tipoDeMovimiento(c) === 'income';
                const pistas = pistasDe(c, fmt.date, traspasoDelCorreo(c, cards) !== null);
                return (
                  <View key={c.id} className="flex-row gap-3 px-4 py-3 border-t border-linea">
                    <View className="w-9 h-9 bg-hundido rounded-lg items-center justify-center">
                      <Icono size={16} color={paleta.tinta2} />
                    </View>
                    <View className="flex-1">
                      <View className="flex-row items-start justify-between gap-3">
                        <Texto className="flex-1 text-sm font-medium text-tinta" numberOfLines={1}>{c.descripcion || c.comercio}</Texto>
                        <Texto
                          className={`text-sm font-medium ${entra ? 'text-acento' : 'text-tinta'}`}
                          style={{ fontVariant: ['tabular-nums'] }}
                        >
                          {entra ? '+' : '−'}{fmt.money(c.centavos / 100)}
                        </Texto>
                      </View>
                      <Texto className="text-xs text-tinta-2 mt-0.5">{metaDe(c, fmt.date, fmt.time)}</Texto>
                      {pistas.map(p => (
                        <View key={p} className="flex-row items-start gap-1.5 mt-1">
                          <View className="mt-px"><Info size={14} color={paleta.tinta3} /></View>
                          <Texto className="flex-1 text-xs text-tinta-2">{p}</Texto>
                        </View>
                      ))}
                      <View className="flex-row gap-2 mt-2.5">
                        <Pressable
                          onPress={() => anotar(c)}
                          disabled={ocupado === c.id}
                          style={ocupado === c.id ? { opacity: 0.5 } : undefined}
                          className="px-3 py-1.5 bg-primario active:bg-primario/85 rounded-lg"
                        >
                          <Texto className="text-xs font-medium text-sobre-primario">{CORREO.anotar}</Texto>
                        </Pressable>
                        <Pressable
                          onPress={() => descartar(c)}
                          disabled={ocupado === c.id}
                          style={ocupado === c.id ? { opacity: 0.5 } : undefined}
                          className="px-3 py-1.5 bg-hundido active:bg-presionado rounded-lg"
                        >
                          <Texto className="text-xs font-medium text-tinta-2">{CORREO.noAnotar}</Texto>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </>
      )}
    </Pantalla>
  );
}
