/**
 * El corazón determinista del flujo, igual para todos los canales.
 *
 * Nada de lo que hay acá pasa por el modelo: la respuesta del usuario se
 * clasifica en código y el payload guardado se aplica tal cual se propuso.
 */
import { anotarTraspaso, buscarCardPorTexto, createTransaction, getBudgetProgress } from '@/lib/db';
import { leerTraspaso } from '@/lib/cuadre-campos';
import { limitesDelMes } from '@/lib/format';
import { cerrarPendiente } from './db';
import { fechaCorta } from './config';
import { necesitaMedio, preguntarMedio } from './medios';
import {
  Contexto, MovimientoPropuesto, PendingAction, PendingPayload, TraspasoPropuesto, tipoToTransactionType,
} from './types';

// ─── Clasificación de respuestas ──────────────────────────────────────────────

const VS16 = '️'; // selector de variación que traen muchos emoji

const EMOJI_SI = new Set(['\u{1F44D}', '\u{1F44C}', '✅', '✔', '\u{1F64C}', '\u{1F4AF}', '☑', '\u{1F197}']);
const EMOJI_NO = new Set(['\u{1F44E}', '❌', '\u{1F6AB}', '✖', '\u{1F645}']);

/** minúsculas, sin acentos, sin signos, espacios colapsados. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function soloEmojisDe(texto: string, set: Set<string>): boolean {
  const utiles = [...texto.replace(/\s/g, '')].filter(c => c !== VS16);
  return utiles.length > 0 && utiles.every(c => set.has(c));
}

const FRASES_SI = new Set([
  'si', 'sisi', 'si si', 'sip', 'sii', 'siii', 'yes', 'yep', 'ya',
  'dale', 'dale si', 'si dale', 'ok dale', 'dale ok', 'dale pues',
  'ok', 'oka', 'okey', 'okay', 'okis', 'vale', 'va', 'va que va',
  'listo', 'listo si', 'correcto', 'correcto si', 'exacto', 'exactamente',
  'confirmo', 'confirmado', 'confirmar', 'perfecto', 'claro', 'claro que si',
  'si claro', 'si porfa', 'si por favor', 'porfa', 'asi es', 'esta bien',
  'ta bien', 'esta correcto', 'anotalo', 'anota', 'anotala', 'si anotalo',
  'guardalo', 'guarda', 'si guardalo', 'hazlo', 'hacelo', 'adelante',
  'de una', 'obvio', 'aja', 'sale', 'simon', 'por supuesto', 'afirmativo',
  'si senor', 'todo bien', 'asi mismo', 'tal cual',
]);

const FRASES_NO = new Set([
  'no', 'no no', 'nop', 'nope', 'nel', 'negativo', 'nunca',
  'cancela', 'cancelar', 'cancelalo', 'cancelado', 'cancelalo porfa',
  'no cancela', 'no cancelalo', 'no borralo', 'no olvidalo', 'ya no',
  'mejor no', 'no gracias', 'no porfa', 'no por favor',
  'olvidalo', 'olvida', 'olvidalo porfa', 'borralo', 'borra', 'borralo porfa',
  'no anotes', 'no lo anotes', 'no anotar', 'ni modo', 'para', 'parale',
  'detente', 'nada', 'asi no', 'esta mal', 'mal', 'incorrecto', 'error',
  'no es', 'no era', 'nada que ver', 'dejalo', 'dejalo asi',
]);

/**
 * 'si' | 'no' | null. Solo mensajes de hasta 3 palabras y por frase completa:
 * "sí pero eran 300" es una corrección, no una confirmación, y "no eran 300"
 * tampoco es un rechazo. Ante la duda devuelve null y decide el modelo.
 */
export function claseRespuesta(body: string): 'si' | 'no' | null {
  const bruto = body.trim();
  if (soloEmojisDe(bruto, EMOJI_SI)) return 'si';
  if (soloEmojisDe(bruto, EMOJI_NO)) return 'no';

  const texto = normalizar(bruto);
  if (!texto) return null;
  if (texto.split(' ').length > 3) return null;
  if (FRASES_SI.has(texto)) return 'si';
  if (FRASES_NO.has(texto)) return 'no';
  return null;
}

const TOKENS_JUNTOS = ['juntos', 'junto', 'juntas', 'junta', 'juntalos', 'juntalas', 'sumalo', 'sumalos', 'sumado', 'suma', 'uno', 'total', 'entero', 'unico'];
const TOKENS_SEPARADOS = ['separados', 'separado', 'separadas', 'separada', 'separalos', 'separalas', 'separa', 'aparte', 'individual', 'individuales', 'divididos', 'dividido', 'divide', 'dividelos', 'independientes'];

