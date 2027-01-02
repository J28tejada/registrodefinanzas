/**
 * El conector MCP: el login de OAuth de punta a punta, las herramientas contra
 * datos en memoria y el JSON-RPC. Todo inventado: el repo es público.
 */
import { crear } from './aserciones';
import { firmar, sha256, verificar } from '@/lib/mcp/firmas';
import {
  AlmacenDeConcesiones, Concesion, ConfigOAuth, canjear, emitirCodigo, leerConfig, leerPermiso,
  metadatosDelRecurso, metadatosDelServidor, permisoDeConsentimiento, registrarCliente, usuarioDelToken,
  validarAutorizacion, vueltaPermitida,
} from '@/lib/mcp/oauth';
import { ejecutar, ErrorDeHerramienta, Operaciones } from '@/lib/mcp/herramientas';
import { atender } from '@/lib/mcp/protocolo';
import type { Card, Category, LedgerWithStats, Transaction, TransactionFilters } from '@/lib/types';

const t = crear('mcp');

const SECRETO = 'un-secreto-de-prueba-con-mas-de-32-caracteres';
const config: ConfigOAuth = { origen: 'https://wallet.prueba.invalid', secreto: SECRETO, duenos: ['duena@prueba.invalid'] };
const VUELTA = 'https://claude.ai/api/mcp/auth_callback';

/** El almacén en memoria, con la misma regla que el de Supabase: se usa una vez. */
function almacenEnMemoria(): AlmacenDeConcesiones & { filas: (Concesion & { used_at: string | null })[] } {
  const filas: (Concesion & { used_at: string | null })[] = [];
  return {
    filas,
    async guardar(c) { filas.push({ ...c, used_at: null }); },
    async consumir(kind, hash) {
      const f = filas.find(x => x.kind === kind && x.token_hash === hash);
      if (!f) return { estado: 'nada' };
      if (f.used_at) return { estado: 'usada', family: f.family };
      if (f.expires_at <= new Date().toISOString()) return { estado: 'nada' };
      f.used_at = new Date().toISOString();
      return { estado: 'ok', fila: f };
    },
    async revocarFamilia(family) {
      for (let i = filas.length - 1; i >= 0; i--) if (filas[i].family === family) filas.splice(i, 1);
    },
  };
}

async function pkce(): Promise<{ verificador: string; desafio: string }> {
  const verificador = 'v'.repeat(20) + Math.random().toString(36).slice(2).padEnd(30, 'x');
  return { verificador, desafio: await sha256(verificador) };
}

const form = (o: Record<string, string>) => new URLSearchParams(o);

async function probarFirmas() {
  const token = await firmar(SECRETO, 'uso-a', { x: 1 });
  t.igual('firma y verifica', await verificar(SECRETO, 'uso-a', token), { x: 1 });
  t.igual('la firma de un uso no vale para otro', await verificar(SECRETO, 'uso-b', token), null);
  t.igual('con otro secreto no vale', await verificar(SECRETO + 'x', 'uso-a', token), null);
  const [cuerpo, firma] = token.split('.');
  const otro = Buffer.from(JSON.stringify({ x: 2 })).toString('base64url');
  t.igual('cambiar el cuerpo la rompe', await verificar(SECRETO, 'uso-a', `${otro}.${firma}`), null);
  t.igual('basura no explota', await verificar(SECRETO, 'uso-a', `${cuerpo}`), null);
}

