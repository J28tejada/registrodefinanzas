/**
 * El lado MCP: JSON-RPC sobre Streamable HTTP, en modo sin sesión.
 *
 * A mano y no con el SDK oficial: el SDK espera un `req`/`res` de Node y un
 * transporte con estado, y una ruta de Next en Vercel es una función que
 * recibe un `Request` y devuelve un `Response`, sin memoria entre llamadas.
 * Lo que Claude usa del protocolo es poco —initialize, ping, tools/list y
 * tools/call— y entra en este archivo, sin una dependencia más.
 *
 * Cada POST trae un mensaje y se contesta con JSON (`application/json`), que
 * el transporte permite en lugar de un stream SSE. No hay GET: el servidor
 * nunca le manda nada a Claude por su cuenta.
 */
import { ErrorDeHerramienta, HERRAMIENTAS, ResultadoDeHerramienta } from './herramientas';

export const VERSIONES = ['2025-11-25', '2025-06-18', '2025-03-26'];

const INSTRUCCIONES = [
  'Jobidai Wallet es la app de finanzas personales del usuario. Los montos van en su moneda (ver listar_cuentas).',
  'Antes de anotar, mirá listar_cuentas y listar_categorias de esa cuenta: las categorías son por cuenta.',
  'anotar_movimiento frena si encuentra uno igual; no fuerces la anotación sin que el usuario lo confirme.',
  'Lo que no se sabe a qué va (ej. un retiro del cajero) se anota en "Por asignar".',
].join(' ');

type Id = string | number | null;
interface Pedido { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown }

export type Respuesta =
  | { tipo: 'json'; cuerpo: Record<string, unknown> }
  /** Una notificación o una respuesta del cliente: 202 sin cuerpo. */
  | { tipo: 'aceptado' };

const error = (id: Id, code: number, message: string): Respuesta =>
  ({ tipo: 'json', cuerpo: { jsonrpc: '2.0', id, error: { code, message } } });

const resultado = (id: Id, result: unknown): Respuesta =>
  ({ tipo: 'json', cuerpo: { jsonrpc: '2.0', id, result } });

export type Ejecutar = (nombre: string, args: Record<string, unknown>) => Promise<ResultadoDeHerramienta>;

/**
 * Atiende un mensaje. `ejecutar` es quien corre las herramientas, ya atado al
 * usuario del token: este archivo no sabe de quién son los datos.
 */
export async function atender(
  mensaje: unknown,
  ejecutar: Ejecutar,
  registrarFallo: (err: unknown) => string = () => '',
): Promise<Respuesta> {
  // Desde 2025-06-18 el protocolo ya no manda lotes; se rechazan derecho.
  if (Array.isArray(mensaje)) return error(null, -32600, 'Los lotes de JSON-RPC no se aceptan.');
  if (!mensaje || typeof mensaje !== 'object') return error(null, -32700, 'El cuerpo no es JSON-RPC.');

  const p = mensaje as Pedido;
  const id = typeof p.id === 'string' || typeof p.id === 'number' ? p.id : null;
  const esNotificacion = p.id === undefined;

  if (p.jsonrpc !== '2.0') return error(id, -32600, 'Falta jsonrpc: "2.0".');

  // Respuestas del cliente (no le pedimos nada) y notificaciones: se aceptan sin contestar.
  if (typeof p.method !== 'string') {
    return esNotificacion || 'result' in p || 'error' in p ? { tipo: 'aceptado' } : error(id, -32600, 'Falta method.');
  }
  if (esNotificacion) return { tipo: 'aceptado' };

  const params = (p.params && typeof p.params === 'object' ? p.params : {}) as Record<string, unknown>;

  switch (p.method) {
    case 'initialize': {
      const pedida = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return resultado(id, {
        protocolVersion: VERSIONES.includes(pedida) ? pedida : VERSIONES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'jobidai-wallet', title: 'Jobidai Wallet', version: '1.0.0' },
        instructions: INSTRUCCIONES,
      });
    }

    case 'ping':
      return resultado(id, {});

    case 'tools/list':
      return resultado(id, { tools: HERRAMIENTAS });

    case 'tools/call': {
      const nombre = typeof params.name === 'string' ? params.name : '';
      if (!HERRAMIENTAS.some(h => h.name === nombre)) return error(id, -32602, `No hay una herramienta "${nombre}".`);
      const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments as Record<string, unknown>
        : {};
      try {
        const r = await ejecutar(nombre, args);
        return resultado(id, { content: [{ type: 'text', text: r.texto }], structuredContent: r.datos, isError: false });
      } catch (err) {
        // Un pedido mal armado se le explica al modelo para que lo corrija; un
        // fallo de la app se registra y se le da solo la referencia.
        const texto = err instanceof ErrorDeHerramienta
          ? err.message
          : `No se pudo completar la operación (ref ${registrarFallo(err)}).`;
        return resultado(id, { content: [{ type: 'text', text: texto }], isError: true });
      }
    }

    default:
      return error(id, -32601, `Método no soportado: ${p.method}`);
  }
}
