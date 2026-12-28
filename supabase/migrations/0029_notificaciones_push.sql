-- Las notificaciones push: a qué teléfonos mandarlas, a qué horas recordar y
-- un candado para no mandar dos veces lo mismo.
-- Correlo después de 0028_conector_mcp.sql. No depende de ninguna otra: si
-- falta alguna anterior, esta corre igual.
--
-- Una suscripción es lo que el navegador entrega al dar permiso: una dirección
-- del servicio de push (la de Apple en un iPhone) y dos claves para cifrar lo
-- que se manda. No sirve para leer nada de la persona: solo para escribirle.
-- Una por aparato; quien la activa en el iPhone y en la compu tiene dos.

create table if not exists public.push_suscripciones (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  endpoint     text not null check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh       text not null check (length(p256dh) between 20 and 200),
  auth         text not null check (length(auth) between 8 and 100),
  -- "iPhone", "Mac": para que la persona sepa cuál es cuál. Nada más del aparato.
  dispositivo  text not null default '' check (length(dispositivo) <= 60),
  created_at   timestamptz not null default now(),
  ultimo_envio timestamptz,
  -- Por persona y no global: un mismo navegador compartido por dos personas
  -- tiene la misma dirección, y con una clave global la segunda no podría
  -- guardar la suya (RLS no la deja tocar la fila de la otra).
  constraint push_suscripciones_una_vez unique (user_id, endpoint)
);

alter table public.push_suscripciones enable row level security;
drop policy if exists "propias" on public.push_suscripciones;
create policy "propias" on public.push_suscripciones for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Las horas en que se recuerda anotar, en la hora de la zona de la persona.
-- Sin fila valen las de por defecto: 9, 13, 18 y 21. Una lista vacía apaga
-- los recordatorios sin apagar el aviso del correo.
create table if not exists public.push_ajustes (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  horas      smallint[] not null default '{9,13,18,21}'
             check (cardinality(horas) <= 8 and horas <@ '{0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23}'::smallint[]),
  -- El aviso de cada revisión del correo, cuando trae algo nuevo.
  correo     boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.push_ajustes enable row level security;
drop policy if exists "propios" on public.push_ajustes;
create policy "propios" on public.push_ajustes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- El candado de los recordatorios: "rec:2026-12-28:13" se anota ANTES de
-- mandar. Si GitHub corre el workflow dos veces en la misma hora, la segunda
-- no consigue anotar y no manda nada. Lo toca solo el servidor: RLS prendida
-- y sin políticas.
create table if not exists public.push_enviados (
  user_id    uuid not null references auth.users (id) on delete cascade,
  clave      text not null check (length(clave) between 1 and 60),
  created_at timestamptz not null default now(),
  primary key (user_id, clave)
);

alter table public.push_enviados enable row level security;
revoke all on public.push_enviados from anon, authenticated;

notify pgrst, 'reload schema';
