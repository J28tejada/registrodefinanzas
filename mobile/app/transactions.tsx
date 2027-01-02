import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CalendarDays, ChevronLeft, ChevronRight, ListChecks, Plus, Search, X } from 'lucide-react-native';
import Texto from '../componentes/Texto';
import Pantalla from '../componentes/Pantalla';
import ListaDeMovimientos from '../componentes/ListaDeMovimientos';
import HojaDePase from '../componentes/HojaDePase';
import Vidrio from '../componentes/Vidrio';
import CampoDeFecha from '../componentes/CampoDeFecha';
import { useCategorias } from '../componentes/ContextoDeCategorias';
import { useCuenta } from '../componentes/ContextoDeCuenta';
import { useSesion } from '../componentes/ContextoDeSesion';
import { useFormatters } from '../componentes/ContextoDeAjustes';
import { db } from '../lib/datos';
import { deleteTransaction, devolverDeCuenta, getAllTransactions } from '@compartido/db';
import { Transaction, TransactionFilters, TransactionType } from '@compartido/types';
import { useColores } from '../lib/colores';
import {
  ORDENES, OrdenDeMovimientos, Periodo, fechasDelPeriodo, inicioDeMes, moverMes,
  ordenValido, ordenarMovimientos, periodoInicial, textoDelRango,
} from '@compartido/movimientos-filtros';
import {
  PASE, PedidoDeVuelta, textoDeDevueltos, textoDeElegidos, textoDePasados,
} from '@compartido/pasar-de-cuenta';
import { controlDeCarga } from '@compartido/carga';

const PESTANAS: { value: TransactionType | ''; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'income', label: 'Ingresos' },
  { value: 'expense', label: 'Gastos' },
];

