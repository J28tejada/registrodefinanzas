/**
 * Revisar el correo de una persona: bajar los avisos nuevos, leerlos, anotar
 * solos los claros y dejar el resto por confirmar. SOLO SERVIDOR: usa la clave
 * de Google y la de la IA.
 *
 * La corren la pantalla del correo (con la sesión de la persona) y la revisión
 * de cada pocas horas (con la service role, una persona a la vez). Las dos
 * pasan por acá, así que dicen y guardan exactamente lo mismo.
 *
 * Los logs dicen cuántos, nunca qué: un aviso tiene montos y comercios.
 */
import { GoogleGenerativeAI } from '@google/generative-ai';
import type { Db } from '../db';
import {
  correosYaVistos, getEmailConnection, guardarCorreosLeidos, marcarEscaneoDelCorreo, updateEmailTokens,
} from '../db';
import { buscarAvisos, PermisoVencido, type CorreoDeGmail } from '../gmail';
import { claveDeComercio, enmascarar, limpiarComercio } from '../extractos/sanear';
import {
  aplanar, bancoDe, esPublicidad, horaDelCorreo, leerCorreo, leerMonto, MAX_DESCRIPCION, type MovimientoDeCorreo,
} from './leer';
import { anotarSolos } from './anotar';
import type { AvisoNuevoDelCorreo } from '../notificaciones';

export interface ResultadoDeRevision {
  /** Correos nuevos que se miraron. */
  revisados: number;
  /** Avisos que quedaron por confirmar. */
  nuevos: number;
  /** Avisos que se anotaron solos, sin esperar a nadie. */
  anotados: number;
  /** Avisos de un banco que no se pudieron leer, ni con la IA. */
  sinEntender: number;
  /**
   * Lo que entró en esta revisión, para el aviso push de después. Solo lo
   * mira el servidor: la pantalla lee la lista de la base.
   */
  avisos: AvisoNuevoDelCorreo[];
  reconectar?: true;
}

/** La primera revisión mira un mes; las siguientes, desde la anterior con un día de margen. */
function diasARevisar(ultimo: string | null): number {
  if (!ultimo) return 30;
  const dias = Math.ceil((Date.now() - new Date(ultimo).getTime()) / 86_400_000) + 1;
  return Math.min(30, Math.max(2, dias));
}

/** Cuántos avisos raros se le pasan a la IA por revisión: es la parte que cuesta y que sale afuera. */
const MAX_IA = 8;

export async function revisarCorreo(db: Db): Promise<ResultadoDeRevision> {
  const conexion = await getEmailConnection(db);
  if (!conexion) return { revisados: 0, nuevos: 0, anotados: 0, sinEntender: 0, avisos: [] };
  const ultimo = await ultimoEscaneo(db);

  let correos: CorreoDeGmail[];
  try {
    correos = await buscarAvisos(
      conexion, diasARevisar(ultimo), ids => correosYaVistos(db, ids),
      (token, vence) => updateEmailTokens(db, conexion.id, token, vence),
    );
  } catch (err) {
    if (err instanceof PermisoVencido) {
      await marcarEscaneoDelCorreo(db, { necesita_reconectar: true });
      return { revisados: 0, nuevos: 0, anotados: 0, sinEntender: 0, avisos: [], reconectar: true };
    }
    throw err;
  }

  const leidos: Parameters<typeof guardarCorreosLeidos>[1] = [];
  let sinEntender = 0;
  let conIa = 0;
  for (const c of correos) {
    const r = leerCorreo({ de: c.de, asunto: c.asunto, texto: c.texto, recibido: c.recibido });
    if (r.ok) {
      leidos.push({ gmail_id: c.id, recibido: c.recibido, leido_por: 'regla', movimiento: r.movimiento });
      continue;
    }
    // Lo que se sabe que no es un movimiento no se le pregunta a nadie.
    if (r.motivo === 'publicidad' || r.motivo === 'no-aprobada') continue;
    if (esPublicidad(c.de, c.asunto) || conIa >= MAX_IA) { sinEntender++; continue; }
    conIa++;
    const m = await leerConIa(c);
    if (m) leidos.push({ gmail_id: c.id, recibido: c.recibido, leido_por: 'ia', movimiento: m });
    else sinEntender++;
  }

  const guardados = await guardarCorreosLeidos(db, leidos);
  // Si anotar falla entero (la base no responde), los avisos ya quedaron
  // guardados y esperan en la pantalla: la revisión no se pierde por eso.
  const hechos = await anotarSolos(db, guardados).catch(() => new Set<string>());
  const anotados = hechos.size;
  const nuevos = guardados.length - anotados;
  const avisos = guardados.map(g => ({
    tipo: g.tipo, centavos: g.centavos, moneda: g.moneda, comercio: g.comercio, anotado: hechos.has(g.id),
  }));
  await marcarEscaneoDelCorreo(db, { ultimo_escaneo: new Date().toISOString(), necesita_reconectar: false });
  console.log(`[correo] revisados ${correos.length}, anotados solos ${anotados}, por confirmar ${nuevos}, con IA ${conIa}, sin entender ${sinEntender}`);
  return { revisados: correos.length, nuevos, anotados, sinEntender, avisos };
}

