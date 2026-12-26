/**
 * El servidor de autorización del conector: lo justo para que Claude se
 * conecte con OAuth 2.1 a nombre del dueño de la app, y nadie más.
 *
 * Por qué uno propio y no el de Supabase: el login ya es de Supabase (Google o
 * correo), y eso no cambia. Lo que hace falta encima es lo que Claude pide a un
 * conector —registro dinámico de clientes (RFC 7591), PKCE con S256 y
 * renovación de tokens— y una regla que Supabase no tiene: solo los correos de
 * `MCP_OWNER_EMAILS` pueden darle acceso. Son cuatro rutas y este archivo.
 *
 * Qué vive dónde:
 *   - El `client_id` y el token de acceso son firmas (ver `firmas.ts`): no se
 *     guardan, se verifican. Duran poco o no dan nada por sí solos.
 *   - El código de autorización y el token de renovación son al azar y se
 *     guardan hasheados en `mcp_grants` (0028): así se usan una sola vez, y si
 *     alguien reusa uno viejo se corta toda esa conexión.
 *
 * Todo cerrado por defecto: sin `MCP_SECRET` (32+ caracteres) o sin correos
 * autorizados el conector responde que no está configurado.
 */
import { alAzar, firmar, sha256, verificar } from './firmas';

export const ALCANCE = 'wallet';

const DURACION_ACCESO = 60 * 60;              // 1 hora
const DURACION_RENOVACION = 30 * 24 * 60 * 60; // 30 días
const DURACION_CODIGO = 5 * 60;                // 5 minutos
const DURACION_PERMISO = 10 * 60;              // la pantalla de consentimiento

// ─── Configuración ────────────────────────────────────────────────────────────

export interface ConfigOAuth {
  /** https://registrodefinanzas.vercel.app, sin barra final. */
  origen: string;
  secreto: string;
  /** Correos que pueden autorizar a Claude, en minúscula. */
  duenos: string[];
}

/**
 * Lee la configuración del entorno. `origenDePeticion` se usa solo si no está
 * `NEXT_PUBLIC_APP_URL`: detrás de Vercel el origin puede ser una URL interna,
 * y el `resource` tiene que ser EXACTAMENTE la dirección que se pegó en Claude.
 */
export function leerConfig(
  env: Record<string, string | undefined>,
  origenDePeticion: string,
): { ok: true; config: ConfigOAuth } | { ok: false; error: string } {
  const secreto = env.MCP_SECRET ?? '';
  if (secreto.length < 32) {
    return { ok: false, error: 'El conector no está configurado: falta MCP_SECRET (32 caracteres o más).' };
  }
  const duenos = (env.MCP_OWNER_EMAILS ?? '')
    .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  if (duenos.length === 0) {
    return { ok: false, error: 'El conector no está configurado: falta MCP_OWNER_EMAILS.' };
  }
  const origen = (env.NEXT_PUBLIC_APP_URL || origenDePeticion).replace(/\/+$/, '');
  return { ok: true, config: { origen, secreto, duenos } };
}

export function esDueno(config: ConfigOAuth, email: string | null | undefined): boolean {
  return Boolean(email) && config.duenos.includes(email!.trim().toLowerCase());
}

/** La dirección del servidor MCP: la que se pega en Claude. */
export function recurso(config: ConfigOAuth): string {
  return `${config.origen}/api/mcp`;
}

/** Dónde Claude encuentra cómo autorizarse (RFC 9728). */
export function direccionDeMetadatos(config: ConfigOAuth): string {
  return `${config.origen}/.well-known/oauth-protected-resource/api/mcp`;
}

export function metadatosDelRecurso(config: ConfigOAuth) {
  return {
    resource: recurso(config),
    authorization_servers: [config.origen],
    scopes_supported: [ALCANCE],
    bearer_methods_supported: ['header'],
    resource_name: 'Jobidai Wallet',
  };
}

