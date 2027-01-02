# Jobidai Wallet — notas para Claude

## Cómo se trabaja acá

- **Se pushea directo a `main`, siempre.** Sin ramas ni PR. Usar
  `git push origin HEAD:refs/heads/main`.
- El dueño habla en español rioplatense/dominicano. Los comentarios del código,
  los mensajes de commit y los textos de la app van en el mismo tono.
- Los comentarios explican el **porqué**, no el qué. Mirá los que ya hay.
- Las migraciones de `supabase/migrations/` que ya se aplicaron **no se editan**:
  se agrega una nueva.

## Las dos apps

La web (Next.js, raíz) y la del teléfono (Expo, `mobile/`) tienen que verse
igual. Las mismas 25 pantallas.

- Todo `lib/` es compartido. En el teléfono se importa como `@compartido/…`.
  Nada de `lib/` puede importar de Next.
- El teléfono habla con Supabase **directo**, con las mismas funciones de
  `lib/db.ts`. RLS es lo que protege los datos. Solo pasa por la web lo que
  necesita un secreto del servidor (asistente y Gmail) o lo que el teléfono no
  puede correr (leer el PDF de un estado de cuenta, que es pdf.js), vía
  `mobile/lib/api.ts` con el token en `Authorization`. Lo que viene después de
  leerlo —cotejar, importar, deshacer— vuelve a ir directo.
- Las validaciones de lo que entra a la base viven en `lib/*-campos.ts` y las
  usan los dos lados. No duplicarlas.
- Cada pantalla o componente del teléfono dice arriba de qué archivo de la web
  es gemelo.

## Refrescar sin recargar

Guardar, editar o borrar no puede tapar la pantalla ni mover el scroll. Las
barras grises (`cargando`) son solo para cuando se pide OTRA cosa: otro mes,
cuenta o filtro. Una pantalla que carga datos usa `controlDeCarga`
(`lib/carga.ts`) con la clave de lo que pide, y depende de `currentLedger?.id`,
nunca del objeto: cambia en cada guardado, con los saldos, y cargaba todo dos
veces.

## Estados de cuenta: el repo es público

Un estado de cuenta tiene nombre, número de cuenta, saldos y en qué gasta el
dueño. Nada de eso entra al repo:

- El PDF real nunca se copia acá. `*.pdf` está en el `.gitignore`; para ver si
  uno se entiende está `npm run extracto -- <ruta-afuera-del-repo>`, que
  imprime solo cuentas de conjunto.
- Los especímenes son inventados: los de las pruebas
  (`scripts/pruebas/sinteticos/`) y los de la galería (`lib/galeria.ts`). Ni un
  comercio, un monto o un nombre de un estado real, tampoco en un comentario ni
  en un commit.
- La app no imprime lo que lee: los logs dicen el código y cuántas líneas, nunca
  una línea.

## El tema

Vidrio esmerilado sobre un fondo liso (glassmorphism), en claro y en oscuro
según lo que diga el sistema. Monocromo plateado; no es el "liquid glass" de
Apple. Los colores salen de un solo lugar, `lib/tema.json`, y los dos
`tailwind.config` los cargan por `lib/tema-tailwind.js` como variables CSS. Un
color puede traer su transparencia (hex de 8 dígitos): así `bg-panel` ya es
vidrio.

- En las clases, **solo los tokens**: `bg-fondo`, `bg-panel`, `bg-hundido`,
  `bg-elevado`, `border-linea`, `border-t-borde-luz`, `text-tinta`,
  `text-tinta-2`, `bg-primario`, `text-acento`, `text-peligro`… Nunca
  `slate-800` ni `emerald-500`: no cambian con el tema.
- Una tarjeta es `bg-panel border border-t-borde-luz border-linea rounded-2xl`:
  el borde de arriba más claro es la luz que viene de arriba. Una por sección,
  con la lista adentro; no una por fila.
- Desenfoque de verdad solo donde hay contenido detrás (barras, menú lateral,
  hojas, modales): la clase `vidrio` en la web, el componente `Vidrio` en el
  teléfono (`expo-blur`; en Android va sin desenfoque, más tapado).
