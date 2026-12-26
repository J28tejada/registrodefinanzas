-- Lo que tiene que cumplir la tabla del conector MCP (0028).
--
-- Datos inventados: el repo es público. Corre con `npm run migraciones`.
-- Lo que importa: desde la app (rol `authenticated`) no se lee ni se escribe
-- nada, ni las filas propias. Solo el servidor, con la service role.

\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'elena@prueba.invalid');

insert into public.mcp_grants (kind, token_hash, family, user_id, email, client_id, expires_at)
values ('refresh', repeat('a', 43), '00000000-0000-0000-0000-00000000f001',
        '00000000-0000-0000-0000-0000000000e1', 'elena@prueba.invalid', 'cliente', now() + interval '1 day');

-- El mismo hash dos veces no entra: es lo que hace que un token sea único.
do $$ begin
  begin
    insert into public.mcp_grants (kind, token_hash, family, user_id, email, client_id, expires_at)
    values ('refresh', repeat('a', 43), gen_random_uuid(),
            '00000000-0000-0000-0000-0000000000e1', 'elena@prueba.invalid', 'cliente', now());
    raise exception 'se guardó dos veces el mismo token';
  exception when unique_violation then null;
  end;
end $$;

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false); end $$;

-- Ni leer las propias.
do $$ begin
  begin
    perform 1 from public.mcp_grants;
    raise exception 'la app pudo leer mcp_grants';
  exception when insufficient_privilege then null;
  end;
end $$;

-- Ni escribir.
do $$ begin
  begin
    insert into public.mcp_grants (kind, token_hash, family, user_id, email, client_id, expires_at)
    values ('code', repeat('b', 43), gen_random_uuid(),
            '00000000-0000-0000-0000-0000000000e1', 'elena@prueba.invalid', 'cliente', now());
    raise exception 'la app pudo escribir en mcp_grants';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