export function metadatosDelServidor(config: ConfigOAuth) {
  return {
    issuer: config.origen,
    authorization_endpoint: `${config.origen}/oauth/authorize`,
    token_endpoint: `${config.origen}/api/oauth/token`,
    registration_endpoint: `${config.origen}/api/oauth/register`,
    scopes_supported: [ALCANCE],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    // Claude se registra como cliente público: no hay secreto que guardar.
    token_endpoint_auth_methods_supported: ['none'],
  };
}

// ─── A dónde puede volver el código ───────────────────────────────────────────

/**
 * Las únicas vueltas aceptadas: la de Claude en la web, el escritorio y el
 * teléfono, y la de Claude Code en la propia compu (RFC 8252, puerto libre).
 *
 * Es la defensa principal contra el phishing: aunque alguien arme un enlace de
 * autorización y el dueño lo apruebe, el código solo puede viajar a Claude.
 */
const VUELTAS_FIJAS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

export function vueltaPermitida(uri: string): boolean {
  if (VUELTAS_FIJAS.includes(uri)) return true;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  return url.protocol === 'http:'
    && (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
    && url.pathname === '/callback'
    && !url.username && !url.password && !url.search && !url.hash;
}

/** ¿Esta vuelta es una de las registradas? En las locales el puerto no cuenta. */
function coincideVuelta(pedida: string, registradas: string[]): boolean {
  if (registradas.includes(pedida)) return true;
  if (!vueltaPermitida(pedida)) return false;
  const p = new URL(pedida);
  if (p.protocol !== 'http:') return false;
  return registradas.some(r => {
    try {
      const u = new URL(r);
      return u.protocol === 'http:' && u.hostname === p.hostname && u.pathname === p.pathname;
    } catch {
      return false;
    }
  });
}

// ─── Registro de clientes (RFC 7591) ──────────────────────────────────────────

interface DatosDeCliente { r: string[]; n: string; iat: number }

export type ErrorOAuth = { error: string; error_description: string };

/**
 * Registra a Claude como cliente. No escribe nada: el `client_id` ES la
 * lista de vueltas firmada. Claude registra un cliente nuevo cada vez que se
 * conecta, y guardarlos llenaría una tabla de filas que nadie mira.
 */
export async function registrarCliente(
  config: ConfigOAuth,
  pedido: unknown,
): Promise<{ ok: true; cliente: Record<string, unknown> } | { ok: false; error: ErrorOAuth }> {
  const p = (pedido && typeof pedido === 'object' ? pedido : {}) as Record<string, unknown>;
  const vueltas = Array.isArray(p.redirect_uris) ? p.redirect_uris : [];
  if (vueltas.length === 0 || vueltas.length > 5 || !vueltas.every(v => typeof v === 'string')) {
    return { ok: false, error: { error: 'invalid_redirect_uri', error_description: 'Faltan las redirect_uris.' } };
  }
  const malas = (vueltas as string[]).filter(v => !vueltaPermitida(v));
  if (malas.length > 0) {
    return {
      ok: false,
      error: { error: 'invalid_redirect_uri', error_description: 'Este conector solo acepta las vueltas de Claude.' },
    };
  }
  const metodo = p.token_endpoint_auth_method;
  if (metodo !== undefined && metodo !== 'none') {
    return {
      ok: false,
      error: { error: 'invalid_client_metadata', error_description: 'Solo se aceptan clientes públicos (none).' },
    };
  }
  const nombre = typeof p.client_name === 'string' ? p.client_name.slice(0, 80) : 'Claude';
  const iat = Math.floor(Date.now() / 1000);
  const clientId = await firmar(config.secreto, 'cliente', { r: vueltas, n: nombre, iat } satisfies DatosDeCliente);

  return {
    ok: true,
    cliente: {
      client_id: clientId,
      client_id_issued_at: iat,
      client_name: nombre,
      redirect_uris: vueltas,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
  };
}

async function leerCliente(config: ConfigOAuth, clientId: string): Promise<DatosDeCliente | null> {
  if (!clientId || clientId.length > 4000) return null;
  const datos = await verificar<DatosDeCliente>(config.secreto, 'cliente', clientId);
  return datos && Array.isArray(datos.r) ? datos : null;
}

// ─── El pedido de autorización ────────────────────────────────────────────────

export interface PedidoDeAutorizacion {
  clientId: string;
  nombreDelCliente: string;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
  scope: string;
}

/**
 * Valida lo que llega a /oauth/authorize.
 *
 * Si el cliente o la vuelta no sirven NO se redirige: mandar el error a una
 * dirección sin validar es exactamente lo que un atacante quiere. Esos casos
 * se muestran en pantalla (`mostrar`). El resto vuelve a Claude con el error,
 * como pide el estándar (`redirigir`).
 */
export async function validarAutorizacion(
  config: ConfigOAuth,
  q: URLSearchParams,
): Promise<
  | { ok: true; pedido: PedidoDeAutorizacion }
  | { ok: false; mostrar: string }
  | { ok: false; redirigir: string }
> {
  const clientId = q.get('client_id') ?? '';
  const redirectUri = q.get('redirect_uri') ?? '';
  const cliente = await leerCliente(config, clientId);
  if (!cliente) return { ok: false, mostrar: 'Este pedido no viene de un cliente registrado. Volvé a conectar desde Claude.' };
  if (!redirectUri || !coincideVuelta(redirectUri, cliente.r)) {
    return { ok: false, mostrar: 'La dirección de vuelta no es la de Claude.' };
  }

  const state = q.get('state');
  const volverCon = (error: string, descripcion: string) => {
    const url = new URL(redirectUri);
    url.searchParams.set('error', error);
    url.searchParams.set('error_description', descripcion);
    if (state) url.searchParams.set('state', state);
    url.searchParams.set('iss', config.origen);
    return { ok: false as const, redirigir: url.toString() };
  };

  if (q.get('response_type') !== 'code') return volverCon('unsupported_response_type', 'Solo response_type=code.');
  const codeChallenge = q.get('code_challenge') ?? '';
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
    return volverCon('invalid_request', 'Hace falta PKCE con S256.');
  }
  const resource = q.get('resource');
  if (resource && resource.replace(/\/+$/, '') !== recurso(config)) {
    return volverCon('invalid_target', 'Ese recurso no es este servidor.');
  }
  // Un solo alcance: el que se pida (o ninguno) se resuelve en ese.
  const pedidos = (q.get('scope') ?? '').split(' ').filter(Boolean);
  const desconocidos = pedidos.filter(s => s !== ALCANCE && s !== 'offline_access');
  if (desconocidos.length > 0) return volverCon('invalid_scope', `Alcance desconocido: ${desconocidos.join(' ')}.`);

  return {
    ok: true,
    pedido: { clientId, nombreDelCliente: cliente.n, redirectUri, codeChallenge, state, scope: ALCANCE },
  };
}

// ─── La pantalla de consentimiento ────────────────────────────────────────────

interface Permiso { sub: string; cid: string; ru: string; cc: string; st: string | null; exp: number }

/**
 * El permiso que viaja en el formulario de "Permitir".
 *
 * Ata el pedido a la persona que lo vio: el POST lo verifica contra la sesión
 * de ese momento, así que no sirve de nada copiarlo a otro navegador ni
 * cambiarle la vuelta o el desafío en el camino.
 */
export async function permisoDeConsentimiento(config: ConfigOAuth, userId: string, p: PedidoDeAutorizacion): Promise<string> {
  const permiso: Permiso = {
    sub: userId, cid: p.clientId, ru: p.redirectUri, cc: p.codeChallenge, st: p.state,
    exp: Math.floor(Date.now() / 1000) + DURACION_PERMISO,
  };
  return firmar(config.secreto, 'consentimiento', permiso);
}

export async function leerPermiso(config: ConfigOAuth, token: string, userId: string): Promise<Permiso | null> {
  const p = await verificar<Permiso>(config.secreto, 'consentimiento', token);
  if (!p || p.sub !== userId || p.exp < Math.floor(Date.now() / 1000)) return null;
  return p;
}

// ─── Lo que se guarda: códigos y renovaciones ─────────────────────────────────

export type TipoDeConcesion = 'code' | 'refresh';

export interface Concesion {
  kind: TipoDeConcesion;
  token_hash: string;
  family: string;
  user_id: string;
  email: string;
  client_id: string;
  redirect_uri: string | null;
  code_challenge: string | null;
  scope: string;
  expires_at: string;
}

/**
 * Dónde viven. En producción es `mcp_grants` con la service role; en las
 * pruebas, un arreglo. `consumir` tiene que ser atómico: marca como usada la
 * fila solo si nadie la usó antes, en la misma operación.
 */
export interface AlmacenDeConcesiones {
  guardar(c: Concesion): Promise<void>;
  /** 'ok' con la fila si estaba libre; 'usada' si ya se había usado; 'nada' si no existe o venció. */
  consumir(kind: TipoDeConcesion, hash: string): Promise<{ estado: 'ok'; fila: Concesion } | { estado: 'usada'; family: string } | { estado: 'nada' }>;
  revocarFamilia(family: string): Promise<void>;
}

function enSegundos(desdeAhora: number): string {
  return new Date(Date.now() + desdeAhora * 1000).toISOString();
}

/** Emite el código de una sola vez que vuelve a Claude después de "Permitir". */
export async function emitirCodigo(
  config: ConfigOAuth,
  almacen: AlmacenDeConcesiones,
  permiso: Permiso,
  email: string,
): Promise<string> {
  const codigo = alAzar('wc_');
  await almacen.guardar({
    kind: 'code',
    token_hash: await sha256(codigo),
    family: crypto.randomUUID(),
    user_id: permiso.sub,
    email: email.toLowerCase(),
    client_id: permiso.cid,
    redirect_uri: permiso.ru,
    code_challenge: permiso.cc,
    scope: ALCANCE,
    expires_at: enSegundos(DURACION_CODIGO),
  });
  return codigo;
}

/** La dirección de Claude con el código, para el redirect final. */
export function vueltaConCodigo(config: ConfigOAuth, permiso: Permiso, codigo: string): string {
  const url = new URL(permiso.ru);
  url.searchParams.set('code', codigo);
  if (permiso.st) url.searchParams.set('state', permiso.st);
  url.searchParams.set('iss', config.origen);
  return url.toString();
}

// ─── El endpoint de tokens ────────────────────────────────────────────────────

interface Acceso { sub: string; em: string; cid: string; aud: string; exp: number }

export type RespuestaDeToken =
  | { ok: true; cuerpo: Record<string, unknown> }
  | { ok: false; status: number; cuerpo: ErrorOAuth };

const malo = (error: string, descripcion: string, status = 400): RespuestaDeToken =>
  ({ ok: false, status, cuerpo: { error, error_description: descripcion } });

async function verificarPkce(verificador: string, desafio: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verificador)) return false;
  return (await sha256(verificador)) === desafio;
}