- El fondo es liso, con una luz suave que baja desde arriba (`fondo-luz` →
  `fondo`). Sin formas ni manchas detrás.
- Donde no hay `className` (íconos de lucide, `ActivityIndicator`,
  `placeholderTextColor`), el teléfono usa `useColores()` de
  `mobile/lib/colores.ts`, que lee el mismo `tema.json`.
- El verde (`acento`) es para lo que entra y lo que salió bien; el rojo
  (`peligro`), para lo que se pasó o falló. Un gasto normal va en tinta. Lo
  seleccionado va en gris (`bg-hundido` o `bg-elevado`), no en verde.

## Skills de diseño

En `.claude/skills/` hay skills de UI/UX de terceros: `impeccable`, las de Emil
Kowalski y las de taste-skill. Su origen está en `skills-lock.json` y se
actualizan con `npx skills update`. Ojo: para `impeccable` la herramienta
instala la variante genérica (`.agents/`, para Codex). Acá va la de Claude Code
(`.claude/`), que es la que apunta a las rutas correctas.

Sirven de criterio, pero **la regla de las dos apps y el tema de arriba mandan
sobre ellas**:

- Un cambio de diseño se hace en la web **y** en el teléfono, en la misma
  tanda. Si una skill propone algo que React Native no puede dibujar igual
  (`calc()`, selectores de CSS, un efecto que no tenga equivalente en `Vidrio`),
  se busca otra forma o no se hace.
- Lo que propongan en colores se traduce a los tokens del tema: una skill que
  sugiera `zinc-900` o un acento violeta no se copia tal cual.
- Las skills de estética fija (`industrial-brutalist-ui`, `minimalist-ui`,
  `high-end-visual-design`) no se aplican solas: la app ya tiene su identidad,
  la del vidrio de arriba, y cambiarla es decisión del dueño.
- Las de animación de Emil: `animate-expo` para el teléfono y `animate` para la
  web.
- `impeccable` puede activar hooks que corren un ejecutable descargado después
  de cada edición (`/impeccable hooks on`). Están **apagados** y no se prenden
  sin preguntarle al dueño.

## Antes de dar algo por terminado

```bash
npm run verificar        # tipos, 3 guardas y pruebas
npm run comparar:build   # compara las dos apps píxel por píxel
cd mobile && npx expo-doctor
```

En una Mac el comparador necesita el Chrome instalado:
`CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run comparar`.

Si se tocó `supabase/migrations/`, además `npm run migraciones`: las aplica en
un Postgres desechable antes de que el dueño las pegue en la base real. Pide un
Postgres 16 local con `dblink`; en una Mac,
`PG_BIN=/opt/homebrew/opt/postgresql@16/bin npm run migraciones`.

Si algo falla, se arregla; no se silencia. Las diferencias visuales ya
aceptadas están en `scripts/diferencias-conocidas.json`, cada una con su motivo.

## El correo: avisos por confirmar

Los avisos de los bancos que llegan a Gmail quedan en `email_movimientos`
(0025) hasta que la persona los anota o los descarta; nada entra a los
movimientos sin confirmar.

- `lib/correos/leer.ts` lee con reglas, sin IA, los moldes de Popular,
  Banreservas y Qik. Lo que ninguna regla entiende va a la IA de respaldo
  (`escanear.ts`, solo servidor), que se marca `leido_por = 'ia'` para revisar.
  Un banco nuevo es una regla nueva con su prueba en
  `scripts/pruebas/correos.prueba.ts`, con un aviso **inventado** que copie el
  molde del real.
- Se revisa cada 3 horas con `.github/workflows/correo.yml`, que llama a
  `/api/email/cron` con `CRON_SECRET` (el mismo valor en Vercel y en los
  secretos del repo; sin él no corre). Además, abrir el tablero o Correo revisa
  si la última revisión es vieja.
- "Anotar" abre el modal de siempre ya lleno (`borradorDelCorreo`), y al
  guardarlo el aviso queda enlazado al movimiento. El origen es `'ai'`, el que
  la importación del estado de cuenta ya reconoce para no duplicar.

## Pasar movimientos de una cuenta a otra

