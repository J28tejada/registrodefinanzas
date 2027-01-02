import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { AlertCircle, ArrowLeftRight, ChevronRight, Loader2, Plus, Scale, Trash2 } from 'lucide-react-native';
import Texto from '../componentes/Texto';
import Pantalla from '../componentes/Pantalla';
import Selector from '../componentes/Selector';
import CuentaDelCuadre from '../componentes/CuentaDelCuadre';
import FormularioDeSaldos from '../componentes/FormularioDeSaldos';
import ListaDeTraspasos from '../componentes/ListaDeTraspasos';
import { useCuenta } from '../componentes/ContextoDeCuenta';
import { useSesion } from '../componentes/ContextoDeSesion';
import { useFormatters } from '../componentes/ContextoDeAjustes';
import { db } from '../lib/datos';
import { useColores } from '../lib/colores';
import {
  borrarCuadre, getCards, getCuadre, getTransactionById, getTraspaso, marcarCorreo, updateCard,
} from '@compartido/db';
import type { Card } from '@compartido/types';
import {
  borradorDeDiferencia, borradorDePista, type Cuadre, type CuentaEnCuadre, type MovimientoDeCuenta, type Pista,
} from '@compartido/cuadre';
import {
  CUADRE, loQueFalta, preguntaDeCuenta, resumenDelDia, textoDeDiferencia, textoDelMomento, TRASPASO,
} from '@compartido/cuadre-textos';
import { controlDeCarga } from '@compartido/carga';

/** Cuántos movimientos sin cuenta se listan antes de pedir el resto. */
const SIN_CUENTA_A_LA_VISTA = 8;

/**
 * El gemelo de app/cuadre/page.tsx. Va directo a la base con las mismas
 * funciones que usan las rutas de la web.
 */
