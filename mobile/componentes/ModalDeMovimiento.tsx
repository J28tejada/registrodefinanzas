import { useEffect, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View,
} from 'react-native';
import { AlertCircle, ChevronDown, Plus, X } from 'lucide-react-native';
import Texto from './Texto';
import Selector from './Selector';
import CampoDeFecha from './CampoDeFecha';
import CampoDeHora from './CampoDeHora';
import IconoDeCategoria from './IconoDeCategoria';
import { useCuenta } from './ContextoDeCuenta';
import { useSesion } from './ContextoDeSesion';
import { useCategorias, useCategoriasDe } from './ContextoDeCategorias';
import { useFormatters } from './ContextoDeAjustes';
import { db } from '../lib/datos';
import { anotarTraspaso, createCategory, createTransaction, getCards, updateTransaction } from '@compartido/db';
import {
  BorradorDeMovimiento, Card, CARD_GROUPS, CARD_KIND_LABEL, LEDGER_COLOR_MAP, TipoDelFormulario, Transaction,
  TransactionType, Traspaso,
} from '@compartido/types';
import { avisoAlCambiarDeCuenta } from '@compartido/pasar-de-cuenta';
import { DIBUJO_POR_ASIGNAR, POR_ASIGNAR, esPorAsignar } from '@compartido/por-asignar';
import { cuentasDeTraspaso, pideCuenta } from '@compartido/cuadre';
import { leerTraspaso } from '@compartido/cuadre-campos';
import { MEDIO, TRASPASO, avisoSinCuenta } from '@compartido/cuadre-textos';
import { useColores } from '../lib/colores';
import Vidrio from './Vidrio';
import BarraDelTeclado, { TECLADO_CON_LISTO } from './BarraDelTeclado';

interface Borrador {
  ledger_id: string;
  type: TipoDelFormulario;
  amount: string;
  category: string;
  /** Vacío = sin subcategoría. Elegirla es siempre opcional. */
  subcategory: string;
  description: string;
  date: string;
  /** Vacío = sin especificar. No es obligatorio: muchos gastos no lo tienen. */
  card_id: string;
  /** 'HH:MM' o vacío. Importa el día en que se mira el saldo del banco. */
  hora: string;
  /** Las dos puntas de un traspaso. */
  from_card_id: string;
  to_card_id: string;
}

/** Los medios de la Billetera con sus grupos, como el CardSelect de la web. */
const opcionesDe = (cards: Card[], vacio: string) => [
  { valor: '', etiqueta: vacio },
  ...CARD_GROUPS.flatMap(({ titulo, kinds }) =>
    cards.filter(c => kinds.includes(c.kind)).map(c => ({
      valor: c.id, etiqueta: `${c.name}${c.last4 ? ` ···· ${c.last4}` : ''}`, grupo: titulo,
    }))),
];

/**
 * El gemelo de components/AddTransactionModal.tsx.
 *
 * Lo que NO se pudo portar: la entrada por voz. La web usa la API de
 * reconocimiento del navegador, que en React Native no existe — haría falta
 * grabar con el micrófono y mandar el audio a transcribir, que es otra pieza y
 * otra decisión. Por ahora el bloque no aparece, en lugar de aparecer roto.
 */