async function emitirTokens(
  config: ConfigOAuth, almacen: AlmacenDeConcesiones,
  base: Pick<Concesion, 'user_id' | 'email' | 'client_id' | 'family'>,
): Promise<RespuestaDeToken> {
  const ahora = Math.floor(Date.now() / 1000);
  const acceso: Acceso = { sub: base.user_id, em: base.email, cid: base.client_id, aud: recurso(config), exp: ahora + DURACION_ACCESO };
  const renovacion = alAzar('wr_');
  await almacen.guardar({
    kind: 'refresh',
    token_hash: await sha256(renovacion),
    family: base.family,
    user_id: base.user_id,
    email: base.email,
    client_id: base.client_id,
    redirect_uri: null,
    code_challenge: null,
    scope: ALCANCE,
    expires_at: enSegundos(DURACION_RENOVACION),
  });
  return {
    ok: true,
    cuerpo: {
      access_token: `wa_${await firmar(config.secreto, 'acceso', acceso)}`,
      token_type: 'Bearer',
      expires_in: DURACION_ACCESO,
      refresh_token: renovacion,
      scope: ALCANCE,
    },
  };
}

/**
 * Canjea un código o renueva. Las dos reglas que importan:
 *
 *   - Un código o una renovación se usan UNA vez. Si llega uno ya usado, es que
 *     se filtró (lo usó otro, o lo usamos y alguien lo copió): se revoca toda
 *     esa conexión y Claude tendrá que volver a pedir permiso.
 *   - El correo se vuelve a mirar contra `MCP_OWNER_EMAILS` en cada canje: si
 *     el dueño lo saca de la lista, las conexiones dejan de renovarse.
 */