async function probarConfig() {
  t.cierto('sin secreto queda cerrado', !leerConfig({ MCP_OWNER_EMAILS: 'a@b.c' }, 'https://x').ok);
  t.cierto('con un secreto corto también', !leerConfig({ MCP_SECRET: 'corto', MCP_OWNER_EMAILS: 'a@b.c' }, 'https://x').ok);
  t.cierto('sin dueños también', !leerConfig({ MCP_SECRET: SECRETO }, 'https://x').ok);
  const c = leerConfig({ MCP_SECRET: SECRETO, MCP_OWNER_EMAILS: ' Duena@Prueba.invalid , ', NEXT_PUBLIC_APP_URL: 'https://wallet.prueba.invalid/' }, 'https://interna');
  t.igual('el origen sale de NEXT_PUBLIC_APP_URL, sin la barra', c.ok && c.config.origen, 'https://wallet.prueba.invalid');
  t.igual('los dueños en minúscula', c.ok && c.config.duenos, ['duena@prueba.invalid']);

  const r = metadatosDelRecurso(config);
  t.igual('el recurso es la dirección que se pega en Claude', r.resource, 'https://wallet.prueba.invalid/api/mcp');
  t.igual('el servidor de autorización es el mismo origen', r.authorization_servers, ['https://wallet.prueba.invalid']);
  const s = metadatosDelServidor(config);
  t.igual('PKCE S256', s.code_challenge_methods_supported, ['S256']);
  t.cierto('anuncia el registro dinámico', s.registration_endpoint.endsWith('/api/oauth/register'));
}

async function probarVueltas() {
  t.cierto('claude.ai', vueltaPermitida(VUELTA));
  t.cierto('claude.com', vueltaPermitida('https://claude.com/api/mcp/auth_callback'));
  t.cierto('Claude Code en 127.0.0.1', vueltaPermitida('http://127.0.0.1:3118/callback'));
  t.cierto('Claude Code en localhost', vueltaPermitida('http://localhost:51234/callback'));
  t.cierto('otro sitio no', !vueltaPermitida('https://malo.invalid/api/mcp/auth_callback'));
  t.cierto('claude.ai con otra ruta no', !vueltaPermitida('https://claude.ai/otra'));
  t.cierto('localhost por https con otra ruta no', !vueltaPermitida('http://localhost:3000/robar'));
  t.cierto('un host que empieza con localhost no', !vueltaPermitida('http://localhost.malo.invalid/callback'));
}

async function registrar(vueltas: string[] = [VUELTA]): Promise<string> {
  const r = await registrarCliente(config, { redirect_uris: vueltas, client_name: 'Claude', token_endpoint_auth_method: 'none' });
  if (!r.ok) throw new Error('no se registró');
  return r.cliente.client_id as string;
}

function consulta(clientId: string, desafio: string, extra: Record<string, string> = {}) {
  return new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: VUELTA,
    code_challenge: desafio, code_challenge_method: 'S256', state: 'estado-1', scope: 'wallet', ...extra,
  });
}

async function probarRegistro() {
  const malo = await registrarCliente(config, { redirect_uris: ['https://malo.invalid/cb'] });
  t.cierto('no registra una vuelta ajena', !malo.ok);
  const confidencial = await registrarCliente(config, { redirect_uris: [VUELTA], token_endpoint_auth_method: 'client_secret_basic' });
  t.cierto('no registra clientes con secreto', !confidencial.ok);
  t.cierto('sin vueltas no registra', !(await registrarCliente(config, {})).ok);
  const bueno = await registrarCliente(config, { redirect_uris: [VUELTA] });
  t.cierto('registra a Claude', bueno.ok && bueno.cliente.token_endpoint_auth_method === 'none');
}

