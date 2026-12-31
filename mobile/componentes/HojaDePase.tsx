import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertCircle, X } from 'lucide-react-native';
import Texto from './Texto';
import Vidrio from './Vidrio';
import Selector from './Selector';
import { useCuenta } from './ContextoDeCuenta';
import { useSesion } from './ContextoDeSesion';
import { useCategoriasDe } from './ContextoDeCategorias';
import { useFormatters } from './ContextoDeAjustes';
import { SOMBRA_CHICA } from './RevisionDeExtracto';
import { useColores } from '../lib/colores';
import { db } from '../lib/datos';
import { pasarDeCuenta } from '@compartido/db';
import { Category, LEDGER_COLOR_MAP, LedgerWithStats, Transaction, TransactionType } from '@compartido/types';
import { POR_ASIGNAR } from '@compartido/por-asignar';
import {
  CategoriaAlPasar, CategoriasAlPasar, eleccionInicial, etiquetaDeCategoria, explicarCategoria,
  losQueSePasan, PASE, PreviaDeTipo, previaDelPase, ResultadoDePase, textoDelBoton, textoDeLoElegido,
  textoDeLosQueYaEstan,
} from '@compartido/pasar-de-cuenta';

/** El valor del selector para "la misma que tienen": ninguna categoría se llama así. */
const MISMA = '__misma';

/**
 * La hoja para pasar movimientos a otra cuenta: a cuál, y con qué categoría.
 *
 * El gemelo de components/MoveToLedgerSheet.tsx. Con estado y con la base; lo
 * que se dibuja está en `PanelDePase`, que es lo que muestra la galería.
 */
export default function HojaDePase({ movimientos, onCerrar, onPasados }: {
  movimientos: Transaction[];
  onCerrar: () => void;
  onPasados: (r: ResultadoDePase, destino: LedgerWithStats) => void;
}) {
  const { ledgers } = useCuenta();
  const { session } = useSesion();
  const fmt = useFormatters();
  const usuario = session?.user?.id;
  // Una cuenta donde ya están todos no es un destino.
  const cuentas = ledgers.filter(l => losQueSePasan(movimientos, l.id).length > 0);

  const [destinoId, setDestinoId] = useState(cuentas.length === 1 ? cuentas[0].id : '');
  const [elegidas, setElegidas] = useState<CategoriasAlPasar>({});
  const [pasando, setPasando] = useState(false);
  const [error, setError] = useState('');
  const { categorias, cargando, error: errorCats, refrescar } = useCategoriasDe(destinoId || null);

  const pasar = async (pedidas: CategoriasAlPasar) => {
    const destino = cuentas.find(l => l.id === destinoId);
    if (!destino || !usuario) return;
    setPasando(true);
    setError('');
    try {
      const r = await pasarDeCuenta(db(usuario), {
        ids: losQueSePasan(movimientos, destino.id).map(m => m.id), ledger_id: destino.id, categorias: pedidas,
      });
      if (!r.ok) { setError(r.error); return; }
      refrescar();
      onPasados(r, destino);
    } catch {
      setError(PASE.fallo);
    } finally {
      setPasando(false);
    }
  };

  return (
    <PanelDePase
      movimientos={movimientos} cuentas={cuentas} destinoId={destinoId}
      onDestino={id => { setDestinoId(id); setElegidas({}); setError(''); }}
      categorias={categorias} cargando={cargando}
      elegidas={elegidas} onElegir={(tipo, c) => setElegidas(p => ({ ...p, [tipo]: c }))}
      dinero={fmt.money} pasando={pasando} error={error || (destinoId ? errorCats : '')}
      // Sin las categorías cargadas no se puede decir cuáles se van a crear.
      bloqueada={!!errorCats}
      onPasar={pasar} onCerrar={onCerrar}
    />
  );
}