"Elegir varios" en Movimientos, o editar uno y cambiarle la cuenta. Es un UPDATE
del mismo movimiento (cuenta, ámbito y categoría), sin tabla ni función propia:
saldos, mes y presupuestos se calculan de `transactions`, y las políticas de la
0003 ya separan las cuentas ajenas.

- Las reglas y los textos son `lib/pasar-de-cuenta.ts`; lo que toca la base,
  `pasarDeCuenta` y `devolverDeCuenta` en `lib/db.ts`, que revisan todo antes de
  escribir. Pruebas: `scripts/pruebas/pasar-de-cuenta.prueba.ts` y
  `scripts/pg/pasar-de-cuenta.prueba.sql` (saldos y RLS).
- El movimiento se lleva su categoría y su subcategoría. Las categorías son de
  cada cuenta: si allá no existe con ese nombre (sin mirar mayúsculas, tildes ni
  espacios), se crea con el mismo ícono y color (`planDeCategorias`). Vale igual
  para `updateTransaction` y para `pasarDeCuenta`. "Por asignar" nunca se crea.
- Se crean antes de mover y, si el cambio falla, se sacan las que quedaron sin
  uso. Deshacer también las saca, salvo que ya las use otro movimiento, un
  presupuesto o una subcategoría.
- El movimiento conserva su id, así que el aviso del correo sigue enlazado y no
  se anota de nuevo. Por eso mismo `cuentaDelCorreo` mira la mayoría de los
  últimos avisos y no el último: pasar uno no puede mover los que vienen.

## El cuadre: el saldo del banco contra el de la app

Dos cosas se llaman «cuenta» y no son lo mismo: los **libros** (`ledgers`:
Personal, un negocio) y las **cuentas de banco** de la Billetera (`cards`). El
cuadre es de las segundas, y su saldo suma lo de todos los libros: del banco sale
la misma plata la haya gastado quien la haya gastado.

- El saldo sale de un lugar solo, la función `saldos_de_cuentas` de la 0030,
  sobre la vista `movimientos_de_cuentas`. Billetera, detalle y cuadre la leen; no
  sumar movimientos en otro lado.
- Empieza en el **saldo inicial** (`opening_balance` + `opening_date` +
  `opening_time`). Lo anterior ya está adentro de ese monto. Sin fecha, la cuenta
  no tiene saldo, y eso se dice: no se muestra un cero.
- Lo que no tiene hora cuenta en los dos bordes del día. En una de crédito lo que
  se compara es la deuda, con los signos al revés.
- Una **débito** no tiene saldo: gasta el de su cuenta (`account_id`). Sin unir
  cuenta como «no dice de dónde salió», igual que «Transferencia».
- Un **traspaso** es plata entre cuentas propias (retiro, depósito, pago de la
  tarjeta). No es gasto ni ingreso y no va en `transactions`. Se escribe solo con
  la función `anotar_traspaso`, que en un paso reemplaza el gasto que había,
  confirma el aviso y, si va a una de crédito, lo guarda como pago. Decir
  «traspaso» y no «pasar», que es mover entre libros.
- Un retiro es traspaso solo si el efectivo tiene saldo inicial. Quien no lleva
  la cuenta de su efectivo lo sigue viendo como gasto.
- Un movimiento sin cuenta, ya llevando el cuadre, se señala en las listas, en el
  formulario y en el cuadre, y el chat lo pregunta antes de anotarlo
  (`lib/chat/medios.ts`). Nunca se adivina: una cuenta inventada descuadra dos.
- Las pistas de por qué no da (`explicar` en `lib/cuadre.ts`) no cambian nada:
  tocarlas abre el formulario. Borrar un cuadre no toca movimientos.
- Importar un estado de cuenta todavía no conoce los traspasos.

## Las notificaciones push

Web Push con VAPID (`web-push`, solo servidor, en `lib/push/enviar.ts`). Las
claves son `NEXT_PUBLIC_VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY` en Vercel
(opcional `VAPID_SUBJECT`); si se cambian, todas las suscripciones dejan de
servir. Detalle y pasos en `docs/notificaciones.md`.