export async function canjear(
  config: ConfigOAuth,
  almacen: AlmacenDeConcesiones,
  form: URLSearchParams,
): Promise<RespuestaDeToken> {
  const grant = form.get('grant_type');
  const clientId = form.get('client_id') ?? '';
  if (!(await leerCliente(config, clientId))) return malo('invalid_client', 'Cliente desconocido.', 401);

  if (grant === 'authorization_code') {
    const codigo = form.get('code') ?? '';
    const r = await almacen.consumir('code', await sha256(codigo));
    if (r.estado === 'usada') {
      await almacen.revocarFamilia(r.family);
      return malo('invalid_grant', 'Ese código ya se usó.');
    }
    if (r.estado === 'nada') return malo('invalid_grant', 'El código no existe o venció.');
    const c = r.fila;
    if (c.client_id !== clientId) return malo('invalid_grant', 'El código es de otro cliente.');
    if (c.redirect_uri !== (form.get('redirect_uri') ?? '')) return malo('invalid_grant', 'La redirect_uri no coincide.');
    if (!c.code_challenge || !(await verificarPkce(form.get('code_verifier') ?? '', c.code_challenge))) {
      return malo('invalid_grant', 'El code_verifier no coincide.');
    }
    if (!esDueno(config, c.email)) return malo('invalid_grant', 'Esta cuenta ya no está autorizada.');
    return emitirTokens(config, almacen, c);
  }

  if (grant === 'refresh_token') {
    const r = await almacen.consumir('refresh', await sha256(form.get('refresh_token') ?? ''));
    if (r.estado === 'usada') {
      await almacen.revocarFamilia(r.family);
      return malo('invalid_grant', 'Esa renovación ya se usó; por seguridad se cerró la conexión.');
    }
    if (r.estado === 'nada') return malo('invalid_grant', 'La renovación no existe o venció.');
    const c = r.fila;
    if (c.client_id !== clientId) return malo('invalid_grant', 'La renovación es de otro cliente.');
    if (!esDueno(config, c.email)) {
      await almacen.revocarFamilia(c.family);
      return malo('invalid_grant', 'Esta cuenta ya no está autorizada.');
    }
    return emitirTokens(config, almacen, c);
  }

  return malo('unsupported_grant_type', 'Solo authorization_code y refresh_token.');
}

/**
 * Valida el `Authorization: Bearer` de una llamada al MCP. Devuelve el
 * usuario, o null si el token no sirve (mal firmado, vencido, para otro
 * recurso, o de un correo que ya no está en la lista).
 */
export async function usuarioDelToken(
  config: ConfigOAuth,
  cabecera: string | null,
): Promise<{ userId: string; email: string } | null> {
  const [esquema, token] = (cabecera ?? '').split(' ');
  if (esquema?.toLowerCase() !== 'bearer' || !token?.startsWith('wa_')) return null;
  const a = await verificar<Acceso>(config.secreto, 'acceso', token.slice(3));
  if (!a || a.aud !== recurso(config) || a.exp < Math.floor(Date.now() / 1000)) return null;
  if (!esDueno(config, a.em)) return null;
  return { userId: a.sub, email: a.em };
}