/**
 * 'juntos' | 'separados' | null para la pregunta de agrupación.
 * Acá sí alcanza con buscar la palabra clave: el universo de respuestas es
 * chico y los dos conjuntos no se pisan.
 */
export function claseAgrupacion(body: string): 'juntos' | 'separados' | null {
  const texto = normalizar(body);
  if (!texto) return null;
  const palabras = texto.split(' ');
  if (palabras.length > 3) return null;

  // "cada uno" trae 'uno', que suena a juntos pero significa lo contrario.
  if (texto.includes('cada uno') || texto.includes('uno por uno')) return 'separados';

  const juntos = palabras.some(p => TOKENS_JUNTOS.includes(p));
  const separados = palabras.some(p => TOKENS_SEPARADOS.includes(p));
  if (juntos && !separados) return 'juntos';
  if (separados && !juntos) return 'separados';
  return null;
}

// ─── Nombre preferido ─────────────────────────────────────────────────────────

/** "me llamo Josue", "decime Josue", "soy Josue" → "Josue". */
const PREFIJOS_NOMBRE = [
  'me llamo', 'llamame', 'llámame', 'decime', 'dime', 'decíme',
  'mi nombre es', 'soy', 'puedes llamarme', 'podes llamarme', 'podés llamarme',
];

/**
 * Extrae el nombre de la respuesta, o null si el mensaje no parece un nombre.
 *
 * Es deliberadamente estricto: si acá se cuela un "gasté 800 en el súper", esa
 * frase queda guardada como el nombre de la persona. Ante la duda no se toma, y
 * el mensaje sigue su camino normal hacia el agente.
 */
