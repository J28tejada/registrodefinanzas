# Conector MCP: Jobidai Wallet dentro de Claude

Con esto Claude lee y anota movimientos directo, sin abrir la app en el
navegador. Es un servidor MCP remoto (Streamable HTTP) en `/api/mcp`, con su
propio login de OAuth 2.1 encima del de siempre (Google o correo).

## Ponerlo en marcha

1. **Migración.** Correr `supabase/migrations/0028_conector_mcp.sql` en el
   editor SQL de Supabase. Crea `mcp_grants`, que solo toca el servidor.
2. **Variables en Vercel** (Settings → Environment Variables, Production):
   - `MCP_SECRET`: una cadena al azar de 32 caracteres o más. Por ejemplo,
     la salida de `openssl rand -base64 48`. Firma los tokens: no se comparte
     con nadie y no va en ninguna variable `NEXT_PUBLIC_`.
   - `MCP_OWNER_EMAILS`: el correo con el que entrás a la app (varios, separados
     por coma). Nadie más puede darle acceso a Claude.
   - `NEXT_PUBLIC_APP_URL` ya tiene que estar en `https://registrodefinanzas.vercel.app`.
   Sin las dos primeras el conector contesta que no está configurado.
3. **Desplegar** (mezclar a `main`).
4. **En Claude:** Configuración → Conectores → Agregar conector personalizado,
   con la dirección `https://registrodefinanzas.vercel.app/api/mcp`. Sin client
   ID ni secreto: Claude se registra solo. Al conectar abre la app, pide entrar
   si hace falta, y muestra "Conectar Claude a Jobidai Wallet" con Permitir.

## Qué puede hacer Claude

| Herramienta | Qué hace |
| - | - |
| `listar_cuentas` | Las cuentas, propias y compartidas, con su saldo. |
| `listar_categorias` | Las categorías de una cuenta con sus subcategorías. |
| `listar_medios_de_pago` | Tarjetas y cuentas de banco, con los últimos 4 y lo que se debe. |
| `buscar_movimientos` | Por fechas, cuenta, tipo, categoría, texto, tarjeta o monto exacto. |
| `anotar_movimiento` | Anota un gasto o ingreso. Frena si hay uno igual en cualquiera de las cuentas (mismo tipo y monto, a 2 días o menos). |
| `cambiar_categoria` | Asigna un "Por asignar" o corrige la categoría de uno. |
| `ver_saldos` | Saldos, deuda de las tarjetas y el resumen de un período por categoría. |

No puede borrar nada ni tocar la configuración. Todo pasa por `lib/db.ts`, con
las mismas reglas que la web y el teléfono: la categoría tiene que existir en
esa cuenta, la subcategoría colgar de ella, y la cuenta decide si el movimiento
es personal o de negocio. Lo anotado queda con origen `manual`.

## Cómo está armado

- `lib/mcp/oauth.ts`: el servidor de autorización. Registro dinámico de
  clientes (RFC 7591), PKCE S256, renovación con rotación. Solo acepta las
  vueltas de Claude (`https://claude.ai/api/mcp/auth_callback`, la de
  `claude.com` y la de Claude Code en `localhost`/`127.0.0.1`).
- `lib/mcp/protocolo.ts`: el JSON-RPC de MCP, sin el SDK (ver el porqué ahí).
- `lib/mcp/herramientas.ts` y `operaciones.ts`: las herramientas y su atadura a `lib/db`.
- `app/api/mcp`, `app/api/oauth/*`, `app/oauth/authorize`: las rutas.
  `/.well-known/oauth-*` llega por los rewrites de `next.config.mjs`.

Los tokens: el de acceso dura 1 hora y es una firma (no se guarda); el de
renovación dura 30 días, se guarda hasheado y se usa una vez. Si alguien reusa
uno viejo se corta toda esa conexión.

## Cortar el acceso

- **Una conexión:** quitar el conector en Claude. Su renovación vence sola en 30 días.
- **Todas, ya:** cambiar `MCP_SECRET` en Vercel y volver a desplegar. Ningún
  token anterior vale. Si además querés vaciar la tabla: `delete from public.mcp_grants;`.
- **Una persona:** sacar su correo de `MCP_OWNER_EMAILS`. Sus tokens dejan de servir enseguida.

## Probar

`npm test mcp` corre el login de punta a punta, las herramientas contra datos
en memoria y el JSON-RPC. `npm run migraciones` prueba la 0028 y que la app
(rol `authenticated`) no pueda leer ni escribir `mcp_grants`.