async function probarAutorizacion() {
  const clientId = await registrar();
  const { desafio } = await pkce();

  const ok = await validarAutorizacion(config, consulta(clientId, desafio));
  t.cierto('un pedido bueno pasa', ok.ok);

  const sinCliente = await validarAutorizacion(config, consulta('inventado', desafio));
  t.cierto('un cliente inventado se muestra, no se redirige', !sinCliente.ok && 'mostrar' in sinCliente);

  const otraVuelta = await validarAutorizacion(config, consulta(clientId, desafio, { redirect_uri: 'https://claude.com/api/mcp/auth_callback' }));
  t.cierto('una vuelta que no se registró se muestra, no se redirige', !otraVuelta.ok && 'mostrar' in otraVuelta);

  const sinPkce = await validarAutorizacion(config, consulta(clientId, desafio, { code_challenge_method: 'plain' }));
  t.cierto('sin S256 vuelve a Claude con el error', !sinPkce.ok && 'redirigir' in sinPkce && sinPkce.redirigir.includes('error=invalid_request') && sinPkce.redirigir.includes('state=estado-1'));

  const otroRecurso = await validarAutorizacion(config, consulta(clientId, desafio, { resource: 'https://otro.invalid/api/mcp' }));
  t.cierto('un recurso ajeno se rechaza', !otroRecurso.ok && 'redirigir' in otroRecurso && otroRecurso.redirigir.includes('invalid_target'));

  const conRecurso = await validarAutorizacion(config, consulta(clientId, desafio, { resource: 'https://wallet.prueba.invalid/api/mcp' }));
  t.cierto('el recurso propio pasa', conRecurso.ok);

  const cc = await registrar(['http://127.0.0.1/callback']);
  const local = await validarAutorizacion(config, consulta(cc, desafio, { redirect_uri: 'http://127.0.0.1:4567/callback' }));
  t.cierto('Claude Code vuelve por cualquier puerto', local.ok);
}

async function flujoCompleto(almacen = almacenEnMemoria()) {
  const clientId = await registrar();
  const { verificador, desafio } = await pkce();
  const v = await validarAutorizacion(config, consulta(clientId, desafio));
  if (!v.ok) throw new Error('el pedido no pasó');
  const permisoTexto = await permisoDeConsentimiento(config, 'usuario-1', v.pedido);
  const permiso = await leerPermiso(config, permisoTexto, 'usuario-1');
  if (!permiso) throw new Error('el permiso no se leyó');
  const codigo = await emitirCodigo(config, almacen, permiso, 'Duena@prueba.invalid');
  return { almacen, clientId, verificador, codigo, permisoTexto };
}

