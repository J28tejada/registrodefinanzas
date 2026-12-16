-- Lo que tiene que cumplir la bandeja de avisos del correo (0025).
--
-- Datos inventados: el repo es público. Corre con `npm run migraciones`, como
-- el rol `authenticated` con un usuario "conectado": RLS aplica de verdad, que
-- es lo que protege los avisos cuando el teléfono los lee directo.

\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'carla@prueba.invalid'),
  ('00000000-0000-0000-0000-0000000000d1', 'dario@prueba.invalid');

insert into public.email_connections (user_id, email, access_token) values
  ('00000000-0000-0000-0000-0000000000c1', 'carla@prueba.invalid', 'x');

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false); end $$;

-- La revisión guarda dos avisos; el mismo correo otra vez no se repite.
insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, comercio, descripcion, match_key, ultimos4, recibido)
values
  ('00000000-0000-0000-0000-0000000000c1', 'g-1', 'popular', 'consumo', 125000, 'DOP', '2026-03-14', 'Super Luna', 'Super Luna', 'super luna', '4321', '2026-03-15T02:00:00Z'),
  ('00000000-0000-0000-0000-0000000000c1', 'g-2', 'qik', 'transferencia_recibida', 50000, 'DOP', '2026-03-14', 'Pedro S.', 'Transferencia de Pedro S.', 'de:pedro soto', '5555', '2026-03-15T03:00:00Z')
on conflict (user_id, gmail_id) do nothing;
insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, recibido)
values ('00000000-0000-0000-0000-0000000000c1', 'g-1', 'popular', 'consumo', 1, 'DOP', '2026-03-14', '2026-03-15T02:00:00Z')
on conflict (user_id, gmail_id) do nothing;
do $$ begin
  assert (select count(*) from public.email_movimientos) = 2, 'el mismo correo se guardó dos veces';
  assert (select centavos from public.email_movimientos where gmail_id = 'g-1') = 125000, 'el repetido pisó el monto';
  raise notice '✓ el mismo correo no se guarda dos veces';
end $$;

-- Un monto en cero o un tipo inventado no entran.
do $$ begin
  begin
    insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, recibido)
    values ('00000000-0000-0000-0000-0000000000c1', 'g-3', 'popular', 'consumo', 0, 'DOP', '2026-03-14', now());
    raise exception 'entró un monto en cero';
  exception when check_violation then null;
  end;
  begin
    insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, recibido)
    values ('00000000-0000-0000-0000-0000000000c1', 'g-4', 'popular', 'regalo', 10, 'DOP', '2026-03-14', now());
    raise exception 'entró un tipo inventado';
  exception when check_violation then null;
  end;
  raise notice '✓ un monto en cero o un tipo inventado no entran';
end $$;

-- Confirmar uno: el movimiento queda enlazado; borrarlo después no lo vuelve a ofrecer.
insert into public.transactions (id, user_id, ledger_id, type, scope, amount, category, description, date, source)
values ('30000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c1',
  (select id from public.ledgers where user_id = '00000000-0000-0000-0000-0000000000c1' limit 1),
  'expense', 'personal', 1250, 'Otros personal', 'Super Luna', '2026-03-14', 'ai');
update public.email_movimientos set estado = 'anotado', transaction_id = '30000000-0000-0000-0000-0000000000c1'
 where gmail_id = 'g-1' and estado = 'pendiente';
delete from public.transactions where id = '30000000-0000-0000-0000-0000000000c1';
do $$ begin
  assert (select estado from public.email_movimientos where gmail_id = 'g-1') = 'anotado', 'borrar el movimiento reabrió el aviso';
  assert (select transaction_id from public.email_movimientos where gmail_id = 'g-1') is null, 'el enlace quedó colgado';
  raise notice '✓ borrar el movimiento no vuelve a ofrecer el aviso';
end $$;

-- La revisión anota cuándo corrió.
update public.email_connections set ultimo_escaneo = now(), necesita_reconectar = false;
do $$ begin
  assert (select ultimo_escaneo from public.email_connections) is not null, 'no se anotó la revisión';
  raise notice '✓ la conexión guarda cuándo se revisó';
end $$;

-- Otra persona no ve ni toca los avisos de Carla.
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false); end $$;
do $$ begin
  assert (select count(*) from public.email_movimientos) = 0, 'Darío ve los avisos de Carla';
  update public.email_movimientos set estado = 'descartado';
  begin
    insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, recibido)
    values ('00000000-0000-0000-0000-0000000000c1', 'g-9', 'popular', 'consumo', 10, 'DOP', '2026-03-14', now());
    raise exception 'Darío guardó un aviso a nombre de Carla';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000c1', false); end $$;
do $$ begin
  assert (select estado from public.email_movimientos where gmail_id = 'g-2') = 'pendiente', 'Darío descartó un aviso de Carla';
  raise notice '✓ otra persona no ve, no toca y no agrega avisos ajenos';
end $$;

reset role;
\echo '✓ todo en orden'
