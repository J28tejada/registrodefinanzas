-- Lo que tiene que cumplir lo de las notificaciones push (0029).
--
-- Datos inventados: el repo es público. Corre con `npm run migraciones`, como
-- el rol `authenticated` con un usuario "conectado": RLS aplica de verdad, que
-- es lo que protege las horas cuando el teléfono las guarda directo.

\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'elena@prueba.invalid'),
  ('00000000-0000-0000-0000-0000000000f1', 'fabio@prueba.invalid');

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000e1', false); end $$;

-- Las horas por defecto, y una lista vacía sirve para apagar.
insert into public.push_ajustes (user_id) values ('00000000-0000-0000-0000-0000000000e1');
do $$ begin
  assert (select horas from public.push_ajustes) = '{9,13,18,21}'::smallint[], 'las horas por defecto no son 9, 13, 18 y 21';
  assert (select correo from public.push_ajustes), 'el aviso del correo no viene prendido';
  update public.push_ajustes set horas = '{}';
  assert cardinality((select horas from public.push_ajustes)) = 0, 'no se pudieron apagar los recordatorios';
  raise notice '✓ horas por defecto y apagado';
end $$;

-- Una hora que no existe no entra.
do $$ begin
  begin
    update public.push_ajustes set horas = '{9,24}';
    raise exception 'entró la hora 24';
  exception when check_violation then null;
  end;
  raise notice '✓ la hora 24 no entra';
end $$;

-- La misma suscripción dos veces queda una.
insert into public.push_suscripciones (user_id, endpoint, p256dh, auth, dispositivo) values
  ('00000000-0000-0000-0000-0000000000e1', 'https://push.prueba.invalid/abc', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', 'tBHItJI5svbpez7KI4CCXg', 'iPhone')
on conflict (user_id, endpoint) do nothing;
insert into public.push_suscripciones (user_id, endpoint, p256dh, auth) values
  ('00000000-0000-0000-0000-0000000000e1', 'https://push.prueba.invalid/abc', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', 'tBHItJI5svbpez7KI4CCXg')
on conflict (user_id, endpoint) do nothing;
do $$ begin
  assert (select count(*) from public.push_suscripciones) = 1, 'la misma suscripción se guardó dos veces';
  raise notice '✓ la misma suscripción no se repite';
end $$;

-- Una dirección que no es https no entra.
do $$ begin
  begin
    insert into public.push_suscripciones (user_id, endpoint, p256dh, auth) values
      ('00000000-0000-0000-0000-0000000000e1', 'http://push.prueba.invalid/x', 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U', 'tBHItJI5svbpez7KI4CCXg');
    raise exception 'entró una dirección sin https';
  exception when check_violation then null;
  end;
  raise notice '✓ solo direcciones https';
end $$;

-- Otra persona no ve ni toca nada de esto.
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000f1', false); end $$;
do $$ begin
  assert (select count(*) from public.push_suscripciones) = 0, 'se ven las suscripciones de otra persona';
  assert (select count(*) from public.push_ajustes) = 0, 'se ven las horas de otra persona';
  begin
    insert into public.push_ajustes (user_id) values ('00000000-0000-0000-0000-0000000000e1');
    raise exception 'se pudieron escribir las horas de otra persona';
  exception when insufficient_privilege or unique_violation then null;
  end;
  raise notice '✓ cada uno ve solo lo suyo';
end $$;

-- El candado no lo toca ni la propia persona.
do $$ begin
  begin
    perform 1 from public.push_enviados;
    raise exception 'el navegador puede leer el candado';
  exception when insufficient_privilege then null;
  end;
  raise notice '✓ el candado es solo del servidor';
end $$;

reset role;