- En el iPhone llegan solo a la web agregada a la pantalla de inicio (iOS
  16.4+), y el permiso se pide desde un toque. `public/sw.js` las muestra y
  abre la app; no hace cache. Cada push tiene que terminar en una notificación
  visible: si no, Safari le quita el permiso a la app.
- Suscripciones, horas y candado en la 0029. Las horas (`push_ajustes`) las
  edita también el teléfono, directo; activar es solo de la web, porque la
  app compilada no tiene Web Push (para eso harían falta las de Expo).
- Dos disparos: el cron del correo avisa cuando la revisión trae algo, y
  `.github/workflows/recordatorios.yml` llama cada hora a
  `/api/push/cron/recordatorios`, que manda a quien le toque en SU zona. El
  candado `push_enviados` (por día y hora local) evita el doble.
- Los textos son `lib/notificaciones.ts`, con su prueba. Llevan montos y
  comercios: nunca a un log.

## El conector MCP

`/api/mcp` deja que Claude lea y anote movimientos sin pasar por el navegador
(`docs/conector-mcp.md`). Tiene su propio login de OAuth en `lib/mcp/oauth.ts`,
cerrado a los correos de `MCP_OWNER_EMAILS` y firmado con `MCP_SECRET`.

- Las herramientas (`lib/mcp/herramientas.ts`) pasan por `lib/db.ts` con la
  service role y el usuario del token, como el webhook de WhatsApp. Lo que
  `lib/db` no chequea (las categorías de una cuenta) se chequea en
  `operaciones.ts`.
- No hay herramienta de borrar, a propósito. Agregar una es decisión del dueño.
- Una herramienta nueva va con su prueba en `scripts/pruebas/mcp.prueba.ts`.

## El widget del iPhone

`mobile/widgets/RegistroRapido.tsx` (con `expo-widgets`) pone en la pantalla de
inicio los botones Gasto, Ingreso y Asistente. No tiene gemelo en la web. No
anota nada él solo: abre `jobidai://nuevo?tipo=gasto|ingreso`
(`mobile/app/nuevo.tsx`, una puerta que abre el modal de siempre, no una
pantalla) o `jobidai://chat`. Su gemela en la web, `/nuevo?tipo=…`
(`app/nuevo/page.tsx`), es la que usa el widget hecho con Claude, que abre
Safari porque no tiene la app compilada.

- **En Expo Go no existe:** hace falta la app compilada (`eas build`), con el
  App Group `group.com.jobidai.wallet` dado de alta en la cuenta de Apple. El
  layout lo evita pidiendo el módulo con `requireOptionalNativeModule`.
- La función con `'widget'` no corre en la app sino en la extensión: adentro
  no hay nada de afuera. Los colores de `tema.json` le llegan como props, que
  la app manda al arrancar. Hasta abrir la app una vez, el widget no se dibuja.
- `npx expo prebuild --platform ios` sirve para mirar la extensión generada;
  `mobile/ios/` está en el `.gitignore`.

## Probar en el teléfono con Expo Go

Ya se probó contra la base real. Dos cosas que no son obvias:

- **Entrar con Google** vuelve a la app por una dirección `exp://…/--/auth`, y
  Supabase solo redirige a las que están en Authentication → URL Configuration
  → Redirect URLs. Si falta, no da error: manda a la web y la sesión queda
  abierta en el navegador. Cada túnel de Expo tiene su dirección, así que hay
  que agregar la del túnel en uso (`exp://<host>/--/**`). La de la app
  compilada ya está (`jobidai://**`).
- **Si el teléfono no llega a la Mac** por la red, `npx expo start --tunnel`.
  Cuando ngrok falla, el túnel propio de Expo anda con
  `EXPO_UNSTABLE_TUNNEL_V2=1 npx expo start --tunnel` (hace falta
  `npx expo login`).

## Pendiente

- **Entrada por voz en el teléfono.** Es lo único sin portar: la web usa la Web
  Speech API, que en React Native no existe. Falta decidir entre grabar y
  transcribir en el servidor, o usar `expo-speech-recognition`.
- **`movimientos-lista`** mide 24px menos en el teléfono a 361px de ancho:
  cada motor corta las líneas en lugares distintos. Falta decidir si se acepta
  o se rearma esa fila.
