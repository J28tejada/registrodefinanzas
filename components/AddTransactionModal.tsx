'use client';

import { useState, useEffect } from 'react';
import { X, Loader2, CheckCircle2, AlertCircle, ChevronDown, Plus } from 'lucide-react';
import { BorradorDeMovimiento, Transaction, TransactionType, TransactionScope, AIInterpretation, LEDGER_COLOR_MAP, Card, CARD_GROUPS } from '@/lib/types';
import { useCategories, useCategoriesOf } from './CategoriesContext';
import CategoryIcon from './CategoryIcon';
import { useLedger } from './LedgerContext';
import { useFormatters } from './SettingsContext';
import VoiceInput from './VoiceInput';
import { avisoAlCambiarDeCuenta } from '@/lib/pasar-de-cuenta';
import { DIBUJO_POR_ASIGNAR, POR_ASIGNAR, esPorAsignar } from '@/lib/por-asignar';

interface AddTransactionModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Con el movimiento creado, si era uno nuevo. */
  onSave: (tx?: Transaction) => void;
  editingTransaction?: Transaction | null;
  /** Con qué tipo arranca uno nuevo. Los atajos de /nuevo lo abren ya en ingreso. */
  tipoInicial?: TransactionType;
  /** Lo que el nuevo trae ya puesto: un aviso del correo que se confirma. */
  borradorInicial?: BorradorDeMovimiento | null;
}

interface FormData {
  ledger_id: string;
  type: TransactionType;
  amount: string;
  category: string;
  /** Vacío = sin subcategoría. Elegirla es siempre opcional. */
  subcategory: string;
  description: string;
  date: string;
  /** Vacío = sin especificar. No es obligatorio: muchos gastos no lo tienen. */
  card_id: string;
}