export default function PantallaDelCuadre() {
  const paleta = useColores();
  const fmt = useFormatters();
  const {
    transactionVersion, notifyTransactionSaved, refreshLedgers, refrescarInicio, nuevoMovimiento, abrirMovimiento, abrirTraspaso,
  } = useCuenta();
  const { session } = useSesion();
  const usuario = session?.user?.id;

  const [cuadre, setCuadre] = useState<Cuadre | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [cargando, setCargando] = useState(true);
  const [pedirCarga] = useState(() => controlDeCarga(setCargando));
  const [error, setError] = useState('');
  const [formulario, setFormulario] = useState<'inicio' | 'cuadre' | null>(null);
  const [todosLosSueltos, setTodosLosSueltos] = useState(false);

  const cargar = useCallback(async () => {
    if (!usuario) return;
    const carga = pedirCarga(`cuadre|${usuario}`);
    let ok = false;
    try {
      const d = db(usuario);
      const [datos, todas] = await Promise.all([getCuadre(d), getCards(d, true)]);
      if (!carga.vigente()) return;
      setError('');
      setCuadre(datos);
      setCards(todas);
      ok = true;
    } catch {
      if (carga.vigente()) setError(CUADRE.noCargo);
    } finally {
      carga.terminar(ok);
    }
  }, [usuario, pedirCarga]);

  useEffect(() => { cargar(); }, [cargar, transactionVersion]);

  const guardado = () => { notifyTransactionSaved(); refreshLedgers(); };

  const abrirPorId = async (id: string) => {
    if (!usuario) return;
    const tx = await getTransactionById(db(usuario), id).catch(() => null);
    if (tx) abrirMovimiento(tx); else cargar();
  };

  const abrirPista = async (p: Pista, c: CuentaEnCuadre) => {
    if (!usuario) return;
    if (p.ref.tipo === 'movimiento') { await abrirPorId(p.ref.id); return; }
    if (p.ref.tipo !== 'aviso') {
      const t = await getTraspaso(db(usuario), p.ref.tipo, p.ref.id).catch(() => null);
      if (t) abrirTraspaso(t); else cargar();
      return;
    }
    const { tipo, borrador } = borradorDePista(p, c.id, CUADRE.descripcionDelCargo);
    nuevoMovimiento(tipo, borrador, nuevo => {
      if (!nuevo || !borrador.email_id) return;
      marcarCorreo(db(usuario), borrador.email_id, { estado: 'anotado', transaction_id: nuevo.id }).then(cargar, cargar);
    });
  };

  const anotarDiferencia = (c: CuentaEnCuadre) => {
    const b = borradorDeDiferencia(c, CUADRE.descripcionDelAjuste);
    if (b) nuevoMovimiento(b.tipo, b.borrador);
  };

  const unir = async (debitoId: string, cuentaId: string) => {
    if (!usuario) return;
    setError('');
    try {
      const r = await updateCard(db(usuario), debitoId, { account_id: cuentaId });
      if (!r.ok) { setError(r.error); return; }
      refrescarInicio();
      cargar();
    } catch {
      setError(CUADRE.noSeGuardo);
    }
  };

  const borrarDia = (fecha: string) => {
    Alert.alert(CUADRE.confirmarBorrarDia, undefined, [
      { text: CUADRE.cancelar, style: 'cancel' },
      {
        text: TRASPASO.eliminar, style: 'destructive',
        onPress: async () => {
          if (!usuario) return;
          await borrarCuadre(db(usuario), fecha).catch(() => setError(CUADRE.noSeGuardo));
          cargar();
        },
      },
    ]);
  };

  if (cargando && !cuadre) {
    return (
      <View className="flex-1 items-center justify-center pt-14">
        <Loader2 size={24} color={paleta.tinta2} />
      </View>
    );
  }

  const cuentas = cuadre?.cuentas ?? [];
  const conInicio = cuentas.filter(c => c.inicio !== null);
  const falta = loQueFalta(cuentas);
  const deBanco = cards.filter(c => !c.archived && (c.kind === 'checking' || c.kind === 'savings'));
  const sueltos = cuadre?.sinCuenta ?? [];
  const caja = 'bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-3';

  return (
    <Pantalla className="gap-6" keyboardShouldPersistTaps="handled">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Texto className="text-xl font-semibold text-tinta">{CUADRE.titulo}</Texto>
          <Texto className="text-tinta-2 text-sm">{CUADRE.subtitulo}</Texto>
        </View>
        {conInicio.length > 0 ? (
          <Pressable
            onPress={() => setFormulario(f => (f === 'cuadre' ? null : 'cuadre'))}
            className="px-3 py-2 bg-primario active:bg-primario/85 rounded-lg flex-row items-center gap-1.5"
          >
            <Scale size={16} color={paleta.sobrePrimario} />
            <Texto className="text-sobre-primario text-sm font-medium">{CUADRE.hacer}</Texto>
          </Pressable>
        ) : null}
      </View>

      {error ? (
        <View className="flex-row items-start gap-2 bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <View className="mt-0.5"><AlertCircle size={16} color={paleta.peligro} /></View>
          <Texto className="text-peligro text-sm flex-1">{error}</Texto>
        </View>
      ) : null}
      {cuadre?.faltaMigracion ? (
        <View className="bg-aviso/10 border border-aviso/20 rounded-xl px-4 py-3">
          <Texto className="text-aviso text-sm">{CUADRE.faltaMigracion}</Texto>
        </View>
      ) : null}

      {formulario ? (
        <FormularioDeSaldos
          key={formulario}
          para={formulario}
          // Para empezar, solo las que faltan; si no falta ninguna, es que se vino a cambiarlos.
          cuentas={formulario === 'cuadre' ? conInicio : falta ? cuentas.filter(c => !c.inicio) : cuentas}
          onListo={() => { setFormulario(null); refrescarInicio(); guardado(); }}
          onCancelar={() => setFormulario(null)}
        />
      ) : null}

      {/* Lo que falta para que el cuadre sirva */}
      {cuadre && !cuadre.faltaMigracion && formulario !== 'inicio' && (falta || cuentas.length === 0) ? (
        <View className={caja}>
          <Texto className="text-sm font-medium text-tinta">{CUADRE.empezarTitulo}</Texto>
          <Texto className="text-xs text-tinta-2">{cuentas.length === 0 ? CUADRE.sinCuentas : CUADRE.empezarTexto}</Texto>
          {falta ? <Texto className="text-xs text-aviso">{falta}</Texto> : null}
          {cuentas.length === 0 ? (
            <Link href="/cards" asChild>
              <Pressable className="w-full py-2.5 bg-primario active:bg-primario/85 rounded-lg items-center">
                <Texto className="text-sobre-primario text-sm font-medium">{CUADRE.irABilletera}</Texto>
              </Pressable>
            </Link>
          ) : (
            <Pressable onPress={() => setFormulario('inicio')} className="w-full py-2.5 bg-primario active:bg-primario/85 rounded-lg items-center">
              <Texto className="text-sobre-primario text-sm font-medium">{CUADRE.ponerInicio}</Texto>
            </Pressable>
          )}
        </View>
      ) : null}

      {cuadre && cuadre.debitosSinCuenta.length > 0 && deBanco.length > 0 ? (
        <View className={caja}>
          <Texto className="text-sm font-medium text-tinta">{CUADRE.debitosTitulo}</Texto>
          {cuadre.debitosSinCuenta.map(d => (
            <View key={d.id} className="gap-1">
              <Texto className="text-xs text-tinta-2">{d.name}{d.last4 ? ` ···· ${d.last4}` : ''}</Texto>
              <Selector
                titulo={CUADRE.debitosTitulo} value="" placeholder={TRASPASO.elegir}
                onChange={id => { if (id) unir(d.id, id); }}
                opciones={deBanco.map(c => ({ valor: c.id, etiqueta: `${c.name}${c.last4 ? ` ···· ${c.last4}` : ''}` }))}
              />
            </View>
          ))}
        </View>
      ) : null}

      {cuentas.length > 0 ? (
        <View className="gap-2">
          <Texto className="text-xs font-medium text-tinta-2 px-1">{CUADRE.cuentasTitulo}</Texto>
          {cuentas.map(c => (
            <CuentaDelCuadre
              // Con el estado en la clave: la que pasa a no dar se abre sola.
              key={`${c.id}-${c.estado}`} cuenta={c}
              onPista={p => abrirPista(p, c)} onAnotarDiferencia={() => anotarDiferencia(c)}
            />
          ))}
          {conInicio.length > 0 && !falta ? (
            <Pressable onPress={() => setFormulario('inicio')}>
              <Texto className="text-xs text-tinta-2 px-1">{CUADRE.editarInicio}</Texto>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {sueltos.length > 0 ? (
        <View className={caja}>
          <View className="gap-1">
            <Texto className="text-sm font-medium text-tinta">{CUADRE.sinCuentaTitulo} · {sueltos.length}</Texto>
            <Texto className="text-xs text-tinta-2">{CUADRE.sinCuentaTexto}</Texto>
          </View>
          <View>
            {(todosLosSueltos ? sueltos : sueltos.slice(0, SIN_CUENTA_A_LA_VISTA)).map((m, i, lista) => (
              <Suelto key={m.ref_id} m={m} ultimo={i === lista.length - 1} onAbrir={() => abrirPorId(m.ref_id)} />
            ))}
          </View>
          {sueltos.length > SIN_CUENTA_A_LA_VISTA ? (
            <Pressable onPress={() => setTodosLosSueltos(v => !v)}>
              <Texto className="text-xs font-medium text-tinta">
                {todosLosSueltos ? CUADRE.verMenos : `${CUADRE.verTodas} (${sueltos.length})`}
              </Texto>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {cuadre && !cuadre.faltaMigracion && cards.length > 1 ? (
        <View className="gap-2">
          <View className="flex-row items-center justify-between gap-3 px-1">
            <Texto className="text-xs font-medium text-tinta-2 flex-1">{CUADRE.traspasosTitulo}</Texto>
            <Pressable onPress={() => nuevoMovimiento('traspaso')} className="flex-row items-center gap-1">
              <Plus size={14} color={paleta.tinta} />
              <Texto className="text-xs font-medium text-tinta">{TRASPASO.nuevo}</Texto>
            </Pressable>
          </View>
          {cuadre.traspasos.length > 0 ? (
            <ListaDeTraspasos traspasos={cuadre.traspasos} cards={cards} onEditar={abrirTraspaso} onBorrado={guardado} />
          ) : (
            <View className="py-6 px-4 items-center bg-panel border border-t-borde-luz border-linea rounded-2xl">
              <View className="mb-2"><ArrowLeftRight size={20} color={paleta.tinta3} /></View>
              <Texto className="text-xs text-tinta-2 text-center">{CUADRE.traspasosVacio}</Texto>
            </View>
          )}
        </View>
      ) : null}

      {conInicio.length > 0 && cuadre ? (
        <View className="gap-2">
          <Texto className="text-xs font-medium text-tinta-2 px-1">{CUADRE.historialTitulo}</Texto>
          {cuadre.historial.length === 0 ? (
            <Texto className="text-xs text-tinta-2 py-6 text-center bg-panel border border-t-borde-luz border-linea rounded-2xl">
              {CUADRE.historialVacio}
            </Texto>
          ) : null}
          {cuadre.historial.map(d => (
            <View key={d.fecha} className={caja}>
              <View className="flex-row items-start justify-between gap-3">
                <View className="flex-1">
                  <Texto className="text-sm font-medium text-tinta">{textoDelMomento(d, fmt)}</Texto>
                  <Texto className="text-xs text-tinta-2">{resumenDelDia(d)}</Texto>
                </View>
                <Pressable onPress={() => borrarDia(d.fecha)} accessibilityLabel={CUADRE.borrarDia} className="p-1.5 active:bg-peligro/10 rounded-lg">
                  <Trash2 size={14} color={paleta.tinta2} />
                </Pressable>
              </View>
              <View className="gap-2">
                {d.renglones.map(r => (
                  <View key={r.card_id} className="flex-row items-start justify-between gap-3">
                    <View className="flex-1">
                      <Texto className="text-sm text-tinta" numberOfLines={1}>{r.name}</Texto>
                      <Texto className={`text-xs ${r.diferencia === 0 ? 'text-acento' : r.diferencia === null ? 'text-tinta-2' : 'text-aviso'}`}>
                        {r.diferencia === null ? CUADRE.sinInicio
                          : textoDeDiferencia(r, cuentas.find(c => c.id === r.card_id)?.kind ?? 'checking', fmt)}
                      </Texto>
                    </View>
                    <Texto className="text-sm text-tinta" style={{ fontVariant: ['tabular-nums'] }}>{fmt.money(r.real / 100)}</Texto>
                  </View>
                ))}
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </Pantalla>
  );
}

/** Un movimiento que no dice de qué cuenta es: tocarlo lo abre para ponérsela. */
function Suelto({ m, ultimo, onAbrir }: { m: MovimientoDeCuenta; ultimo: boolean; onAbrir: () => void }) {
  const paleta = useColores();
  const fmt = useFormatters();
  return (
    <Pressable onPress={onAbrir} className={`py-2.5 flex-row items-center gap-3 ${ultimo ? '' : 'border-b border-linea'}`}>
      <View className="flex-1">
        <Texto className="text-sm text-tinta" numberOfLines={1}>{m.descripcion || m.categoria}</Texto>
        <Texto className="text-xs text-tinta-2 mt-0.5">
          {fmt.date(m.fecha)} · <Texto className="text-xs text-aviso font-medium">{preguntaDeCuenta(m.entra ? 'income' : 'expense')}</Texto>
        </Texto>
      </View>
      <Texto className={`text-sm font-medium ${m.entra ? 'text-acento' : 'text-tinta'}`} style={{ fontVariant: ['tabular-nums'] }}>
        {m.entra ? '+' : '−'}{fmt.money(m.centavos / 100)}
      </Texto>
      <ChevronRight size={16} color={paleta.tinta3} />
    </Pressable>
  );
}