/** Lo que se dibuja, solo con props. Con `enLinea` va suelto, para la galería. */
export function PanelDePase({
  movimientos, cuentas, destinoId, onDestino, categorias, cargando, elegidas, onElegir,
  dinero, pasando, error, bloqueada = false, onPasar, onCerrar, enLinea = false,
}: {
  movimientos: Transaction[];
  /** Las que sirven de destino. */
  cuentas: LedgerWithStats[];
  /** Vacío = todavía no se eligió. */
  destinoId: string;
  onDestino: (id: string) => void;
  /** Las de la cuenta elegida. */
  categorias: Category[];
  cargando: boolean;
  elegidas: CategoriasAlPasar;
  onElegir: (tipo: TransactionType, c: CategoriaAlPasar) => void;
  dinero: (n: number) => string;
  pasando: boolean;
  error: string;
  bloqueada?: boolean;
  onPasar: (categorias: CategoriasAlPasar) => void;
  onCerrar: () => void;
  enLinea?: boolean;
}) {
  const paleta = useColores();
  const insets = useSafeAreaInsets();
  const destino = cuentas.find(l => l.id === destinoId) ?? null;
  const aPasar = destino ? losQueSePasan(movimientos, destino.id) : [];
  const yaEstan = destino ? movimientos.length - aPasar.length : 0;
  const previas = destino && !cargando ? previaDelPase(aPasar, categorias) : [];
  const eleccionDe = (p: PreviaDeTipo) => elegidas[p.tipo] ?? eleccionInicial(p);
  const lista = !!destino && !cargando && !pasando && !bloqueada;

  // El botón atrás y el fondo cierran; mientras se pasan, no.
  const cerrar = () => { if (!pasando) onCerrar(); };

  const cuerpo = (
    <>
      <Texto className="text-sm text-tinta">{textoDeLoElegido(movimientos, dinero)}</Texto>

      {cuentas.length === 0 ? (
        <Texto className="text-sm text-aviso">{PASE.sinOtraCuenta}</Texto>
      ) : (
        <View className="gap-1.5">
          <Texto className="text-xs text-tinta-2 font-medium">{PASE.cuenta}</Texto>
          {cuentas.map(l => {
            const esta = l.id === destinoId;
            return (
              <Pressable
                key={l.id}
                onPress={() => onDestino(l.id)}
                disabled={pasando}
                accessibilityRole="radio"
                accessibilityState={{ checked: esta }}
                className={`w-full px-3 py-2.5 rounded-xl border flex-row items-center gap-3 ${
                  esta ? 'bg-elevado border-linea-fuerte' : 'bg-hundido border-transparent'
                }`}
                style={esta ? SOMBRA_CHICA : undefined}
              >
                <View className="w-4 h-4 rounded" style={{ backgroundColor: LEDGER_COLOR_MAP[l.color].main }} />
                <Texto className="flex-1 text-sm text-tinta">{l.name}</Texto>
                <View
                  className={`w-4 h-4 rounded-full border-2 items-center justify-center ${
                    esta ? 'border-tinta' : 'border-tinta-3'
                  }`}
                >
                  {esta ? <View className="w-2 h-2 rounded-full bg-tinta" /> : null}
                </View>
              </Pressable>
            );
          })}
          {destino && destino.memberCount > 1 ? (
            <Texto className="text-xs text-aviso">{PASE.compartida}</Texto>
          ) : null}
          {destino && yaEstan > 0 ? (
            <Texto className="text-xs text-tinta-2">{textoDeLosQueYaEstan(yaEstan, destino.name)}</Texto>
          ) : null}
        </View>
      )}

      {destino && cargando ? <Texto className="text-xs text-tinta-2">{PASE.cargando}</Texto> : null}

      {previas.map(p => (
        <SelectorDeCategoria
          key={p.tipo}
          previa={p}
          etiqueta={etiquetaDeCategoria(p.tipo, previas.length > 1)}
          categorias={categorias}
          cuenta={destino?.name ?? ''}
          eleccion={eleccionDe(p)}
          onElegir={c => onElegir(p.tipo, c)}
        />
      ))}

      {cuentas.length > 0 ? <Texto className="text-xs text-tinta-2">{PASE.nota}</Texto> : null}

      {error ? (
        <View className="flex-row items-center gap-2 bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
          <AlertCircle size={16} color={paleta.peligro} />
          <Texto className="flex-1 text-peligro text-sm">{error}</Texto>
        </View>
      ) : null}
    </>
  );

  const panel = (
    <Vidrio className={`border border-t-borde-luz border-linea ${enLinea ? 'rounded-2xl' : 'rounded-t-2xl max-h-[92%]'}`}>
      <View className="px-5 py-4 border-b border-linea flex-row items-center justify-between gap-3">
        <Texto className="text-base font-semibold text-tinta">{PASE.titulo}</Texto>
        <Pressable onPress={cerrar} accessibilityLabel={PASE.cerrar} hitSlop={8} className="p-1 -m-1">
          <X size={20} color={paleta.tinta2} />
        </Pressable>
      </View>

      {enLinea ? (
        <View className="px-5 py-4 gap-5">{cuerpo}</View>
      ) : (
        <ScrollView contentContainerClassName="px-5 py-4 gap-5">{cuerpo}</ScrollView>
      )}

      {/* Lo mismo que el `pb-safe` de la web: en un teléfono la hoja llega al
          borde, y sin el margen los botones quedan debajo de la barra de gestos. */}
      <View
        className="px-5 pt-4 border-t border-linea flex-row gap-3"
        style={{ paddingBottom: enLinea ? 16 : Math.max(16, insets.bottom) }}
      >
        <Pressable onPress={cerrar} disabled={pasando}
          className="flex-1 py-2.5 bg-hundido active:bg-presionado rounded-lg items-center">
          <Texto className="text-tinta text-sm">{PASE.cancelar}</Texto>
        </Pressable>
        <Pressable
          onPress={() => onPasar(Object.fromEntries(previas.map(p => [p.tipo, eleccionDe(p)])))}
          disabled={!lista}
          accessibilityRole="button"
          // `flex` por estilo: la clase `flex-[2]` de la web acá no deja base 0.
          style={{ flexGrow: 2, flexShrink: 1, flexBasis: 0, opacity: lista ? 1 : 0.5 }}
          className="py-2.5 bg-primario active:bg-primario/85 rounded-lg flex-row items-center justify-center gap-2"
        >
          {pasando ? <ActivityIndicator size="small" color={paleta.sobrePrimario} /> : null}
          <Texto className="text-sobre-primario text-sm font-medium">
            {pasando ? PASE.pasando : textoDelBoton(aPasar.length)}
          </Texto>
        </Pressable>
      </View>
    </Vidrio>
  );

  if (enLinea) return panel;

  return (
    <Modal visible transparent animationType="slide" onRequestClose={cerrar}>
      <View className="flex-1 bg-black/40 justify-end">
        <Pressable onPress={cerrar} accessibilityLabel={PASE.cerrar} className="flex-1" />
        {panel}
      </View>
    </Modal>
  );
}