async function ultimoEscaneo(db: Db): Promise<string | null> {
  const { data } = await db.supabase
    .from('email_connections').select('ultimo_escaneo').eq('user_id', db.userId).maybeSingle();
  return ((data as { ultimo_escaneo?: string } | null)?.ultimo_escaneo) ?? null;
}

/**
 * La IA de respaldo, para el aviso que ninguna regla entendió (un banco nuevo,
 * un molde que cambió). Se le manda solo lo necesario del correo, y lo que
 * contesta se vuelve a controlar: un monto con otra forma, una fecha que no
 * existe o lejos de cuando llegó el correo, y no se guarda nada.
 */
async function leerConIa(c: CorreoDeGmail): Promise<MovimientoDeCorreo | null> {
  const clave = process.env.GOOGLE_AI_API_KEY;
  if (!clave) return null;
  const texto = aplanar(c.texto).slice(0, 2000);
  const prompt = `Este es un correo de un banco dominicano. Si avisa de UN movimiento de dinero ya hecho en la cuenta o tarjeta de quien lo recibe, extraelo. Si es publicidad, un estado de cuenta, un código o cualquier otra cosa, no lo es.

Asunto: ${c.asunto}
Texto: ${texto}

Respondé SOLO con JSON, sin markdown:
{"esMovimiento": true|false, "tipo": "consumo"|"retiro"|"deposito"|"transferencia_enviada"|"transferencia_recibida", "monto": "1234.56", "moneda": "DOP"|"USD", "fecha": "AAAA-MM-DD", "comercio": "nombre corto del comercio o de la otra persona, o vacío", "ultimos4": "4 dígitos de la tarjeta o cuenta propia, o vacío"}`;

  try {
    const genAI = new GoogleGenerativeAI(clave);
    const modelo = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL ?? 'gemini-3.1-flash-lite' });
    const respuesta = (await modelo.generateContent(prompt)).response.text().trim()
      .replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const j = JSON.parse(respuesta) as Record<string, unknown>;
    if (j.esMovimiento !== true) return null;

    const tipos = ['consumo', 'retiro', 'deposito', 'transferencia_enviada', 'transferencia_recibida'] as const;
    const tipo = tipos.find(t => t === j.tipo);
    const monto = leerMonto(`${j.moneda === 'USD' ? 'US$' : 'RD$'}${String(j.monto ?? '')}`);
    const fecha = typeof j.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.fecha) ? j.fecha : null;
    if (!tipo || !monto || !fecha) return null;
    const dias = (new Date(c.recibido).getTime() - new Date(fecha).getTime()) / 86_400_000;
    if (!(dias >= -1 && dias <= 40)) return null;

    const crudo = typeof j.comercio === 'string' ? j.comercio : '';
    const comercio = limpiarComercio(crudo);
    const ultimos4 = typeof j.ultimos4 === 'string' && /^\d{4}$/.test(j.ultimos4) ? j.ultimos4 : null;
    return {
      banco: bancoDe(c.de) ?? 'otro',
      // A la IA no se le pide la hora: con la del correo alcanza, y es una cosa
      // menos que puede inventar.
      tipo, ...monto, fecha, hora: horaDelCorreo(c.recibido, fecha), comercio,
      descripcion: enmascarar(comercio || c.asunto).slice(0, MAX_DESCRIPCION),
      matchKey: claveDeComercio(crudo), ultimos4, propia: false, cargos: null,
    };
  } catch {
    return null;
  }
}