async function probarCanje() {
  const { almacen, clientId, verificador, codigo, permisoTexto } = await flujoCompleto();

  t.igual('el permiso de otra persona no sirve', await leerPermiso(config, permisoTexto, 'usuario-2'), null);
  t.cierto('el código no se guarda en claro', !almacen.filas.some(f => f.token_hash === codigo));

  const base = { grant_type: 'authorization_code', code: codigo, client_id: clientId, redirect_uri: VUELTA };
  const sinVerificador = await canjear(config, almacen, form({ ...base, code_verifier: 'z'.repeat(50) }));
  t.cierto('un verificador equivocado no canjea', !sinVerificador.ok && sinVerificador.cuerpo.error === 'invalid_grant');

  // El intento fallido ya gastó el código: así un código robado no se prueba de a uno.
  const otraVez = await flujoCompleto(almacen);
  const conOtraVuelta = await canjear(config, almacen, form({
    grant_type: 'authorization_code', code: otraVez.codigo, client_id: otraVez.clientId,
    redirect_uri: 'https://claude.com/api/mcp/auth_callback', code_verifier: otraVez.verificador,
  }));
  t.cierto('otra redirect_uri no canjea', !conOtraVuelta.ok);

  const nuevo = await flujoCompleto(almacen);
  const bueno = await canjear(config, almacen, form({
    grant_type: 'authorization_code', code: nuevo.codigo, client_id: nuevo.clientId, redirect_uri: VUELTA, code_verifier: nuevo.verificador,
  }));
  if (!bueno.ok) { t.falla(`el canje bueno falló: ${JSON.stringify(bueno.cuerpo)}`); return; }
  t.igual('es Bearer', bueno.cuerpo.token_type, 'Bearer');
  const acceso = bueno.cuerpo.access_token as string;
  const renovacion = bueno.cuerpo.refresh_token as string;

  const usuario = await usuarioDelToken(config, `Bearer ${acceso}`);
  t.igual('el token dice quién es', usuario, { userId: 'usuario-1', email: 'duena@prueba.invalid' });
  t.igual('sin Bearer no hay usuario', await usuarioDelToken(config, acceso), null);
  t.igual('un token tocado no sirve', await usuarioDelToken(config, `Bearer ${acceso.slice(0, -2)}xx`), null);
  t.igual('para otro servidor no sirve',
    await usuarioDelToken({ ...config, origen: 'https://otro.invalid' }, `Bearer ${acceso}`), null);
  t.igual('si el correo sale de la lista, deja de servir',
    await usuarioDelToken({ ...config, duenos: ['otra@prueba.invalid'] }, `Bearer ${acceso}`), null);
  t.igual('un token de Supabase cualquiera no sirve', await usuarioDelToken(config, 'Bearer eyJhbGciOi.xx.yy'), null);

  const reuso = await canjear(config, almacen, form({
    grant_type: 'authorization_code', code: nuevo.codigo, client_id: nuevo.clientId, redirect_uri: VUELTA, code_verifier: nuevo.verificador,
  }));
  t.cierto('el mismo código no canjea dos veces', !reuso.ok && reuso.cuerpo.error === 'invalid_grant');
  const tras = await canjear(config, almacen, form({ grant_type: 'refresh_token', refresh_token: renovacion, client_id: nuevo.clientId }));
  t.cierto('y reusarlo cierra toda la conexión: la renovación ya no sirve', !tras.ok);

  // Renovación con rotación.
  const fresco = await flujoCompleto(almacen);
  const par = await canjear(config, almacen, form({
    grant_type: 'authorization_code', code: fresco.codigo, client_id: fresco.clientId, redirect_uri: VUELTA, code_verifier: fresco.verificador,
  }));
  if (!par.ok) { t.falla('el segundo canje falló'); return; }
  const r1 = par.cuerpo.refresh_token as string;
  // Otro registro con otras vueltas: el client_id son las vueltas firmadas.
  const otroCliente = await registrar([VUELTA, 'https://claude.com/api/mcp/auth_callback']);
  const ajeno = await canjear(config, almacen, form({ grant_type: 'refresh_token', refresh_token: r1, client_id: otroCliente }));
  t.cierto('la renovación de un cliente no la usa otro', !ajeno.ok);

  const par2Fresco = await flujoCompleto(almacen);
  const par2 = await canjear(config, almacen, form({
    grant_type: 'authorization_code', code: par2Fresco.codigo, client_id: par2Fresco.clientId, redirect_uri: VUELTA, code_verifier: par2Fresco.verificador,
  }));
  if (!par2.ok) { t.falla('el tercer canje falló'); return; }
  const ra = par2.cuerpo.refresh_token as string;
  const renovado = await canjear(config, almacen, form({ grant_type: 'refresh_token', refresh_token: ra, client_id: par2Fresco.clientId }));
  t.cierto('renueva y da una renovación nueva', renovado.ok && renovado.cuerpo.refresh_token !== ra);
  const rb = renovado.ok ? renovado.cuerpo.refresh_token as string : '';
  const robado = await canjear(config, almacen, form({ grant_type: 'refresh_token', refresh_token: ra, client_id: par2Fresco.clientId }));
  t.cierto('la renovación vieja ya no sirve', !robado.ok && robado.cuerpo.error === 'invalid_grant');
  const despues = await canjear(config, almacen, form({ grant_type: 'refresh_token', refresh_token: rb, client_id: par2Fresco.clientId }));
  t.cierto('y usarla cortó también la nueva: alguien la copió', !despues.ok);

  const sinDueno = await flujoCompleto(almacen);
  const cerrado = await canjear({ ...config, duenos: ['otra@prueba.invalid'] }, almacen, form({
    grant_type: 'authorization_code', code: sinDueno.codigo, client_id: sinDueno.clientId, redirect_uri: VUELTA, code_verifier: sinDueno.verificador,
  }));
  t.cierto('un correo que salió de la lista no canjea', !cerrado.ok);

  const raro = await canjear(config, almacen, form({ grant_type: 'client_credentials', client_id: clientId }));
  t.cierto('client_credentials no existe acá', !raro.ok && raro.cuerpo.error === 'unsupported_grant_type');
}

// ─── Herramientas, con datos en memoria ───────────────────────────────────────

