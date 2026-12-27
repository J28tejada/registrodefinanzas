-- El conector MCP: los permisos que la app le da a Claude para leer y anotar
-- movimientos a nombre del dueño (ver docs/conector-mcp.md).
-- Correlo después de 0027_pago_marcado.sql. No depende de ninguna otra: si
-- falta alguna anterior, esta corre igual.
--
-- Qué se guarda: los códigos de autorización (duran 5 minutos) y los tokens
-- de renovación (30 días), nunca en claro: solo su SHA-256. Quien lea la tabla
-- no puede usar nada de lo que hay adentro.
--
-- Por qué una tabla y no solo firmas: un código y una renovación se usan UNA
-- vez. Si llega uno ya usado es que se filtró, y `family` permite cortar de un
-- saque toda esa conexión. Eso no se puede hacer sin recordar qué se usó.
--
-- Solo la toca el servidor, con la service role. RLS prendida y sin una sola
-- política: el navegador y el teléfono, que entran como `authenticated`, no
-- ven ni una fila, ni siquiera las propias.

create table if not exists public.mcp_grants (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('code', 'refresh')),
  token_hash      text not null unique check (length(token_hash) between 40 and 64),
  -- Todo lo que salió de un mismo "Permitir": el código y cada renovación.
  family          uuid not null,
  user_id         uuid not null references auth.users (id) on delete cascade,
  -- El correo con el que se autorizó: se compara con MCP_OWNER_EMAILS en cada canje.
  email           text not null check (length(email) <= 320),
  client_id       text not null check (length(client_id) <= 4000),
  redirect_uri    text check (length(redirect_uri) <= 500),
  code_challenge  text check (length(code_challenge) <= 128),
  scope           text not null default '' check (length(scope) <= 100),
  expires_at      timestamptz not null,
  used_at         timestamptz,
  created_at      timestamptz not null default now()
);

create index if not exists mcp_grants_family_idx on public.mcp_grants (family);
create index if not exists mcp_grants_expires_idx on public.mcp_grants (expires_at);

alter table public.mcp_grants enable row level security;

-- Además de RLS, sin permisos: ni `select` le queda a quien entra desde la app.
revoke all on public.mcp_grants from anon, authenticated;

notify pgrst, 'reload schema';