export default function ModalDeMovimiento({
  visible, onClose, onGuardado, editando, traspasoEnEdicion = null, tipoInicial = 'expense', borradorInicial = null,
}: {
  visible: boolean;
  onClose: () => void;
  /**
   * Con el movimiento creado, si era uno nuevo. `traspaso`: lo que se guardó no
   * es un gasto ni un ingreso, y no está en la lista de movimientos.
   */
  onGuardado: (tx?: Transaction, traspaso?: boolean) => void;
  editando?: Transaction | null;
  /** El traspaso que se corrige. */
  traspasoEnEdicion?: Traspaso | null;
  /** Con qué tipo arranca uno nuevo. El widget abre "Ingreso" ya en ingreso. */
  tipoInicial?: TipoDelFormulario;
  /** Lo que el nuevo trae ya puesto: un aviso del correo que se confirma. */
  borradorInicial?: BorradorDeMovimiento | null;
}) {
  const paleta = useColores();
  const { currentLedger, ledgers, setSelectorOpen } = useCuenta();
  const { session } = useSesion();
  const fmt = useFormatters();
  const usuario = session?.user?.id;

  const cuentaPorDefecto = currentLedger?.id ?? ledgers[0]?.id ?? '';
  const vacio: Borrador = {
    ledger_id: cuentaPorDefecto, type: tipoInicial, amount: '', category: '',
    subcategory: '', description: '',
    // "Hoy" en la zona del usuario, no en la del teléfono.
    date: fmt.today(), card_id: '', hora: '', from_card_id: '', to_card_id: '',
  };

  const [form, setForm] = useState<Borrador>(vacio);
  // Las de la cuenta elegida en el formulario, no las de la activa.
  const {
    categorias: todas, para, subDe, refrescar: refrescarCategorias, cargando: cargandoCats, error: errorCats,
  } = useCategoriasDe(form.ledger_id);
  const { dibujoDe } = useCategorias();
  const [cards, setCards] = useState<Card[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [categoriasAbiertas, setCategoriasAbiertas] = useState(false);
  const [creandoCategoria, setCreandoCategoria] = useState(false);

  useEffect(() => {
    if (!visible) return;
    if (editando) {
      setForm({
        ledger_id: editando.ledger_id ?? cuentaPorDefecto,
        type: editando.type,
        amount: String(editando.amount),
        category: editando.category,
        subcategory: editando.subcategory ?? '',
        description: editando.description,
        date: editando.date,
        card_id: editando.card_id ?? '',
        hora: editando.hora ?? '',
        from_card_id: '', to_card_id: '',
      });
    } else if (traspasoEnEdicion) {
      const t = traspasoEnEdicion;
      setForm({
        ...vacio, type: 'traspaso', amount: String(t.amount), description: t.notes, date: t.date, hora: t.hora ?? '',
        from_card_id: t.from_card_id ?? '', to_card_id: t.to_card_id,
      });
    } else {
      const b = borradorInicial ?? {};
      setForm({
        ...vacio, date: b.date ?? fmt.today(), ledger_id: cuentaPorDefecto,
        amount: b.amount ?? '', description: b.description ?? '', category: b.category ?? '',
        subcategory: b.subcategory ?? '', card_id: b.card_id ?? '', hora: b.hora ?? '',
        from_card_id: b.from_card_id ?? '', to_card_id: b.to_card_id ?? '',
      });
    }
    setError('');
    setCategoriasAbiertas(false);
    setCreandoCategoria(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editando, traspasoEnEdicion, visible, cuentaPorDefecto, tipoInicial, borradorInicial]);

  useEffect(() => {
    if (!visible || !usuario) return;
    getCards(db(usuario)).then(setCards).catch(() => setCards([]));
  }, [visible, usuario]);

  const esTraspaso = form.type === 'traspaso';
  // Lo que es cuando no es un traspaso: las categorías son de gasto o de ingreso.
  const tipo: TransactionType = form.type === 'income' ? 'income' : 'expense';
  // Las de la cuenta elegida: cada cuenta tiene su propia lista.
  const categorias = para(tipo);
  const elegida = categorias.find(c => c.name === form.category) ?? null;
  const subcategorias = elegida ? subDe(elegida.id) : [];
  const porAsignar = esPorAsignar(form.category);
  const cuentaElegida = ledgers.find(l => l.id === form.ledger_id);
  // Editando, cambiar la cuenta alcanza para pasarlo: conserva su categoría, y
  // la que allá no existe se crea al guardar. Se avisa antes, no después.
  const cambiaDeCuenta = !!editando && form.ledger_id !== (editando.ledger_id ?? '');
  const avisoDeCategoria = cambiaDeCuenta && form.category && !cargandoCats && !errorCats
    ? avisoAlCambiarDeCuenta({ ...form, type: tipo }, todas, cuentaElegida?.name ?? '') : '';

  /**
   * Cambia el tipo llevándose lo que sigue sirviendo: la cuenta de un gasto es
   * de donde sale el traspaso, y la de un ingreso es a donde entra.
   */
  const cambiarTipo = (nuevo: TipoDelFormulario) => setForm(p => {
    if (nuevo === p.type) return p;
    if (nuevo === 'traspaso') {
      return {
        ...p, type: nuevo,
        from_card_id: p.from_card_id || (p.type === 'expense' ? p.card_id : ''),
        to_card_id: p.to_card_id || (p.type === 'income' ? p.card_id : ''),
      };
    }
    // De gasto a ingreso se suelta: con qué se pagó no es a dónde entró.
    const card_id = p.type !== 'traspaso' ? '' : nuevo === 'expense' ? p.from_card_id : p.to_card_id;
    return { ...p, type: nuevo, category: '', subcategory: '', card_id };
  });

  const guardarTraspaso = async () => {
    if (!usuario) return;
    setGuardando(true);
    setError('');
    try {
      const leido = leerTraspaso({
        from_card_id: form.from_card_id, to_card_id: form.to_card_id, amount: parseFloat(form.amount),
        date: form.date, hora: form.hora || null, notes: form.description, source: borradorInicial?.source ?? 'manual',
        transaction_id: editando?.id, email_id: borradorInicial?.email_id,
        previo: traspasoEnEdicion ? { clase: traspasoEnEdicion.clase, id: traspasoEnEdicion.id } : undefined,
      });
      if (!leido.ok) { setError(leido.error); return; }
      const r = await anotarTraspaso(db(usuario), leido.pedido);
      if (!r.ok) { setError(r.error); return; }
      onGuardado(undefined, true);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setGuardando(false);
    }
  };

  const bloqueado = guardando || (ledgers.length === 0 && !esTraspaso)
    || (esTraspaso && (!form.from_card_id || !form.to_card_id));

  const guardar = async () => {
    if (!usuario) return;
    if (esTraspaso) { await guardarTraspaso(); return; }
    if (!form.amount || !form.category) { setError('Completa todos los campos requeridos'); return; }
    // Sin cuenta el movimiento queda huérfano: no aparece en ninguna vista de
    // cuenta ni suma a ningún saldo.
    if (!form.ledger_id) {
      setError(ledgers.length === 0
        ? 'Primero creá una cuenta para poder anotar movimientos.'
        : 'Elegí una cuenta');
      return;
    }

    setGuardando(true);
    setError('');
    try {
      const d = db(usuario);
      const cuenta = ledgers.find(l => l.id === form.ledger_id);
      const datos = {
        ledger_id: form.ledger_id,
        type: tipo,
        scope: (cuenta?.type ?? 'personal') as 'personal' | 'business',
        amount: parseFloat(form.amount),
        category: form.category,
        subcategory: form.subcategory || null,
        description: form.description,
        date: form.date,
        card_id: form.card_id || null,
        // El texto acompaña a la FK: si más adelante se borra la tarjeta, el
        // movimiento conserva con qué se pagó.
        payment_method: form.card_id ? (cards.find(c => c.id === form.card_id)?.name ?? null) : null,
        source: borradorInicial?.source ?? ('manual' as const),
        receipt_url: null,
        hora: form.hora || null,
      };
      if (editando) {
        const guardado = await updateTransaction(d, editando.id, datos);
        if (!guardado) throw new Error('No se guardó: ese movimiento ya no está o no tenés acceso a la cuenta.');
        // La que se acaba de crear tiene que estar la próxima vez que se abra.
        if (cambiaDeCuenta) refrescarCategorias();
        onGuardado();
      }
      else onGuardado(await createTransaction(d, datos));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {/* La hoja sube con el teclado: si no, el teclado tapaba el monto que se
          estaba escribiendo y el botón de guardar. */}
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 bg-black/40 justify-end"
      >
        <Vidrio className="border-t border-t-borde-luz border-linea rounded-t-2xl max-h-[92%]">
          {/* La cabecera se queda arriba mientras el formulario scrollea. */}
          <View className="border-b border-linea px-5 py-4 flex-row items-center justify-between rounded-t-2xl">
            <Texto className="font-semibold text-tinta">
              {traspasoEnEdicion ? TRASPASO.editar : editando ? 'Editar registro' : 'Nuevo registro'}
            </Texto>
            <Pressable onPress={onClose}><X size={20} color={paleta.tinta2} /></Pressable>
          </View>

          <ScrollView
            contentContainerClassName="p-4 pb-8 gap-4"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            {/* Cada usuario arranca con una cuenta personal, así que esto casi
                nunca aparece: queda por si la borró y se quedó sin ninguna. */}
            {ledgers.length === 0 ? (
              <View className="bg-aviso/10 border border-aviso/20 rounded-xl p-4 gap-3">
                <Texto className="text-sm text-aviso">
                  Te quedaste sin cuentas. Creá una para poder anotar movimientos.
                </Texto>
                <Pressable
                  onPress={() => { onClose(); setSelectorOpen(true); }}
                  className="w-full py-2.5 bg-primario active:bg-primario/85 rounded-lg items-center"
                >
                  <Texto className="text-sobre-primario text-sm font-medium">Crear mi primera cuenta</Texto>
                </Pressable>
              </View>
            ) : esTraspaso ? null : (
              // Un traspaso no es de ningún libro: mueve cuentas de la
              // Billetera, y el gasto sigue siendo cero en todos.
              <View className="gap-1.5">
                <Texto className="text-xs text-tinta-2 font-medium leading-6">Cuenta</Texto>
                <Selector
                  titulo="Cuenta"
                  value={form.ledger_id}
                  // Uno ya anotado se lleva su categoría a la otra cuenta. En uno
                  // nuevo se elige de la lista de la cuenta donde se anota.
                  onChange={v => setForm(p => ({
                    ...p, ledger_id: v, ...(editando ? {} : { category: '', subcategory: '' }),
                  }))}
                  opciones={ledgers.map(l => ({
                    valor: l.id, etiqueta: l.name, color: LEDGER_COLOR_MAP[l.color].main,
                  }))}
                />
              </View>
            )}

            {!traspasoEnEdicion ? (
              <View className="gap-1.5">
                <Texto className="text-xs text-tinta-2 font-medium leading-6">Tipo</Texto>
                <View className="flex-row gap-2">
                  {(['expense', 'income', 'traspaso'] as const).map(t => {
                    const activo = form.type === t;
                    const caja = !activo ? 'bg-hundido border-2 border-transparent'
                      : t === 'expense' ? 'bg-peligro/20 border-2 border-peligro'
                      : t === 'income' ? 'bg-acento/20 border-2 border-acento'
                      : 'bg-info/20 border-2 border-info';
                    const color = !activo ? 'text-tinta-2'
                      : t === 'expense' ? 'text-peligro' : t === 'income' ? 'text-acento' : 'text-info';
                    return (
                      <Pressable
                        key={t}
                        onPress={() => cambiarTipo(t)}
                        className={`flex-1 py-2.5 rounded-lg items-center ${caja}`}
                      >
                        <Texto className={`text-sm font-medium ${color}`}>
                          {t === 'expense' ? '− Gasto' : t === 'income' ? '+ Ingreso' : TRASPASO.boton}
                        </Texto>
                      </Pressable>
                    );
                  })}
                </View>
                {esTraspaso ? (
                  <Texto className="text-xs text-tinta-2 pt-1">
                    {editando ? TRASPASO.reemplaza : TRASPASO.explica}
                  </Texto>
                ) : null}
              </View>
            ) : null}

            {/* Las dos puntas */}
            {esTraspaso ? (
              <View className="gap-3">
                {([['from_card_id', TRASPASO.saleDe], ['to_card_id', TRASPASO.entraA]] as const).map(([campo, etiqueta]) => (
                  <View key={campo} className="gap-1.5">
                    <Texto className="text-xs text-tinta-2 font-medium leading-6">{etiqueta} *</Texto>
                    <Selector
                      titulo={etiqueta}
                      value={form[campo]}
                      onChange={v => setForm(p => ({ ...p, [campo]: v }))}
                      placeholder={TRASPASO.elegir}
                      opciones={opcionesDe(cuentasDeTraspaso(cards, form[campo]), TRASPASO.elegir)}
                    />
                  </View>
                ))}
              </View>
            ) : null}

            <View className="gap-1.5">
              <Texto className="text-xs text-tinta-2 font-medium leading-6">Monto *</Texto>
              <View className="relative">
                <View className="absolute left-3 top-1/2 -translate-y-1/2 z-10">
                  <Texto className="text-tinta-2 text-sm">$</Texto>
                </View>
                <TextInput
                  value={form.amount}
                  onChangeText={v => setForm(p => ({ ...p, amount: v }))}
                  keyboardType="decimal-pad"
                  inputAccessoryViewID={TECLADO_CON_LISTO}
                  placeholder="0.00"
                  className="w-full bg-hundido border border-linea-fuerte rounded-lg pl-7 pr-4 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:border-tinta-3"
                  style={{ fontFamily: 'Inter_400Regular' }}
                />
              </View>
            </View>

            {/* Categoría: cerrada por defecto. La grilla se lleva media pantalla
                y empuja fecha, descripción y medio de pago fuera de la vista. */}
            {!esTraspaso ? (
            <View className="gap-1.5">
              <Texto className="text-xs text-tinta-2 font-medium leading-6">Categoría *</Texto>
              <Pressable
                onPress={() => setCategoriasAbiertas(v => !v)}
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 flex-row items-center gap-2.5"
              >
                {elegida
                  ? <IconoDeCategoria icon={elegida.icon} color={elegida.color} type={elegida.type} size="sm" />
                  : porAsignar
                    ? <IconoDeCategoria {...DIBUJO_POR_ASIGNAR} type={tipo} size="sm" />
                    : form.category
                      ? <IconoDeCategoria {...dibujoDe(form.category, tipo)} type={tipo} size="sm" />
                      : <View className="w-8 h-8" />}
                <Texto className={`flex-1 text-sm ${form.category ? 'text-tinta' : 'text-tinta-2'}`} numberOfLines={1}>
                  {form.category || 'Seleccionar categoría'}
                </Texto>
                <ChevronDown size={16} color={paleta.tinta2} />
              </Pressable>

              {categoriasAbiertas ? (
                <ScrollView className="max-h-56" contentContainerClassName="pt-2 pr-1"
                  nestedScrollEnabled keyboardShouldPersistTaps="handled">
                  {/* Tres columnas, como en la web: con cuatro la celda queda en
                      58px y "Combustible" se parte al medio. */}
                  <View className="flex-row flex-wrap">
                    {/* Primera de la grilla: se elige justo cuando no se sabe
                        cuál otra elegir. */}
                    <Pressable
                      onPress={() => {
                        setForm(p => ({ ...p, category: POR_ASIGNAR, subcategory: '' }));
                        setCategoriasAbiertas(false);
                      }}
                      className={`w-1/3 items-center gap-1.5 rounded-lg py-1.5 mb-3 ${
                        porAsignar ? 'bg-hundido' : ''
                      }`}
                    >
                      <IconoDeCategoria {...DIBUJO_POR_ASIGNAR} type={tipo} size="sm" />
                      <Texto className={`text-2xs leading-tight text-center px-0.5 ${
                        porAsignar ? 'text-tinta font-medium' : 'text-tinta'
                      }`} numberOfLines={2}>
                        {POR_ASIGNAR}
                      </Texto>
                    </Pressable>

                    {categorias.map(cat => {
                      const esta = form.category === cat.name;
                      return (
                        <Pressable
                          key={cat.id}
                          onPress={() => {
                            // Cambiar de categoría borra la subcategoría: la de
                            // Alimentación no significa nada bajo Transporte.
                            setForm(p => ({ ...p, category: cat.name, subcategory: '' }));
                            setCategoriasAbiertas(false);
                          }}
                          className={`w-1/3 items-center gap-1.5 rounded-lg py-1.5 mb-3 ${
                            esta ? 'bg-hundido' : ''
                          }`}
                        >
                          <IconoDeCategoria icon={cat.icon} color={cat.color} type={cat.type} size="sm" />
                          <Texto className={`text-2xs leading-tight text-center px-0.5 ${
                            esta ? 'text-tinta font-medium' : 'text-tinta'
                          }`} numberOfLines={2}>
                            {cat.name}
                          </Texto>
                        </Pressable>
                      );
                    })}

                    {/* Crear una acá mismo. Antes había que salir a Configuración,
                        volver y empezar de nuevo el movimiento. */}
                    <Pressable
                      onPress={() => { setCreandoCategoria(true); setCategoriasAbiertas(false); }}
                      className="w-1/3 items-center gap-1.5 rounded-lg py-1.5 mb-3"
                    >
                      <View className="w-8 h-8 rounded-full border border-dashed border-linea-fuerte items-center justify-center">
                        <Plus size={16} color={paleta.tinta2} />
                      </View>
                      <Texto className="text-2xs leading-tight text-center text-tinta-2">Nueva</Texto>
                    </Pressable>
                  </View>
                </ScrollView>
              ) : null}

              {creandoCategoria ? (
                <NuevaCategoria
                  type={tipo}
                  ledgerId={form.ledger_id}
                  onCreada={async nombre => {
                    await refrescarCategorias();
                    setForm(p => ({ ...p, category: nombre, subcategory: '' }));
                    setCreandoCategoria(false);
                  }}
                  onCancelar={() => setCreandoCategoria(false)}
                />
              ) : null}

              {/* Qué pasa con lo que queda pendiente: sin esto, elegirla parece
                  lo mismo que dejar el formulario a medias. */}
              {porAsignar && !categoriasAbiertas ? (
                <Texto className="text-xs text-tinta-2 pt-1">
                  {tipo === 'expense' ? 'Se descuenta del saldo igual' : 'Se suma al saldo igual'}, y
                  queda en la lista de por asignar hasta que lo edites y le pongas la categoría.
                </Texto>
              ) : null}

              {avisoDeCategoria && !categoriasAbiertas ? (
                <Texto className="text-xs text-tinta-2 pt-1">{avisoDeCategoria}</Texto>
              ) : null}

              {/* El segundo nivel, solo si la categoría elegida tiene. */}
              {subcategorias.length > 0 ? (
                <View className="pt-1 gap-1.5">
                  <Texto className="text-2xs text-tinta-2">Detalle (opcional)</Texto>
                  <View className="flex-row flex-wrap gap-1.5">
                    {subcategorias.map(sub => {
                      const esta = form.subcategory === sub.name;
                      return (
                        <Pressable
                          key={sub.id}
                          // Volver a tocar la elegida la saca: es opcional, así
                          // que tiene que poder deshacerse.
                          onPress={() => setForm(p => ({ ...p, subcategory: esta ? '' : sub.name }))}
                          className={`px-2.5 py-1.5 rounded-lg border ${
                            esta ? 'bg-elevado border-tinta-3' : 'bg-hundido border-linea-fuerte'
                          }`}
                        >
                          <Texto className={`text-xs ${esta ? 'text-tinta font-medium' : 'text-tinta'}`}>
                            {sub.name}
                          </Texto>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {errorCats ? <Texto className="text-xs text-peligro mt-1">{errorCats}</Texto> : null}
              {!errorCats && !cargandoCats && categorias.length === 0 ? (
                <Texto className="text-xs text-aviso mt-1">
                  Esta cuenta no tiene categorías. Creá una en Configuración → Categorías.
                </Texto>
              ) : null}
            </View>
            ) : null}

            {/* Descripción: opcional. Muchos gastos no tienen nada que agregarle
                al nombre de la categoría. */}
            <View className="gap-1.5">
              <Texto className="text-xs text-tinta-2 font-medium leading-6">{esTraspaso ? TRASPASO.nota : 'Descripción'}</Texto>
              <TextInput
                value={form.description}
                onChangeText={v => setForm(p => ({ ...p, description: v }))}
                placeholder={form.category && !esTraspaso ? `Opcional — se anota como "${form.category}"` : 'Opcional'}
                className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm text-tinta placeholder:text-tinta-3 focus:border-tinta-3"
                style={{ fontFamily: 'Inter_400Regular' }}
              />
            </View>

            {/* La hora es opcional y casi nunca hace falta: sirve para el día en
                que se mira el saldo del banco, donde importa si el gasto fue
                antes o después. */}
            <View className="flex-row gap-3">
              <View className="flex-1 gap-1.5">
                <Texto className="text-xs text-tinta-2 font-medium leading-6">Fecha *</Texto>
                <CampoDeFecha
                  value={form.date}
                  // Si cambia el día, la hora que traía (la del aviso del banco, la
                  // de antes) ya no es la de este movimiento.
                  onChange={v => setForm(p => ({ ...p, date: v, hora: '' }))}
                  className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5"
                />
              </View>
              <View className="flex-1 gap-1.5">
                <Texto className="text-xs text-tinta-2 font-medium leading-6">{MEDIO.hora}</Texto>
                <CampoDeHora
                  value={form.hora}
                  onChange={v => setForm(p => ({ ...p, hora: v }))}
                  className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5"
                />
              </View>
            </View>

            {/* Con qué se pagó, o a dónde entró: es lo que mueve el saldo de cada
                cuenta. No es obligatorio, pero cuando ya se lleva el cuadre se
                avisa qué pasa si se deja vacío. */}
            {!esTraspaso && cards.length > 0 ? (
              <View className="gap-1.5">
                <Texto className="text-xs text-tinta-2 font-medium leading-6">
                  {tipo === 'expense' ? MEDIO.deGasto : MEDIO.deIngreso}
                </Texto>
                <Selector
                  titulo={tipo === 'expense' ? MEDIO.deGasto : MEDIO.deIngreso}
                  value={form.card_id}
                  onChange={v => setForm(p => ({ ...p, card_id: v }))}
                  placeholder={MEDIO.sinDecir}
                  opciones={opcionesDe(cards, MEDIO.sinDecir)}
                />
                {!form.card_id && pideCuenta(cards, form.date) ? (
                  <Texto className="text-xs text-aviso">{avisoSinCuenta(tipo)}</Texto>
                ) : null}
              </View>
            ) : null}

            {error ? (
              <View className="flex-row items-center gap-2 bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
                <AlertCircle size={16} color={paleta.peligro} />
                <Texto className="text-peligro text-sm flex-1">{error}</Texto>
              </View>
            ) : null}

            <View className="flex-row gap-3 pt-1">
              <Pressable onPress={onClose}
                className="flex-1 py-2.5 bg-hundido active:bg-presionado rounded-lg items-center">
                <Texto className="text-tinta text-sm">Cancelar</Texto>
              </Pressable>
              <Pressable
                onPress={guardar}
                disabled={bloqueado}
                style={bloqueado ? { opacity: 0.5 } : undefined}
                className="flex-1 py-2.5 bg-primario active:bg-primario/85 rounded-lg flex-row items-center justify-center gap-2"
              >
                {guardando ? <ActivityIndicator size="small" color={paleta.sobrePrimario} /> : null}
                <Texto className="text-sobre-primario text-sm font-medium">
                  {guardando ? 'Guardando...' : 'Guardar'}
                </Texto>
              </Pressable>
            </View>
          </ScrollView>
        </Vidrio>
      </KeyboardAvoidingView>
      {/* El Modal es otra ventana: la barra del teclado tiene que estar adentro. */}
      <BarraDelTeclado />
    </Modal>
  );
}

/**
 * Alta de una categoría sin salir del formulario.
 *
 * Solo nombre: el ícono lo adivina la API del nombre y el color queda en el del
 * tipo. Estás anotando un gasto, no configurando la app.
 */
function NuevaCategoria({ type, ledgerId, onCreada, onCancelar }: {
  type: TransactionType;
  ledgerId: string;
  onCreada: (nombre: string) => void | Promise<void>;
  onCancelar: () => void;
}) {
  const paleta = useColores();
  const { session } = useSesion();
  const [nombre, setNombre] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const crear = async () => {
    const name = nombre.trim();
    if (!name || !session?.user?.id) return;
    setGuardando(true);
    setError('');
    try {
      const res = await createCategory(db(session.user.id), { ledger_id: ledgerId, name, type });
      if ('error' in res) { setError(res.error); return; }
      await onCreada(name);
    } catch {
      setError('No se pudo crear');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <View className="border border-linea rounded-lg p-2.5 gap-2 bg-fondo">
      <View className="flex-row gap-2">
        <TextInput
          value={nombre}
          onChangeText={setNombre}
          onSubmitEditing={crear}
          placeholder="Nombre de la categoría"
          autoFocus
          maxLength={40}
          className="flex-1 bg-hundido border border-linea-fuerte rounded-lg px-3 py-2 text-sm text-tinta placeholder:text-tinta-3 focus:border-tinta-3"
          style={{ fontFamily: 'Inter_400Regular' }}
        />
        <Pressable onPress={crear} disabled={guardando || !nombre.trim()}
          style={guardando || !nombre.trim() ? { opacity: 0.5 } : undefined}
          className="px-3 py-2 bg-primario active:bg-primario/85 rounded-lg justify-center">
          {guardando ? <ActivityIndicator size="small" color={paleta.sobrePrimario} />
            : <Texto className="text-sobre-primario text-sm">Crear</Texto>}
        </Pressable>
        <Pressable onPress={onCancelar} className="px-2 py-2 justify-center">
          <X size={16} color={paleta.tinta2} />
        </Pressable>
      </View>
      {error ? <Texto className="text-xs text-peligro">{error}</Texto> : null}
    </View>
  );
}