const cuentaPersonal: LedgerWithStats = {
  id: 'cta-1', name: 'Personal', color: 'green', type: 'personal', description: '', created_at: '',
  transactionCount: 1, balance: 500, role: 'owner', memberCount: 1,
};
const cuentaNegocio: LedgerWithStats = { ...cuentaPersonal, id: 'cta-2', name: 'Negocio', type: 'business' };

const cat = (id: string, name: string, type: 'income' | 'expense', parent_id: string | null = null): Category =>
  ({ id, ledger_id: 'cta-1', name, type, origen: 'usuario', parent_id, icon: null, color: null, created_at: '' });
const categorias = [
  cat('c1', 'Transporte', 'expense'), cat('c2', 'Combustible', 'expense', 'c1'), cat('c3', 'Transporte público', 'expense', 'c1'),
  cat('c4', 'Hogar', 'expense'), cat('c5', 'Salario', 'income'),
];
const tarjeta: Card = {
  id: 'tj-1', name: 'Visa inventada', kind: 'credit', last4: '0001', issuer: 'Banco de prueba', color: 'blue', archived: false,
  credit_limit: null, statement_day: null, due_day: null, opening_balance: 0, opening_date: null, alerts: false, paid_due_date: null, created_at: '',
};

function opsEnMemoria() {
  const movs: Transaction[] = [{
    id: 'm-1', ledger_id: 'cta-1', type: 'expense', scope: 'personal', amount: 250, category: 'Hogar', subcategory: null,
    description: 'Bombillos', date: '2026-03-10', createdAt: '', source: 'manual',
  }];
  const ops: Operaciones = {
    hoy: async () => '2026-03-11',
    moneda: async () => 'DOP',
    cuentas: async () => [cuentaPersonal, cuentaNegocio],
    categorias: async id => (id === 'cta-1' || id === 'cta-2' ? categorias : null),
    tarjetas: async () => [tarjeta],
    saldosDeTarjetas: async () => new Map(),
    movimientos: async (f: TransactionFilters) => movs.filter(m =>
      (!f.ledger_id || m.ledger_id === f.ledger_id) && (!f.type || m.type === f.type)
      && (!f.category || m.category === f.category)
      && (!f.startDate || m.date >= f.startDate) && (!f.endDate || m.date <= f.endDate)),
    movimiento: async id => movs.find(m => m.id === id) ?? null,
    crear: async d => { const m = { ...d, id: `m-${movs.length + 1}`, createdAt: '' } as Transaction; movs.push(m); return m; },
    actualizar: async (id, d) => { const m = movs.find(x => x.id === id); if (!m) return null; Object.assign(m, d); return m; },
    resumen: async () => ({ totalIncome: 0, totalExpenses: 250, totalBalance: -250, byCategory: [{ category: 'Hogar', type: 'expense', total: 250, count: 1 }] }),
  };
  return { ops, movs };
}

async function rechaza(nombre: string, p: Promise<unknown>, contiene: string) {
  try {
    await p;
    t.falla(`${nombre}: esperaba un error`);
  } catch (err) {
    t.cierto(`${nombre}`, err instanceof ErrorDeHerramienta && err.message.includes(contiene));
  }
}