export function extraerNombre(body: string): string | null {
  let texto = body.trim().replace(/[.!¡?¿]+$/g, '').trim();
  if (!texto) return null;

  const sinAcentos = normalizar(texto);
  for (const p of PREFIJOS_NOMBRE) {
    if (sinAcentos.startsWith(`${p} `)) {
      texto = texto.slice(p.length).trim();
      break;
    }
  }

  if (texto.length < 2 || texto.length > 40) return null;
  // Un número casi siempre significa que es un movimiento, no un nombre.
  if (/\d/.test(texto)) return null;
  // Un "sí" suelto contesta otra cosa, no dice cómo se llama.
  if (claseRespuesta(texto) !== null) return null;

  const palabras = texto.split(/\s+/);
  if (palabras.length > 3) return null;
  if (!/^[\p{L}\s'’-]+$/u.test(texto)) return null;

  return texto;
}

// ─── Elección de cuenta ───────────────────────────────────────────────────────

/** Lo mínimo que hace falta para preguntar y resolver: id y nombre. */
export interface OpcionCuenta {
  id: string;
  name: string;
}

/**
 * Resuelve la respuesta a "¿en qué cuenta lo anoto?": por número de la lista o
 * por nombre. Devuelve null si no se entiende o si el nombre es ambiguo, para
 * repreguntar en vez de anotar en la cuenta equivocada.
 *
 * `parcial: false` exige el número o el nombre exacto. Hace falta cuando el
 * texto puede no ser una respuesta a esa pregunta sino un movimiento: "gasté
 * 300 en uber" contiene el nombre de la cuenta Uber, y por coincidencia parcial
 * se tomaría como elección y el gasto se perdería.
 */
export function elegirCuenta(
  body: string,
  cuentas: OpcionCuenta[],
  { parcial = true }: { parcial?: boolean } = {},
): string | null {
  const texto = normalizar(body);
  if (!texto || cuentas.length === 0) return null;

  // Un "sí" o un "no" no eligen nada, y por parecido podrían pegarle a una
  // cuenta ("si" está dentro de "Simón"). Mejor repreguntar.
  if (claseRespuesta(body) !== null) return null;

  const porNumero = texto.match(/^(\d{1,2})$/);
  if (porNumero) return cuentas[Number(porNumero[1]) - 1]?.id ?? null;

  const exacta = cuentas.filter(c => normalizar(c.name) === texto);
  if (exacta.length === 1) return exacta[0].id;
  if (!parcial) return null;

  // "hogar" tiene que encontrar "Gastos del hogar", pero si el texto encaja con
  // dos cuentas no se adivina.
  const parciales = cuentas.filter(c => {
    const nombre = normalizar(c.name);
    return nombre.includes(texto) || texto.includes(nombre);
  });
  return parciales.length === 1 ? parciales[0].id : null;
}

export function preguntarCuenta(cuentas: OpcionCuenta[], resumen: string): string {
  const lista = cuentas.map((c, i) => `${i + 1}. ${c.name}`).join('\n');
  return `${resumen}\n\n¿En qué cuenta lo anoto?\n${lista}\n\nRespondeme con el número o el nombre. Queda fija para las próximas.`;
}

// ─── Resúmenes ────────────────────────────────────────────────────────────────

export function necesitaAgrupacion(movs: MovimientoPropuesto[]): boolean {
  return movs.some(m => m.cantidad > 1 && m.agrupar === null);
}

function describirMovimiento(m: MovimientoPropuesto, ctx: Contexto): string {
  const clase = m.tipo === 'gasto' ? 'gasto' : 'ingreso';
  const money = ctx.fmt.money;
  let linea: string;

  if (m.cantidad > 1 && m.agrupar === null) {
    linea = `${m.cantidad} × ${m.descripcion} de ${money(m.monto)} c/u`;
  } else if (m.cantidad > 1 && m.agrupar) {
    linea = `${clase} de ${money(m.monto * m.cantidad)} en ${m.descripcion} (${m.cantidad} unidades)`;
  } else if (m.cantidad > 1) {
    linea = `${m.cantidad} ${clase}s de ${money(m.monto)} en ${m.descripcion}`;
  } else {
    linea = `${clase} de ${money(m.monto)} en ${m.descripcion}`;
  }

  const meta = [m.categoria, fechaCorta(m.fecha), m.medio?.nombre ?? m.metodo_pago].filter(Boolean).join(', ');
  return `${linea} (${meta})`;
}

function describirTraspaso(t: TraspasoPropuesto, ctx: Contexto): string {
  const nota = t.nota ? `, ${t.nota}` : '';
  return `traspaso de ${ctx.fmt.money(t.monto)} de ${t.de.nombre} a ${t.a.nombre} (${fechaCorta(t.fecha)}${nota})`;
}

/** ¿El resumen termina en una pregunta que no se contesta con un "sí"? */
export function faltaPreguntar(payload: PendingPayload): boolean {
  return necesitaAgrupacion(payload.movimientos) || necesitaMedio(payload.movimientos);
}

/**
 * El texto que ve el modelo y que se le transmite al usuario. Con una pregunta
 * por vez: primero si van juntos o separados, después de qué cuenta.
 */
export function resumirPendiente(payload: PendingPayload, ctx: Contexto): string {
  const movs = payload.movimientos;
  const lineas = [
    ...movs.map(m => describirMovimiento(m, ctx)),
    ...(payload.traspasos ?? []).map(t => describirTraspaso(t, ctx)),
  ];
  const base = lineas.length === 1 ? lineas[0] : lineas.map(l => `• ${l}`).join('\n');

  const pendienteAgrupar = movs.find(m => m.cantidad > 1 && m.agrupar === null);
  if (pendienteAgrupar) {
    const { cantidad, monto } = pendienteAgrupar;
    return `${base}\n¿Lo anoto como ${cantidad} registros de ${ctx.fmt.money(monto)} o uno solo de ${ctx.fmt.money(monto * cantidad)}? (separados / juntos)`;
  }
  if (necesitaMedio(movs)) return `${base}\n${preguntarMedio(movs, ctx.cards)}`;
  return base;
}

// ─── Aplicar y cancelar ───────────────────────────────────────────────────────

/**
 * Escribe la pendiente exactamente como fue propuesta y devuelve un mensaje que
 * dice qué quedó guardado, dónde, y si algún presupuesto se pasó.
 */
export async function aplicar(pendiente: PendingAction, ctx: Contexto): Promise<string> {
  const movs = pendiente.payload.movimientos;
  const lineas: string[] = [];
  const categoriasTocadas = new Set<string>();

  for (const m of movs) {
    // Si quedó sin decidir, el default es agrupar: el monto total no cambia.
    const agrupar = m.cantidad > 1 ? m.agrupar !== false : true;
    const veces = agrupar ? 1 : m.cantidad;
    const monto = agrupar ? m.monto * m.cantidad : m.monto;
    const descripcion = agrupar && m.cantidad > 1 ? `${m.descripcion} (×${m.cantidad})` : m.descripcion;

    // La cuenta ya viene elegida si la dijo. Si no, queda el texto libre del
    // modelo: si coincide con algún medio cargado el movimiento queda enlazado.
    // Se resuelve una vez por movimiento, no por repetición.
    const tarjeta = m.medio ? null : await buscarCardPorTexto(ctx.db, m.metodo_pago);

    for (let i = 0; i < veces; i++) {
      await createTransaction(ctx.db, {
        ledger_id: ctx.link.ledger_id,
        type: tipoToTransactionType(m.tipo),
        scope: ctx.scope,
        amount: monto,
        category: m.categoria,
        description: descripcion,
        date: m.fecha,
        source: ctx.link.channel === 'telegram' ? 'telegram' : 'whatsapp',
        receipt_url: m.receipt_url ?? null,
        payment_method: m.medio?.nombre ?? m.metodo_pago ?? null,
        card_id: m.medio?.id ?? tarjeta?.id ?? null,
      });
    }

    if (m.tipo === 'gasto') categoriasTocadas.add(m.categoria);

    const signo = m.tipo === 'gasto' ? '−' : '+';
    const medio = m.medio ? ` · ${m.medio.nombre}` : '';
    const detalle = `${signo}${ctx.fmt.money(monto)} · ${descripcion} · ${m.categoria} · ${fechaCorta(m.fecha)}${medio}`;
    lineas.push(veces > 1 ? `${veces} × ${detalle}` : detalle);
  }

  const fallidos: string[] = [];
  for (const t of pendiente.payload.traspasos ?? []) {
    const leido = leerTraspaso({
      from_card_id: t.de.id, to_card_id: t.a.id, amount: t.monto, date: t.fecha, notes: t.nota, source: 'ai',
    });
    const r = leido.ok ? await anotarTraspaso(ctx.db, leido.pedido) : leido;
    if (r.ok) lineas.push(`⇄ ${ctx.fmt.money(t.monto)} · ${t.de.nombre} a ${t.a.nombre} · ${fechaCorta(t.fecha)}`);
    else fallidos.push(`No pude anotar el traspaso de ${ctx.fmt.money(t.monto)}: ${r.error}`);
  }

  await cerrarPendiente(ctx.db.supabase, pendiente.id, 'confirmed');
  if (lineas.length === 0) return fallidos.join('\n');

  // El handler no deja llegar acá sin cuenta: pregunta cuál antes de aplicar.
  const destino = ctx.ledger?.name ?? 'tu cuenta';
  const aviso = await avisoDePresupuesto(ctx, [...categoriasTocadas]);
  // Un traspaso no es de ningún libro: mueve cuentas de banco y no se guarda "en" ninguno.
  const donde = movs.length > 0 ? `\nGuardado en: ${destino}` : '';
  const problemas = fallidos.length > 0 ? `\n\n⚠️ ${fallidos.join('\n⚠️ ')}` : '';

  return `Listo ✅\n${lineas.map(l => `• ${l}`).join('\n')}${donde}${problemas}${aviso}`;
}

/**
 * El aviso de presupuesto va acá y no en el modelo: es una cuenta, no una
 * interpretación, y tiene que salir siempre que corresponda.
 */
async function avisoDePresupuesto(ctx: Contexto, categorias: string[]): Promise<string> {
  if (categorias.length === 0) return '';

  try {
    const { start, end } = limitesDelMes(ctx.fmt.today());
    const progreso = await getBudgetProgress(ctx.db, start, end);
    const avisos = progreso
      // El tope de otra cuenta no viene al caso: el gasto se anotó en esta.
      // Los globales (sin cuenta) sí, que miden todo lo que gasta la persona.
      .filter(b => b.ledger_id === null || b.ledger_id === ctx.ledger?.id)
      .filter(b => categorias.includes(b.category) && b.percent >= 80)
      .map(b =>
        b.percent >= 100
          ? `⚠️ ${b.category}: te pasaste del presupuesto por ${ctx.fmt.money(-b.remaining)} (${ctx.fmt.money(b.spent)} de ${ctx.fmt.money(b.amount)}).`
          : `🟡 ${b.category}: vas por ${ctx.fmt.money(b.spent)} de ${ctx.fmt.money(b.amount)} este mes, te quedan ${ctx.fmt.money(b.remaining)}.`,
      );
    return avisos.length > 0 ? `\n\n${avisos.join('\n')}` : '';
  } catch {
    // Un fallo mirando presupuestos no puede tapar que el gasto sí se guardó.
    return '';
  }
}

export async function cancelar(pendiente: PendingAction, ctx: Contexto): Promise<string> {
  await cerrarPendiente(ctx.db.supabase, pendiente.id, 'cancelled');
  return `Cancelado, no anoté nada ❌\n(era: ${pendiente.summary.split('\n')[0]})`;
}