/** La categoría que les queda allá a los de un tipo y, si tiene, la subcategoría. */
function SelectorDeCategoria({ previa, etiqueta, categorias, cuenta, eleccion, onElegir }: {
  previa: PreviaDeTipo;
  etiqueta: string;
  categorias: Category[];
  /** El nombre de la cuenta a la que van. */
  cuenta: string;
  eleccion: CategoriaAlPasar;
  onElegir: (c: CategoriaAlPasar) => void;
}) {
  const principales = categorias.filter(c => c.type === previa.tipo && !c.parent_id);
  const elegida = eleccion.modo === 'elegida' ? eleccion : null;
  const actual = elegida ? principales.find(c => c.name === elegida.category) : undefined;
  const subs = actual
    ? categorias.filter(c => c.parent_id === actual.id).sort((a, b) => a.name.localeCompare(b.name, 'es'))
    : [];
  const explicacion = explicarCategoria(previa, eleccion, cuenta);

  return (
    <View className="gap-3">
      <View className="gap-1.5">
        <Texto className="text-xs text-tinta-2 font-medium">{etiqueta}</Texto>
        <Selector
          titulo={etiqueta}
          value={elegida ? elegida.category : MISMA}
          onChange={v => onElegir(v === MISMA
            ? { modo: 'misma' }
            : { modo: 'elegida', category: v, subcategory: null })}
          opciones={[
            // Con todos en "Por asignar", "la misma" sería esa: no hace falta dos veces.
            ...(previa.conCategoria > 0 ? [{ valor: MISMA, etiqueta: PASE.misma }] : []),
            { valor: POR_ASIGNAR, etiqueta: POR_ASIGNAR },
            ...principales.map(c => ({ valor: c.name, etiqueta: c.name })),
          ]}
        />
        {explicacion ? <Texto className="text-xs text-tinta-2">{explicacion}</Texto> : null}
      </View>

      {actual && subs.length > 0 ? (
        <View className="gap-1.5">
          <Texto className="text-xs text-tinta-2 font-medium">{PASE.subcategoria}</Texto>
          <Selector
            titulo={PASE.subcategoria}
            value={elegida?.subcategory ?? ''}
            onChange={v => onElegir({ modo: 'elegida', category: actual.name, subcategory: v || null })}
            opciones={[
              { valor: '', etiqueta: PASE.sinSubcategoria },
              ...subs.map(c => ({ valor: c.name, etiqueta: c.name })),
            ]}
          />
        </View>
      ) : null}
    </View>
  );
}