async function probarHerramientas() {
  const { ops, movs } = opsEnMemoria();

  await rechaza('una categoría que no existe', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 10, categoria: 'Viajes' }), 'no existe');
  await rechaza('una de ingreso para un gasto', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 10, categoria: 'Salario' }), 'no existe');
  await rechaza('una subcategoría de otra categoría', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 10, categoria: 'Hogar', subcategoria: 'Combustible' }), 'no tiene');
  await rechaza('una cuenta ajena', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-9', tipo: 'gasto', monto: 10, categoria: 'Hogar' }), 'no existe');
  await rechaza('un monto negativo', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: -5, categoria: 'Hogar' }), 'mayor que cero');
  await rechaza('tres decimales', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 10.005, categoria: 'Hogar' }), 'decimales');
  await rechaza('una fecha imposible', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 10, categoria: 'Hogar', fecha: '2026-02-30' }), 'fecha');
  await rechaza('un ingreso a una cuenta que no existe', ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'ingreso', monto: 10, categoria: 'Salario', medio_de_pago_id: 'tj-9' }), 'no existe');
  t.igual('nada de eso se anotó', movs.length, 1);

  const r = await ejecutar(ops, 'anotar_movimiento', {
    cuenta_id: 'cta-1', tipo: 'gasto', monto: 300, categoria: 'transporte', subcategoria: 'combustible',
    descripcion: 'Gasolina', medio_de_pago_id: 'tj-1', hora: '08:15',
  });
  const nuevo = movs[1];
  t.igual('se anota con los nombres como están guardados', [nuevo?.category, nuevo?.subcategory], ['Transporte', 'Combustible']);
  t.igual('fecha de hoy en la zona del usuario', nuevo?.date, '2026-03-11');
  t.igual('la tarjeta va como en el formulario', [nuevo?.card_id, nuevo?.payment_method], ['tj-1', 'Visa inventada']);
  t.igual('personal porque la cuenta es personal', nuevo?.scope, 'personal');
  t.cierto('le cuenta a Claude que quedó anotado', r.datos.anotado === true && r.texto.startsWith('Anotado en Personal'));

  const repetido = await ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 250, categoria: 'Hogar', fecha: '2026-03-12' });
  t.cierto('uno igual a dos días no se anota', repetido.datos.anotado === false && movs.length === 2);
  t.cierto('y le muestra cuál', JSON.stringify(repetido.datos.posibles_repetidos).includes('m-1'));
  // Uno que se pasó de Personal al negocio sigue siendo el mismo gasto.
  movs[0].ledger_id = 'cta-2';
  const pasado = await ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 250, categoria: 'Hogar', fecha: '2026-03-10' });
  t.cierto('uno que se pasó a otra cuenta no se anota de nuevo en la primera',
    pasado.datos.anotado === false && movs.length === 2 && pasado.texto.includes('en Negocio'));
  movs[0].ledger_id = 'cta-1';
  const lejos = await ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 250, categoria: 'Hogar', fecha: '2026-03-14' });
  t.cierto('a cuatro días ya no es repetido', lejos.datos.anotado === true);
  const forzado = await ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-1', tipo: 'gasto', monto: 250, categoria: 'Hogar', fecha: '2026-03-10', anotar_aunque_se_repita: true });
  t.cierto('con la confirmación se anota igual', forzado.datos.anotado === true);

  await ejecutar(ops, 'anotar_movimiento', { cuenta_id: 'cta-2', tipo: 'gasto', monto: 40, categoria: 'Por asignar' });
  t.igual('en la cuenta de negocio va como negocio, y "Por asignar" vale', [movs.at(-1)?.scope, movs.at(-1)?.category], ['business', 'Por asignar']);

  const cambio = await ejecutar(ops, 'cambiar_categoria', { movimiento_id: movs.at(-1)!.id, categoria: 'Transporte', subcategoria: 'Transporte público' });
  t.igual('asignar uno pendiente', [movs.at(-1)?.category, movs.at(-1)?.subcategory], ['Transporte', 'Transporte público']);
  t.cierto('y dice qué tenía antes', cambio.texto.includes('antes: Por asignar'));
  await rechaza('cambiar uno que no existe', ejecutar(ops, 'cambiar_categoria', { movimiento_id: 'm-99', categoria: 'Hogar' }), 'no existe');

  const busca = await ejecutar(ops, 'buscar_movimientos', { monto: 250 });
  t.igual('busca por monto exacto', (busca.datos.movimientos as unknown[]).length, 3);
  await rechaza('desde después de hasta', ejecutar(ops, 'buscar_movimientos', { desde: '2026-03-12', hasta: '2026-03-01' }), 'posterior');

  const saldos = await ejecutar(ops, 'ver_saldos', {});
  t.igual('el período por defecto es el mes en curso', saldos.datos.periodo, { desde: '2026-03-01', hasta: '2026-03-31', cuenta_id: null });

  const cats = await ejecutar(ops, 'listar_categorias', { cuenta_id: 'cta-1', tipo: 'gasto' });
  t.igual('las categorías con sus subcategorías', cats.datos.categorias, [
    { nombre: 'Transporte', tipo: 'gasto', subcategorias: ['Combustible', 'Transporte público'] },
    { nombre: 'Hogar', tipo: 'gasto', subcategorias: [] },
  ]);
}

