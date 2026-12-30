import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, TextInput, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Search, X } from 'lucide-react-native';
import Texto from '../componentes/Texto';
import Pantalla from '../componentes/Pantalla';
import ListaDeMovimientos from '../componentes/ListaDeMovimientos';
import CampoDeFecha from '../componentes/CampoDeFecha';
import { useCuenta } from '../componentes/ContextoDeCuenta';
import { useSesion } from '../componentes/ContextoDeSesion';
import { useFormatters } from '../componentes/ContextoDeAjustes';
import { db } from '../lib/datos';
import { deleteTransaction, getAllTransactions } from '@compartido/db';
import { Transaction, TransactionFilters, TransactionType } from '@compartido/types';
import { useColores } from '../lib/colores';
import {
  ORDENES, OrdenDeMovimientos, Periodo, fechasDelPeriodo, inicioDeMes, moverMes,
  ordenValido, ordenarMovimientos, periodoInicial, textoDelRango,
} from '@compartido/movimientos-filtros';

const PESTANAS: { value: TransactionType | ''; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'income', label: 'Ingresos' },
  { value: 'expense', label: 'Gastos' },
];

/** El gemelo de app/transactions/page.tsx. */
export default function Movimientos() {
  const paleta = useColores();
  const { currentLedger, refreshLedgers, transactionVersion, setGlobalAddOpen } = useCuenta();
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

  const cargar = useCallback(async () => {
    if (!usuario) return;
    setCargando(true);
    setError(null);
    const filtros: TransactionFilters = {};
    if (currentLedger) filtros.ledger_id = currentLedger.id;
    if (busqueda) filtros.search = busqueda;
    if (tipo) filtros.type = tipo;
    if (categoria) filtros.category = categoria;
    if (desde) filtros.startDate = desde;
    if (hasta) filtros.endDate = hasta;
    try {
      setMovimientos(await getAllTransactions(db(usuario), filtros));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar los movimientos.');
    } finally {
      setCargando(false);
    }
  }, [usuario, currentLedger, busqueda, tipo, categoria, desde, hasta]);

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
          cargar();
          refreshLedgers();
        },
      },
    ]);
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

  return (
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
      <View className="flex-row items-center gap-1 min-h-7">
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
      </View>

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
        onEdit={() => setGlobalAddOpen(true)}
        onDelete={borrar}
      />
    </Pantalla>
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