/** El gemelo de app/transactions/page.tsx. */
export default function Movimientos() {
  const paleta = useColores();
  const insets = useSafeAreaInsets();
  const { currentLedger, refreshLedgers, transactionVersion, setGlobalAddOpen, abrirMovimiento } = useCuenta();
  const { refrescar: refrescarCategorias } = useCategorias();
  const { session } = useSesion();
  const fmt = useFormatters();
  const usuario = session?.user?.id;
  const mesDeHoy = inicioDeMes(fmt.today());

  // Los mismos parámetros que la web lee de la URL: el tablero enlaza acá con
  // la categoría y el rango del mes ya puestos.
  const params = useLocalSearchParams<{
    category?: string; type?: string; startDate?: string; endDate?: string; orden?: string;
  }>();

  const [movimientos, setMovimientos] = useState<Transaction[]>([]);
  const [cargando, setCargando] = useState(true);
  const [pedirCarga] = useState(() => controlDeCarga(setCargando));
  const [error, setError] = useState<string | null>(null);

  const [busqueda, setBusqueda] = useState('');
  const [tipo, setTipo] = useState<TransactionType | ''>(
    params.type === 'income' || params.type === 'expense' ? params.type : '',
  );
  const [categoria, setCategoria] = useState(params.category ?? '');
  // Siempre hay un periodo: por defecto el mes actual. Ver todo lo que hubo
  // desde siempre es posible (rango sin fechas), pero hay que pedirlo.
  const [periodo, setPeriodo] = useState<Periodo>(
    () => periodoInicial(params.startDate, params.endDate, fmt.today(), params.category),
  );
  const [orden, setOrden] = useState<OrdenDeMovimientos>(ordenValido(params.orden));
  const [verFiltros, setVerFiltros] = useState(
    periodo.modo === 'rango' && Boolean(periodo.desde || periodo.hasta),
  );
  const { desde, hasta } = fechasDelPeriodo(periodo);

  // Los elegidos para pasar de cuenta; null = no se está eligiendo. Se guarda el
  // movimiento y no solo el id: se puede buscar "hosting", elegirlos, buscar
  // otra cosa y seguir eligiendo, y los primeros ya no están en la lista.
  const [elegidos, setElegidos] = useState<Map<string, Transaction> | null>(null);
  const [hojaAbierta, setHojaAbierta] = useState(false);
  /** El cartel de lo último que se pasó, con lo que hace falta para deshacerlo. */
  const [pase, setPase] = useState<{ texto: string; vuelta: PedidoDeVuelta | null } | null>(null);
  const [deshaciendo, setDeshaciendo] = useState(false);

  // De qué filtros es la lista que se ve. Al escribir en el buscador la vieja
  // sigue ahí un momento, y "Elegir todos" no puede agarrar esa.
  const clave = [currentLedger?.id, busqueda, tipo, categoria, desde, hasta].join('|');
  const [claveCargada, setClaveCargada] = useState('');
  // El id y no el objeto: al guardar cambian sus saldos, y con ellos el objeto,
  // y eso volvía a pedir la lista entera una segunda vez.
  const cuentaId = currentLedger?.id ?? '';

  const cargar = useCallback(async () => {
    if (!usuario) return;
    const carga = pedirCarga(`${usuario}|${clave}`);
    let ok = false;
    setError(null);
    const filtros: TransactionFilters = {};
    if (cuentaId) filtros.ledger_id = cuentaId;
    if (busqueda) filtros.search = busqueda;
    if (tipo) filtros.type = tipo;
    if (categoria) filtros.category = categoria;
    if (desde) filtros.startDate = desde;
    if (hasta) filtros.endDate = hasta;
    try {
      const lista = await getAllTransactions(db(usuario), filtros);
      if (!carga.vigente()) return;
      setMovimientos(lista);
      setClaveCargada(clave);
      ok = true;
    } catch (err) {
      if (!carga.vigente()) return;
      setError(err instanceof Error ? err.message : 'Error al cargar los movimientos.');
    } finally {
      carga.terminar(ok);
    }
  }, [usuario, cuentaId, busqueda, tipo, categoria, desde, hasta, clave, pedirCarga]);

  // Con un respiro: escribir en el buscador no dispara una consulta por tecla.
  useEffect(() => {
    const t = setTimeout(cargar, 300);
    return () => clearTimeout(t);
  }, [cargar, transactionVersion]);

  const borrar = (id: string) => {
    Alert.alert('¿Eliminar esta transacción?', undefined, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar', style: 'destructive',
        onPress: async () => {
          if (!usuario) return;
          await deleteTransaction(db(usuario), id);
          setMovimientos(antes => antes.filter(tx => tx.id !== id));
          cargar();
          refreshLedgers();
        },
      },
    ]);
  };

  // Lo elegido en una cuenta no sigue elegido al mirar otra.
  useEffect(() => { setElegidos(null); setPase(null); }, [cuentaId]);

  const alternar = (tx: Transaction) => setElegidos(antes => {
    const ahora = new Map(antes ?? []);
    if (!ahora.delete(tx.id)) ahora.set(tx.id, tx);
    return ahora;
  });

  const deshacer = async (vuelta: PedidoDeVuelta) => {
    if (!usuario) return;
    setDeshaciendo(true);
    try {
      const r = await devolverDeCuenta(db(usuario), vuelta);
      // Con el error a la vista el botón sigue: se puede volver a intentar.
      if (!r.ok) { setPase({ texto: r.error, vuelta }); return; }
      setPase({ texto: textoDeDevueltos(r), vuelta: null });
      refrescarCategorias();
      cargar();
      refreshLedgers();
    } catch {
      setPase({ texto: PASE.falloAlDeshacer, vuelta });
    } finally {
      setDeshaciendo(false);
    }
  };

  // Tocar una fecha pasa a rango a medida, arrancando de lo que se estaba viendo.
  const cambiarDesde = (v: string) => setPeriodo({ modo: 'rango', desde: v, hasta });
  const cambiarHasta = (v: string) => setPeriodo({ modo: 'rango', desde, hasta: v });
  const volverAlMes = () => {
    setPeriodo({ modo: 'mes', mes: desde ? inicioDeMes(desde) : mesDeHoy });
    setVerFiltros(false);
  };
  const esMesActual = periodo.modo === 'mes' && periodo.mes === mesDeHoy;
  const moverPeriodo = (pasos: number) => {
    if (periodo.modo !== 'mes') return;
    const siguiente = moverMes(periodo.mes, pasos);
    // No hay movimientos del futuro que mirar: el mes actual es el tope.
    if (siguiente > mesDeHoy) return;
    setPeriodo({ modo: 'mes', mes: siguiente });
  };
  const resaltarCalendario = verFiltros || periodo.modo === 'rango';

  // El orden se hace acá y no en la base: es la misma lista del periodo,
  // solo dada vuelta, y cambiarlo no tiene por qué volver a pedirla.
  const visibles = ordenarMovimientos(movimientos, orden);

  const fueraDeVista = elegidos
    ? [...elegidos.keys()].filter(id => !movimientos.some(tx => tx.id === id)).length : 0;
  const listaAlDia = !cargando && claveCargada === clave;
  const todosElegidos = !!elegidos && visibles.length > 0 && visibles.every(tx => elegidos.has(tx.id));
  const elegirTodos = () => setElegidos(antes =>
    todosElegidos ? new Map() : new Map([...(antes ?? []), ...visibles.map(tx => [tx.id, tx] as const)]));
  const sinTodos = !listaAlDia || visibles.length === 0;

  return (
    <View className="flex-1">
    <Pantalla className="gap-5">
      <View className="flex-row items-center justify-between">
        <View className="flex-1">
          <Texto className="text-xl font-semibold text-tinta" numberOfLines={1}>
            {currentLedger ? currentLedger.name : 'Todos los movimientos'}
          </Texto>
          <Texto className="text-tinta-2 text-sm">{movimientos.length} {movimientos.length === 1 ? 'movimiento' : 'movimientos'}</Texto>
        </View>
        <View className="flex-row gap-2">
          <Pressable
            onPress={() => setVerFiltros(v => !v)}
            className={`p-2 rounded-lg border ${
              resaltarCalendario
                ? 'bg-hundido border-linea-fuerte'
                : 'border-linea-fuerte'
            }`}
          >
            <CalendarDays size={16} color={resaltarCalendario ? paleta.tinta : paleta.tinta2} />
          </Pressable>
          <Pressable
            onPress={() => setGlobalAddOpen(true)}
            className="flex-row items-center gap-2 px-4 py-2 bg-primario active:bg-primario/85 rounded-lg"
          >
            <Plus size={16} color={paleta.sobrePrimario} />
          </Pressable>
        </View>
      </View>

      {error && !cargando ? (
        <View className="bg-peligro/10 border border-peligro/30 rounded-xl p-4">
          <Texto className="text-peligro text-sm">{error}</Texto>
        </View>
      ) : null}

      {/* El periodo, siempre a la vista: se sabe de qué fechas es la lista sin
          abrir nada. Un mes se recorre con las flechas, como en el tablero. */}
      <View className="flex-row flex-wrap items-center gap-1 min-h-7">
        {periodo.modo === 'mes' ? (
          <>
            <Pressable onPress={() => moverPeriodo(-1)} className="p-0.5">
              <ChevronLeft size={16} color={paleta.tinta2} />
            </Pressable>
            <Texto className="text-sm text-tinta text-center" style={{ minWidth: 130 }}>
              {fmt.monthLabel(periodo.mes)}
            </Texto>
            <Pressable onPress={() => moverPeriodo(1)} disabled={esMesActual} className="p-0.5"
              style={esMesActual ? { opacity: 0.3 } : undefined}>
              <ChevronRight size={16} color={paleta.tinta2} />
            </Pressable>
            {!esMesActual ? (
              <Pressable onPress={() => setPeriodo({ modo: 'mes', mes: mesDeHoy })} className="ml-1">
                <Texto className="text-xs font-medium text-tinta">Hoy</Texto>
              </Pressable>
            ) : null}
          </>
        ) : (
          <>
            <Texto className="text-sm text-tinta">{textoDelRango(desde, hasta, fmt.date)}</Texto>
            <Pressable onPress={volverAlMes} className="ml-2">
              <Texto className="text-xs font-medium text-tinta-2">Ver por mes</Texto>
            </Pressable>
          </>
        )}
        {/* Con texto y no solo el ícono: nadie adivina que ahí se pasan de cuenta. */}
        {movimientos.length > 0 || elegidos ? (
          <Pressable
            onPress={() => { setElegidos(antes => (antes ? null : new Map())); setPase(null); }}
            className="ml-auto flex-row items-center gap-1.5"
          >
            <ListChecks size={14} color={paleta.tinta} />
            <Texto className="text-xs font-medium text-tinta">
              {elegidos ? PASE.dejarDeElegir : PASE.elegirVarios}
            </Texto>
          </Pressable>
        ) : null}
      </View>

      {/* Lo que se acaba de pasar. Queda hasta cerrarlo o cambiar de cuenta. */}
      {pase ? (
        <View className="bg-hundido border border-linea rounded-xl px-4 py-3 flex-row items-start gap-3">
          <Texto className="flex-1 text-sm text-tinta">{pase.texto}</Texto>
          {pase.vuelta ? (
            <Pressable
              onPress={() => { if (pase.vuelta) deshacer(pase.vuelta); }}
              disabled={deshaciendo}
              style={deshaciendo ? { opacity: 0.5 } : undefined}
            >
              <Texto className="text-sm font-medium text-tinta underline">
                {deshaciendo ? PASE.deshaciendo : PASE.deshacer}
              </Texto>
            </Pressable>
          ) : null}
          <Pressable onPress={() => setPase(null)} accessibilityLabel={PASE.cerrar} hitSlop={8} className="p-0.5">
            <X size={16} color={paleta.tinta2} />
          </Pressable>
        </View>
      ) : null}

      {/* Tipo, orden y buscador. En la web el tipo y el orden van uno al lado
          del otro a partir de `sm:`, que en un teléfono no aplica: van apilados. */}
      <View className="gap-2">
        <View className="flex-row gap-0.5 bg-hundido rounded-lg p-0.5">
          {PESTANAS.map(({ value, label }) => {
            const activa = tipo === value;
            return (
              <Pressable key={value} onPress={() => setTipo(value)}
                className={`flex-1 px-3 py-1.5 rounded-md items-center ${activa ? 'bg-elevado' : ''}`}>
                <Texto className={`text-xs font-medium ${activa ? 'text-tinta' : 'text-tinta-2'}`}>{label}</Texto>
              </Pressable>
            );
          })}
        </View>

        <View className="flex-row gap-0.5 bg-hundido rounded-lg p-0.5">
          {ORDENES.map(({ value, label }) => {
            const activa = orden === value;
            return (
              <Pressable key={value} onPress={() => setOrden(value)}
                className={`flex-1 px-3 py-1.5 rounded-md items-center ${activa ? 'bg-elevado' : ''}`}>
                <Texto className={`text-xs font-medium ${activa ? 'text-tinta' : 'text-tinta-2'}`}>{label}</Texto>
              </Pressable>
            );
          })}
        </View>

        <View className="relative">
          <View className="absolute left-3 top-1/2 -translate-y-1/2 z-10">
            <Search size={16} color={paleta.tinta2} />
          </View>
          <TextInput
            value={busqueda}
            onChangeText={setBusqueda}
            placeholder="Buscar..."
            className="w-full bg-hundido border border-linea rounded-lg pl-9 pr-8 py-2 text-sm text-tinta placeholder:text-tinta-3 focus:border-tinta-3"
            style={{ fontFamily: 'Inter_400Regular' }}
          />
          {busqueda ? (
            <Pressable onPress={() => setBusqueda('')}
              className="absolute right-3 top-1/2 -translate-y-1/2">
              <X size={16} color={paleta.tinta2} />
            </Pressable>
          ) : null}
        </View>
      </View>

      {/* La categoría, cuando se llegó desde el tablero. Las fechas ya se leen
          arriba, en el periodo. */}
      {categoria ? (
        <View className="flex-row flex-wrap gap-2">
          <Etiqueta texto={`Categoría: ${categoria}`} onQuitar={() => setCategoria('')}
            className="bg-hundido border-linea-fuerte" color="text-tinta" />
        </View>
      ) : null}

      {/* Fechas a medida (se abre con el calendario de arriba) */}
      {verFiltros ? (
        <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-3">
          <Texto className="text-xs text-tinta-2 font-medium">Elegir fechas</Texto>
          <View className="flex-row gap-3">
            <View className="flex-1 gap-1.5">
              <Texto className="text-xs text-tinta-2 leading-6">Desde</Texto>
              <CampoDeFecha value={desde} onChange={cambiarDesde} />
            </View>
            <View className="flex-1 gap-1.5">
              <Texto className="text-xs text-tinta-2 leading-6">Hasta</Texto>
              <CampoDeFecha value={hasta} onChange={cambiarHasta} />
            </View>
          </View>
          {periodo.modo === 'rango' ? (
            <Pressable onPress={volverAlMes} className="flex-row items-center gap-1">
              <X size={14} color={paleta.tinta2} />
              <Texto className="text-xs text-tinta-2">Volver al mes</Texto>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <ListaDeMovimientos
        transactions={visibles}
        loading={cargando}
        onEdit={abrirMovimiento}
        onDelete={borrar}
        elegidos={elegidos ? new Set(elegidos.keys()) : null}
        onAlternar={alternar}
      />

      {/* El lugar que tapa la barra, para llegar a la última fila. */}
      {elegidos ? <View className="h-16" /> : null}
    </Pantalla>

    {/* Fuera del ScrollView: se queda quieta encima de la barra de abajo, que
        mide 62px, con 8 de aire. Es el `bottom-sobre-barra` de la web. */}
    {elegidos ? (
      <Vidrio
        className="absolute left-3 right-3 border border-t-borde-luz border-linea rounded-2xl z-20 px-4 py-2.5 flex-row items-center gap-3"
        style={{ bottom: Math.max(insets.bottom, 12) + 70 }}
      >
        <Texto className="flex-1 text-xs text-tinta leading-tight">
          {textoDeElegidos(elegidos.size, fueraDeVista)}
        </Texto>
        <Pressable onPress={elegirTodos} disabled={sinTodos} style={sinTodos ? { opacity: 0.5 } : undefined}>
          <Texto className="text-xs font-medium text-tinta-2">{todosElegidos ? PASE.ninguno : PASE.todos}</Texto>
        </Pressable>
        <Pressable
          onPress={() => setHojaAbierta(true)}
          disabled={elegidos.size === 0}
          accessibilityLabel={PASE.boton}
          style={elegidos.size === 0 ? { opacity: 0.5 } : undefined}
          className="px-4 py-2 bg-primario active:bg-primario/85 rounded-lg"
        >
          <Texto className="text-sm font-medium text-sobre-primario">{PASE.pasar}</Texto>
        </Pressable>
      </Vidrio>
    ) : null}

    {hojaAbierta && elegidos ? (
      <HojaDePase
        movimientos={[...elegidos.values()]}
        onCerrar={() => setHojaAbierta(false)}
        onPasados={(r, destino) => {
          setHojaAbierta(false);
          setElegidos(null);
          setPase({
            texto: textoDePasados(r, destino.name),
            vuelta: { ledger_id: destino.id, anteriores: r.anteriores, creadas: r.creadas.map(c => c.id) },
          });
          cargar();
          refreshLedgers();
        }}
      />
    ) : null}
    </View>
  );
}

/** Una etiqueta de filtro activo, con su cruz para quitarlo. */
function Etiqueta({ texto, onQuitar, className, color }: {
  texto: string; onQuitar: () => void; className: string; color: string;
}) {
  const paleta = useColores();
  return (
    <View className={`flex-row items-center gap-1.5 px-3 py-1 border rounded-full ${className}`}>
      <Texto className={`text-xs ${color}`}>{texto}</Texto>
      <Pressable onPress={onQuitar}><X size={12} color={paleta.tinta2} /></Pressable>
    </View>
  );
}