// ─── El JSON-RPC ──────────────────────────────────────────────────────────────

async function probarProtocolo() {
  const { ops } = opsEnMemoria();
  const correr = (m: unknown) => atender(m, (n, a) => ejecutar(ops, n, a), () => 'REF123');

  const init = await correr({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } } });
  t.cierto('initialize contesta con la versión pedida', init.tipo === 'json' && (init.cuerpo.result as { protocolVersion: string }).protocolVersion === '2025-06-18');
  const vieja = await correr({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
  t.cierto('una versión desconocida recibe la más nueva', vieja.tipo === 'json' && (vieja.cuerpo.result as { protocolVersion: string }).protocolVersion === '2025-11-25');

  t.igual('una notificación no se contesta', await correr({ jsonrpc: '2.0', method: 'notifications/initialized' }), { tipo: 'aceptado' });

  const lista = await correr({ jsonrpc: '2.0', id: 3, method: 'tools/list' });
  const nombres = lista.tipo === 'json' ? ((lista.cuerpo.result as { tools: { name: string }[] }).tools.map(x => x.name)) : [];
  t.igual('las siete herramientas', nombres, ['listar_cuentas', 'listar_categorias', 'listar_medios_de_pago', 'buscar_movimientos', 'anotar_movimiento', 'cambiar_categoria', 'ver_saldos']);
  t.cierto('ninguna borra', !nombres.some(n => /borrar|eliminar|delete/.test(n)));

  const mal = await correr({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'anotar_movimiento', arguments: { cuenta_id: 'cta-1', tipo: 'gasto', monto: 1, categoria: 'Viajes' } } });
  t.cierto('un pedido mal armado vuelve como isError con el motivo', mal.tipo === 'json'
    && (mal.cuerpo.result as { isError: boolean }).isError && JSON.stringify(mal.cuerpo).includes('no existe'));

  const opsQueFallan: Operaciones = { ...ops, cuentas: async () => { throw new Error('la base se cayó con datos privados'); } };
  const roto = await atender({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'listar_cuentas', arguments: {} } },
    (n, a) => ejecutar(opsQueFallan, n, a), () => 'REF123');
  t.cierto('un fallo de la app no le muestra el detalle, solo la referencia', roto.tipo === 'json'
    && JSON.stringify(roto.cuerpo).includes('REF123') && !JSON.stringify(roto.cuerpo).includes('datos privados'));

  const desconocida = await correr({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'borrar_todo' } });
  t.cierto('una herramienta que no existe es -32602', desconocida.tipo === 'json' && (desconocida.cuerpo.error as { code: number }).code === -32602);
  const metodo = await correr({ jsonrpc: '2.0', id: 7, method: 'resources/list' });
  t.cierto('un método que no hay es -32601', metodo.tipo === 'json' && (metodo.cuerpo.error as { code: number }).code === -32601);
  const lote = await correr([{ jsonrpc: '2.0', id: 8, method: 'ping' }]);
  t.cierto('los lotes se rechazan', lote.tipo === 'json' && Boolean(lote.cuerpo.error));
  const ping = await correr({ jsonrpc: '2.0', id: 9, method: 'ping' });
  t.igual('ping', ping, { tipo: 'json', cuerpo: { jsonrpc: '2.0', id: 9, result: {} } });
}

export const listo = (async () => {
  await probarFirmas();
  await probarConfig();
  await probarVueltas();
  await probarRegistro();
  await probarAutorizacion();
  await probarCanje();
  await probarHerramientas();
  await probarProtocolo();
  t.resumen();
})();
