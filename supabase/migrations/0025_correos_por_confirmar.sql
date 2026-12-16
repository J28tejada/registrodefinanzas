-- Los avisos de los bancos leídos del correo, esperando que la persona los confirme.
-- Correlo después de 0024_estados_de_cuenta.sql.
--
-- Una tabla aparte y no movimientos con una marca de "borrador": lo que todavía
-- no se confirmó no tiene que aparecer en los totales, los presupuestos ni los
-- saldos de las tarjetas, y cada consulta de la app tendría que acordarse de
-- filtrarlo. Acá no hay nada que filtrar: hasta que la persona dice que sí,
-- no es un movimiento.
--
-- La clave es el id del correo en Gmail: revisar el correo dos veces, desde la
-- revisión de cada pocas horas y desde la pantalla a la vez, no repite nada.
-- Lo descartado se queda guardado justamente para eso: para no volver a ofrecerlo.

alter table public.email_connections
  add column if not exists ultimo_escaneo timestamptz,
  -- Google dejó de aceptar el permiso (se venció o se revocó): hasta reconectar
  -- no se revisa, y la pantalla lo dice en vez de quedarse callada.
  add column if not exists necesita_reconectar boolean not null default false;

create table if not exists public.email_movimientos (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  gmail_id       text not null check (length(gmail_id) between 1 and 64),
  banco          text not null check (banco ~ '^[a-z_]{2,20}$'),
  tipo           text not null check (tipo in ('consumo', 'retiro', 'deposito',
                   'transferencia_enviada', 'transferencia_recibida')),
  centavos       bigint not null check (centavos > 0),
  moneda         text not null check (moneda in ('DOP', 'USD')),
  -- Cuándo pasó, no cuándo llegó el correo.
  fecha          date not null,
  comercio       text not null default '' check (length(comercio) <= 60),
  descripcion    text not null default '' check (length(descripcion) <= 120),
  match_key      text not null default '' check (length(match_key) <= 60),
  ultimos4       text check (ultimos4 ~ '^[0-9]{4}$'),
  -- Parece plata entre cuentas propias: se sugiere no anotarla.
  propia         boolean not null default false,
  -- 'ia' = ninguna regla entendió el aviso y lo leyó la IA: se muestra para revisar el monto.
  leido_por      text not null default 'regla' check (leido_por in ('regla', 'ia')),
  estado         text not null default 'pendiente' check (estado in ('pendiente', 'anotado', 'descartado')),
  -- `set null`: si se borra el movimiento, el aviso sigue anotado y no vuelve a ofrecerse.
  transaction_id uuid references public.transactions (id) on delete set null,
  recibido       timestamptz not null,
  created_at     timestamptz not null default now(),
  constraint email_movimientos_una_vez unique (user_id, gmail_id)
);
create index if not exists email_movimientos_estado_idx on public.email_movimientos (user_id, estado, fecha desc);
create index if not exists email_movimientos_tx_idx on public.email_movimientos (transaction_id);

alter table public.email_movimientos enable row level security;
drop policy if exists "propios" on public.email_movimientos;
create policy "propios" on public.email_movimientos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

notify pgrst, 'reload schema';
