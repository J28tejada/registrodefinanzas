# Notificaciones push

La app manda dos clases de aviso a los aparatos donde se activaron:

- **Recordatorios de anotar**, a las horas que cada persona elige en
  Configuración (por defecto 9 a. m., 1 p. m., 6 p. m. y 9 p. m., en su zona
  horaria). Dicen cuánto lleva anotado hoy y si hay avisos del banco esperando.
- **Lo que trajo el correo**: cada vez que la revisión de cada 3 horas encuentra
  movimientos nuevos, lo que espera confirmación y lo que se anotó solo. Si no
  trae nada, no se manda nada.

## Ponerlo en marcha

1. **Claves VAPID.** En una compu con Node: `npx web-push generate-vapid-keys`.
   Sale una clave pública y una privada.
2. **Vercel** → el proyecto → Settings → Environment Variables, en Production:
   - `NEXT_PUBLIC_VAPID_PUBLIC_KEY` = la pública
   - `VAPID_PRIVATE_KEY` = la privada (nunca en el repo ni en un chat)
   - opcional `VAPID_SUBJECT` = `mailto:` y un correo de contacto, o la URL de la app

   Después, Redeploy: la pública se mete en el código del navegador al compilar.
3. **Supabase** → SQL Editor: pegar y correr `supabase/migrations/0029_notificaciones_push.sql`.
4. **GitHub**: `recordatorios.yml` usa el mismo secreto `CRON_SECRET` que el
   correo; no hace falta nada nuevo. Para probar: Actions → "Recordatorios de
   anotar" → Run workflow.

## Activarlas en el iPhone

Apple solo deja recibir notificaciones a una web **agregada a la pantalla de
inicio** (iOS 16.4 o más nuevo), no a una pestaña de Safari.

1. En Safari, abrir la app → Compartir → **Agregar a inicio**.
2. Abrir Jobidai **desde ese ícono**.
3. Configuración → Notificaciones → **Activar en este aparato** → Permitir.
4. **Probar**: tiene que llegar una al momento.

Si en algún momento se negó el permiso, se vuelve a prender en Ajustes del
iPhone → Notificaciones → Jobidai.

## Cuándo llegan

GitHub corre los workflows programados cuando puede: un recordatorio de las 9
puede llegar 9:10 o 9:30. El candado de `push_enviados` hace que, aunque la
corrida se atrase o se repita, salga uno solo por hora elegida. Vercel en el
plan gratis solo deja una tarea programada por día, por eso esto va por GitHub.