export default function AddTransactionModal({
  isOpen, onClose, onSave, editingTransaction, tipoInicial = 'expense', borradorInicial = null,
}: AddTransactionModalProps) {
  const { currentLedger, ledgers, setSelectorOpen } = useLedger();
  const fmt = useFormatters();

  const defaultLedgerId = currentLedger?.id ?? (ledgers[0]?.id ?? '');

  const defaultForm: FormData = {
    ledger_id: defaultLedgerId,
    type: tipoInicial,
    amount: '',
    category: '',
    subcategory: '',
    description: '',
    // "Hoy" en la zona del usuario, no en la del navegador.
    date: fmt.today(),
    card_id: '',
  };

  const [form, setForm] = useState<FormData>(defaultForm);
  // Las de la cuenta elegida en el formulario, no las de la activa.
  const {
    categorias, para, subDe, refrescar: refrescarCategorias, cargando: cargandoCats, error: errorCats,
  } = useCategoriesOf(form.ledger_id);
  const { dibujoDe } = useCategories();
  const [saving, setSaving] = useState(false);
  const [interpreting, setInterpreting] = useState(false);
  const [interpretation, setInterpretation] = useState<AIInterpretation | null>(null);
  const [error, setError] = useState('');
  const [cards, setCards] = useState<Card[]>([]);

  // Se piden al abrir y no una sola vez: si acabás de crear una en
  // Configuración, tiene que estar en el desplegable sin recargar la página.
  useEffect(() => {
    if (!isOpen) return;
    fetch('/api/cards')
      .then(r => r.ok ? r.json() : { cards: [] })
      .then(d => setCards(d.cards ?? []))
      .catch(() => setCards([]));
  }, [isOpen]);

  // Derive scope from selected ledger
  const selectedLedger = ledgers.find(l => l.id === form.ledger_id) ?? currentLedger;
  const scope: TransactionScope = selectedLedger?.type ?? 'personal';
  // Las de la cuenta elegida: cada cuenta tiene su propia lista.
  const categories = para(form.type);
  const elegida = categories.find(c => c.name === form.category) ?? null;
  const subcategorias = elegida ? subDe(elegida.id) : [];
  const porAsignar = esPorAsignar(form.category);
  // Editando, cambiar la cuenta alcanza para pasarlo: conserva su categoría, y
  // la que allá no existe se crea al guardar. Se avisa antes, no después.
  const cambiaDeCuenta = !!editingTransaction && form.ledger_id !== (editingTransaction.ledger_id ?? '');
  const avisoDeCategoria = cambiaDeCuenta && form.category && !cargandoCats && !errorCats
    ? avisoAlCambiarDeCuenta(form, categorias, selectedLedger?.name ?? '') : '';
  const [categoriasAbiertas, setCategoriasAbiertas] = useState(false);
  const [creandoCategoria, setCreandoCategoria] = useState(false);

  useEffect(() => {
    if (editingTransaction) {
      setForm({
        ledger_id: editingTransaction.ledger_id ?? defaultLedgerId,
        type: editingTransaction.type,
        amount: String(editingTransaction.amount),
        category: editingTransaction.category,
        subcategory: editingTransaction.subcategory ?? '',
        description: editingTransaction.description,
        date: editingTransaction.date,
        card_id: editingTransaction.card_id ?? '',
      });
    } else {
      const b = borradorInicial ?? {};
      setForm({
        ...defaultForm, date: b.date ?? fmt.today(), ledger_id: currentLedger?.id ?? (ledgers[0]?.id ?? ''),
        amount: b.amount ?? '', description: b.description ?? '', category: b.category ?? '',
        subcategory: b.subcategory ?? '', card_id: b.card_id ?? '',
      });
    }
    setInterpretation(null);
    setError('');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingTransaction, isOpen, currentLedger, ledgers.length, tipoInicial, borradorInicial]);

  const handleVoiceTranscript = async (text: string) => {
    setInterpreting(true);
    setError('');
    setInterpretation(null);
    try {
      const res = await fetch('/api/ai/interpret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      const data: AIInterpretation = await res.json();
      if (!res.ok) throw new Error((data as { error?: string }).error ?? 'Error al interpretar');

      setInterpretation(data);
      setForm(prev => ({
        ...prev,
        type: data.type ?? prev.type,
        amount: data.amount != null ? String(data.amount) : prev.amount,
        category: data.category ?? prev.category,
        description: data.description ?? prev.description,
        date: data.date ?? prev.date,
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al interpretar');
    } finally {
      setInterpreting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.amount || !form.category) {
      setError('Completa todos los campos requeridos');
      return;
    }
    // Sin cuenta el movimiento queda huérfano: no aparece en ninguna vista de
    // cuenta ni suma a ningún saldo. Antes solo se validaba cuando ya existía
    // alguna cuenta, así que quien recién empezaba guardaba movimientos sueltos.
    if (!form.ledger_id) {
      setError(ledgers.length === 0
        ? 'Primero creá una cuenta para poder anotar movimientos.'
        : 'Elegí una cuenta');
      return;
    }
    setSaving(true);
    setError('');
    // La última palabra la tiene el tipo, no lo que quedó en el formulario: un
    // ingreso viaja sin tarjeta aunque se hubiera elegido una antes de cambiarlo.
    const cardId = form.type === 'expense' ? (form.card_id || null) : null;
    try {
      const url = editingTransaction
        ? `/api/transactions/${editingTransaction.id}`
        : '/api/transactions';
      const method = editingTransaction ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ledger_id: form.ledger_id,
          type: form.type,
          scope,
          amount: parseFloat(form.amount),
          category: form.category,
          subcategory: form.subcategory || null,
          description: form.description,
          date: form.date,
          card_id: cardId,
          // El texto acompaña a la FK: si más adelante se borra la tarjeta, el
          // movimiento conserva con qué se pagó.
          payment_method: cardId ? (cards.find(c => c.id === cardId)?.name ?? null) : null,
          source: borradorInicial?.source ?? (interpretation ? 'voice' : 'manual'),
          // La hora del aviso del banco, si vino de uno. Si se cambió el día, ya
          // no es la hora de este movimiento, y no se manda.
          hora: !editingTransaction && borradorInicial?.hora && form.date === borradorInicial.date
            ? borradorInicial.hora : undefined,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Error al guardar');
      // La que se acaba de crear tiene que estar la próxima vez que se abra.
      if (cambiaDeCuenta) refrescarCategorias();
      onSave(editingTransaction ? undefined : await res.json() as Transaction);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al guardar');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={onClose} />

      <div className="relative w-full md:max-w-lg vidrio border border-t-borde-luz border-linea md:rounded-2xl rounded-t-2xl shadow-2xl max-h-[95vh] overflow-y-auto">
        {/* z-10: sin él la cabecera queda en el fondo del apilado y cualquier
            elemento posicionado del formulario —el botón "Hablar", que es
            `relative`— se pinta ENCIMA del título al desplazar el modal. Estar
            pegada arriba no alcanza: hay que estar adelante también. */}
        <div className="sticky top-0 z-10 vidrio border-b border-linea px-5 py-4 flex items-center justify-between">
          <h2 className="font-semibold text-tinta">
            {editingTransaction ? 'Editar registro' : 'Nuevo registro'}
          </h2>
          <button onClick={onClose} className="text-tinta-2 hover:text-tinta transition-colors">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4 sm:space-y-5">
          {/* Voice input */}
          {!editingTransaction && (
            <div className="bg-hundido border border-linea-fuerte rounded-xl p-4 space-y-2">
              <p className="text-xs text-tinta-2 font-medium">Entrada de voz</p>
              <p className="text-xs text-tinta-2">
                Habla tu transacción y la IA rellenará el formulario automáticamente.
              </p>
              {interpreting ? (
                <div className="flex items-center gap-2 text-sm text-tinta-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Interpretando con IA...
                </div>
              ) : (
                <VoiceInput onTranscript={handleVoiceTranscript} />
              )}
              {interpretation && (
                <div className="flex items-center gap-2 text-xs text-acento mt-2">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  IA completó el formulario (confianza: {Math.round(interpretation.confidence * 100)}%)
                </div>
              )}
            </div>
          )}

          {/* Cada usuario arranca con una cuenta personal, así que esto casi
              nunca aparece: queda por si la borró y se quedó sin ninguna. */}
          {ledgers.length === 0 && (
            <div className="bg-aviso/10 border border-aviso/20 rounded-xl p-4 space-y-3">
              <p className="text-sm text-aviso">
                Te quedaste sin cuentas. Creá una para poder anotar movimientos.
              </p>
              <button
                type="button"
                onClick={() => { onClose(); setSelectorOpen(true); }}
                className="w-full py-2.5 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors"
              >
                Crear mi primera cuenta
              </button>
            </div>
          )}

          {/* Ledger picker */}
          {ledgers.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs text-tinta-2 font-medium">Cuenta</label>
              <div className="relative">
                <select
                  value={form.ledger_id}
                  // Uno ya anotado se lleva su categoría a la otra cuenta. En uno
                  // nuevo se elige de la lista de la cuenta donde se anota.
                  onChange={e => setForm(p => ({
                    ...p, ledger_id: e.target.value, ...(editingTransaction ? {} : { category: '', subcategory: '' }),
                  }))}
                  className="w-full bg-hundido border border-linea-fuerte rounded-lg pl-9 pr-8 py-2.5 text-tinta focus:outline-none focus:border-tinta-3 text-sm appearance-none"
                >
                  {ledgers.map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
                {/* Color dot */}
                {selectedLedger && (
                  <div
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 rounded-sm pointer-events-none"
                    style={{
                      background: `linear-gradient(to right, ${LEDGER_COLOR_MAP[selectedLedger.color].dark} 35%, ${LEDGER_COLOR_MAP[selectedLedger.color].main} 35%)`
                    }}
                  />
                )}
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
              </div>
            </div>
          )}

          {/* Type toggle */}
          <div className="space-y-1.5">
            <label className="text-xs text-tinta-2 font-medium">Tipo</label>
            <div className="grid grid-cols-2 gap-2">
              {(['expense', 'income'] as const).map(t => (
                <button
                  key={t}
                  type="button"
                  // Al pasar a ingreso se suelta la tarjeta: si no, la elegida
                  // como gasto se guardaría igual, con el campo ya oculto.
                  onClick={() => setForm(p => ({
                    ...p, type: t, category: '', subcategory: '', card_id: t === 'income' ? '' : p.card_id,
                  }))}
                  className={`py-2.5 rounded-lg text-sm font-medium transition-all ${
                    form.type === t
                      ? t === 'expense'
                        ? 'bg-peligro/20 border-2 border-peligro text-peligro'
                        : 'bg-acento/20 border-2 border-acento text-acento'
                      : 'bg-hundido border-2 border-transparent text-tinta-2 hover:border-linea-fuerte'
                  }`}
                >
                  {t === 'expense' ? '− Gasto' : '+ Ingreso'}
                </button>
              ))}
            </div>
          </div>

          {/* Amount */}
          <div className="space-y-1.5">
            <label className="text-xs text-tinta-2 font-medium">Monto *</label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tinta-2 text-sm">$</span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.amount}
                onChange={e => setForm(p => ({ ...p, amount: e.target.value }))}
                placeholder="0.00"
                className="w-full bg-hundido border border-linea-fuerte rounded-lg pl-7 pr-4 py-2.5 text-tinta placeholder-tinta-3 focus:outline-none focus:border-tinta-3 text-sm"
                required
              />
            </div>
          </div>

          {/* Category */}
          <div className="space-y-1.5">
            <label className="text-xs text-tinta-2 font-medium">Categoría *</label>

            {/* Cerrada por defecto: la grilla se lleva media pantalla y empuja
                fecha, descripción y medio de pago fuera de la vista. Se abre al
                tocarla, se elige, y se vuelve a cerrar sola. */}
            <button
              type="button"
              onClick={() => setCategoriasAbiertas(v => !v)}
              aria-expanded={categoriasAbiertas}
              className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-tinta-3 flex items-center gap-2.5 text-left"
            >
              {elegida
                ? <CategoryIcon icon={elegida.icon} color={elegida.color} type={elegida.type} size="sm" />
                : porAsignar
                  ? <CategoryIcon {...DIBUJO_POR_ASIGNAR} type={form.type} size="sm" />
                  : form.category
                    ? <CategoryIcon {...dibujoDe(form.category, form.type)} type={form.type} size="sm" />
                    : <span className="w-8 h-8 flex-shrink-0" />}
              <span className={`flex-1 min-w-0 truncate ${form.category ? 'text-tinta' : 'text-tinta-2'}`}>
                {form.category || 'Seleccionar categoría'}
              </span>
              <ChevronDown className={`w-4 h-4 text-tinta-2 flex-shrink-0 transition-transform ${categoriasAbiertas ? 'rotate-180' : ''}`} />
            </button>

            {categoriasAbiertas && (
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-x-2 gap-y-3 max-h-56 overflow-y-auto pt-2 pr-1">
                {/* Primera de la grilla: se elige justo cuando no se sabe cuál
                    otra elegir, y buscarla al final de la lista sería castigar
                    al que no sabe. */}
                <button
                  type="button"
                  onClick={() => {
                    setForm(p => ({ ...p, category: POR_ASIGNAR, subcategory: '' }));
                    setCategoriasAbiertas(false);
                  }}
                  aria-pressed={porAsignar}
                  className={`flex flex-col items-center gap-1.5 rounded-lg py-1.5 transition-colors ${
                    porAsignar ? 'bg-hundido ring-1 ring-linea-fuerte' : 'hover:bg-hundido'
                  }`}
                >
                  <CategoryIcon {...DIBUJO_POR_ASIGNAR} type={form.type} size="sm" />
                  <span className={`text-2xs leading-tight text-center line-clamp-2 w-full break-words hyphens-auto px-0.5 ${
                    porAsignar ? 'text-tinta font-medium' : 'text-tinta'
                  }`}>
                    {POR_ASIGNAR}
                  </span>
                </button>

                {categories.map(cat => {
                  const esta = form.category === cat.name;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        // Cambiar de categoría borra la subcategoría: la de
                        // Alimentación no significa nada bajo Transporte.
                        setForm(p => ({ ...p, category: cat.name, subcategory: '' }));
                        setCategoriasAbiertas(false);
                      }}
                      aria-pressed={esta}
                      className={`flex flex-col items-center gap-1.5 rounded-lg py-1.5 transition-colors ${
                        esta ? 'bg-hundido ring-1 ring-linea-fuerte' : 'hover:bg-hundido'
                      }`}
                    >
                      <CategoryIcon icon={cat.icon} color={cat.color} type={cat.type} size="sm" />
                      <span className={`text-2xs leading-tight text-center line-clamp-2 w-full break-words hyphens-auto px-0.5 ${
                        esta ? 'text-tinta font-medium' : 'text-tinta'
                      }`}>
                        {cat.name}
                      </span>
                    </button>
                  );
                })}

                {/* Crear una acá mismo. Antes había que salir a Configuración,
                    volver y empezar de nuevo el movimiento: nadie hace eso en
                    la caja del súper, se elige cualquier otra y queda mal. */}
                <button
                  type="button"
                  onClick={() => { setCreandoCategoria(true); setCategoriasAbiertas(false); }}
                  className="flex flex-col items-center gap-1.5 rounded-lg py-1.5 hover:bg-hundido transition-colors"
                >
                  <span className="w-8 h-8 rounded-full border border-dashed border-linea-fuerte flex items-center justify-center">
                    <Plus className="w-4 h-4 text-tinta-2" />
                  </span>
                  <span className="text-2xs leading-tight text-center text-tinta-2">Nueva</span>
                </button>
              </div>
            )}

            {creandoCategoria && (
              <NuevaCategoriaEnLinea
                type={form.type}
                ledgerId={form.ledger_id}
                onCreada={async nombre => {
                  await refrescarCategorias();
                  setForm(p => ({ ...p, category: nombre, subcategory: '' }));
                  setCreandoCategoria(false);
                }}
                onCancelar={() => setCreandoCategoria(false)}
              />
            )}

            {/* Qué pasa con lo que queda pendiente: sin esto, elegirla parece
                lo mismo que dejar el formulario a medias. */}
            {porAsignar && !categoriasAbiertas && (
              <p className="text-xs text-tinta-2 pt-1">
                {form.type === 'expense' ? 'Se descuenta del saldo igual' : 'Se suma al saldo igual'}, y
                queda en la lista de por asignar hasta que lo edites y le pongas la categoría.
              </p>
            )}

            {avisoDeCategoria && !categoriasAbiertas && (
              <p className="text-xs text-tinta-2 pt-1">{avisoDeCategoria}</p>
            )}

            {/* El segundo nivel, solo si la categoría elegida tiene. Chips y no
                otra grilla: son pocas y con el nombre alcanza —el ícono ya lo
                puso la categoría de arriba—. */}
            {subcategorias.length > 0 && (
              <div className="pt-1 space-y-1.5">
                <p className="text-2xs text-tinta-2">Detalle (opcional)</p>
                <div className="flex flex-wrap gap-1.5">
                  {subcategorias.map(sub => {
                    const esta = form.subcategory === sub.name;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        // Volver a tocar la elegida la saca: es opcional, así que
                        // tiene que poder deshacerse sin recargar el formulario.
                        onClick={() => setForm(p => ({
                          ...p, subcategory: esta ? '' : sub.name,
                        }))}
                        aria-pressed={esta}
                        className={`text-xs px-2.5 py-1.5 rounded-lg border transition-colors ${
                          esta
                            ? 'bg-elevado border-tinta-3 text-tinta font-medium'
                            : 'bg-hundido border-linea-fuerte text-tinta hover:border-linea-fuerte'
                        }`}
                      >
                        {sub.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {errorCats && <p className="text-xs text-peligro mt-1">{errorCats}</p>}
            {!errorCats && !cargandoCats && categories.length === 0 && (
              <p className="text-xs text-aviso mt-1">
                Esta cuenta no tiene categorías. Creá una en Configuración → Categorías.
              </p>
            )}

            {interpretation?.suggestions && interpretation.suggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-1">
                <span className="text-xs text-tinta-2">Sugerencias:</span>
                {interpretation.suggestions.map(s => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setForm(p => ({ ...p, category: s }))}
                    className="text-xs px-2 py-0.5 bg-presionado hover:bg-presionado text-tinta rounded-md transition-colors"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Descripción: opcional. Muchos gastos no tienen nada que agregarle
              al nombre de la categoría, y obligar a escribir algo termina en
              "Gasto" o "Varios", que no dicen más que la categoría sola. */}
          <div className="space-y-1.5">
            <label className="text-xs text-tinta-2 font-medium">Descripción</label>
            <input
              type="text"
              value={form.description}
              onChange={e => setForm(p => ({ ...p, description: e.target.value }))}
              placeholder={form.category ? `Opcional — se anota como "${form.category}"` : 'Opcional'}
              className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-tinta placeholder-tinta-3 focus:outline-none focus:border-tinta-3 text-sm"
            />
          </div>

          {/* Date */}
          <div className="space-y-1.5">
            <label className="text-xs text-tinta-2 font-medium">Fecha *</label>
            <input
              type="date"
              value={form.date}
              onChange={e => setForm(p => ({ ...p, date: e.target.value }))}
              className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 text-tinta focus:outline-none focus:border-tinta-3 text-sm"
              required
            />
          </div>

          {/* Con qué se pagó. Opcional: la mayoría de los gastos se anotan sin
              pensar en esto, y volverlo obligatorio agrega un paso a la acción
              más frecuente de la app. Solo aparece si hay tarjetas cargadas.

              Y solo en gastos: un ingreso no se paga con nada. Además el gasto
              por tarjeta sale de `spent_by_card`, que cuenta únicamente gastos,
              así que en un ingreso el dato no alimentaría ninguna vista. */}
          {form.type === 'expense' && cards.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-xs text-tinta-2 font-medium">Pagado con</label>
              <div className="relative">
                <select
                  value={form.card_id}
                  onChange={e => setForm(p => ({ ...p, card_id: e.target.value }))}
                  className="w-full bg-hundido border border-linea-fuerte rounded-lg px-3 py-2.5 pr-8 text-tinta focus:outline-none focus:border-tinta-3 text-sm appearance-none"
                >
                  <option value="">Sin especificar</option>
                  {CARD_GROUPS.map(({ titulo, kinds }) => {
                    const delGrupo = cards.filter(c => kinds.includes(c.kind));
                    if (delGrupo.length === 0) return null;
                    return (
                      <optgroup key={titulo} label={titulo}>
                        {delGrupo.map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name}{c.last4 ? ` ···· ${c.last4}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-tinta-2 pointer-events-none" />
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-lg px-3 py-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              {error}
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-hundido hover:bg-presionado text-tinta rounded-lg text-sm transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || ledgers.length === 0}
              className="flex-1 py-2.5 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm font-medium transition-colors flex items-center justify-center gap-2"
            >
              {saving ? <><Loader2 className="w-4 h-4 animate-spin" /> Guardando...</> : 'Guardar'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * Alta de una categoría sin salir del formulario.
 *
 * Solo nombre: el ícono lo adivina la API del nombre y el color queda en el del
 * tipo. Estás anotando un gasto, no configurando la app — si querés elegirle el
 * dibujo, eso está en Configuración → Categorías.
 */
function NuevaCategoriaEnLinea({
  type, ledgerId, onCreada, onCancelar,
}: {
  type: TransactionType;
  ledgerId: string;
  onCreada: (nombre: string) => void | Promise<void>;
  onCancelar: () => void;
}) {
  const [nombre, setNombre] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');

  const crear = async () => {
    const name = nombre.trim();
    if (!name) return;
    setGuardando(true);
    setError('');
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, type, ledger_id: ledgerId }),
      });
      const datos = await res.json();
      if (!res.ok) { setError(datos.error ?? 'No se pudo crear'); return; }
      await onCreada(name);
    } catch {
      setError('No se pudo crear');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="border border-linea rounded-lg p-2.5 space-y-2 bg-fondo">
      <div className="flex gap-2">
        <input
          type="text"
          value={nombre}
          onChange={e => setNombre(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); crear(); } }}
          placeholder="Nombre de la categoría"
          autoFocus
          maxLength={40}
          className="flex-1 min-w-0 bg-hundido border border-linea-fuerte rounded-lg px-3 py-2 text-sm text-tinta placeholder:text-tinta-3 focus:outline-none focus:border-tinta-3"
        />
        <button
          type="button"
          onClick={crear}
          disabled={guardando || !nombre.trim()}
          className="px-3 py-2 bg-primario hover:bg-primario/85 disabled:opacity-50 text-sobre-primario rounded-lg text-sm transition-colors flex-shrink-0"
        >
          {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Crear'}
        </button>
        <button
          type="button"
          onClick={onCancelar}
          className="px-2 py-2 text-tinta-2 hover:text-tinta transition-colors flex-shrink-0"
          aria-label="Cancelar"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {error && <p className="text-xs text-peligro">{error}</p>}
    </div>
  );
}
