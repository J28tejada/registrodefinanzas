-- Lo que tiene que cumplir pasar movimientos entre cuentas (`pasarDeCuenta`,
-- en lib/db.ts). No tiene migración propia: son un UPDATE de `transactions`, y
-- lo que se prueba es que con las políticas y las funciones que ya hay alcance.
--
-- Datos inventados: el repo es público. Corre con `npm run migraciones`, como
-- `authenticated` con un usuario "conectado": RLS aplica de verdad, que es lo
-- único que separa las cuentas cuando el teléfono escribe directo.

\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'ana@prueba.invalid'),
  ('00000000-0000-0000-0000-0000000000b1', 'beto@prueba.invalid');

insert into public.ledgers (id, user_id, name, type) values
  ('20000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'De Ana', 'personal'),
  ('20000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', 'Taller de Ana', 'business'),
  ('20000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', 'De Beto', 'personal');
insert into public.ledger_members (ledger_id, user_id, role)
select id, user_id, 'owner' from public.ledgers on conflict do nothing;

insert into public.cards (id, user_id, name, kind) values
  ('10000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'Visa inventada', 'credit');

insert into public.transactions (id, user_id, ledger_id, type, scope, amount, category, description, date, hora, source, card_id) values
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 1200.50, 'Suscripciones', 'Programa', '2026-03-10', '08:15', 'ai', '10000000-0000-0000-0000-0000000000a1'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 300, 'Alimentación', 'Almuerzo', '2026-03-11', null, 'manual', null),
  ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'income', 'personal', 8000, 'Freelance', 'Cliente', '2026-03-12', null, 'manual', null),
  ('30000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000b1', '20000000-0000-0000-0000-0000000000b1', 'expense', 'personal', 50, 'Alimentación', 'De Beto', '2026-03-10', null, 'manual', null);

-- El aviso del correo que anotó el primero: tiene que seguir enlazado.
insert into public.email_movimientos (user_id, gmail_id, banco, tipo, centavos, moneda, fecha, estado, transaction_id, recibido) values
  ('00000000-0000-0000-0000-0000000000a1', 'aviso-1', 'popular', 'consumo', 120050, 'DOP', '2026-03-10', 'anotado', '30000000-0000-0000-0000-000000000001', now());

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false); end $$;

create temp table antes as
  select * from public.ledger_stats('00000000-0000-0000-0000-0000000000a1');
create temp table tarjeta_antes as
  select * from public.spent_by_card('00000000-0000-0000-0000-0000000000a1', '2026-03-01', '2026-03-31');

-- El pase, tal como lo arma lib/db.ts: un UPDATE por cada categoría que les toca.
update public.transactions
   set ledger_id = '20000000-0000-0000-0000-0000000000a2', scope = 'business', category = 'Equipo/Tecnología', subcategory = 'Software'
 where id in ('30000000-0000-0000-0000-000000000001');
update public.transactions
   set ledger_id = '20000000-0000-0000-0000-0000000000a2', scope = 'business', category = 'Servicios prestados', subcategory = null
 where id in ('30000000-0000-0000-0000-000000000003');

do $$
declare
  ana constant uuid := '00000000-0000-0000-0000-0000000000a1';
  personal constant uuid := '20000000-0000-0000-0000-0000000000a1';
  taller constant uuid := '20000000-0000-0000-0000-0000000000a2';
begin
  assert (select balance from public.ledger_stats(ana) where ledger_id = personal) = -300, 'el saldo de la cuenta de donde salen no cierra';
  assert (select balance from public.ledger_stats(ana) where ledger_id = taller) = 6799.50, 'el saldo de la cuenta a donde van no cierra';
  assert (select sum(balance) from public.ledger_stats(ana)) = (select sum(balance) from antes), 'entre las dos cuentas se perdió o apareció plata';
  assert (select sum(tx_count) from public.ledger_stats(ana)) = (select sum(tx_count) from antes), 'cambió la cantidad de movimientos';
  raise notice '✓ los saldos de las dos cuentas cierran';

  assert (select coalesce(sum(total), 0) from public.summary_by_category(ana, personal, '2026-03-01', '2026-03-31')) = 300, 'el mes de la cuenta de donde salen no cierra';
  assert (select total from public.summary_by_category(ana, taller, '2026-03-01', '2026-03-31') where type = 'expense') = 1200.50, 'los gastos del mes en la otra cuenta no cierran';
  assert (select total from public.summary_by_category(ana, taller, '2026-03-01', '2026-03-31') where type = 'income') = 8000, 'los ingresos del mes en la otra cuenta no cierran';
  raise notice '✓ los totales del mes de las dos cuentas cierran';

  assert not exists (select 1 from public.spent_by_category(ana, '2026-03-01', '2026-03-31') s where s.ledger_id = personal and s.category = 'Suscripciones'), 'sigue contando en el presupuesto de la cuenta de donde salió';
  assert (select spent_all from public.spent_by_category(ana, '2026-03-01', '2026-03-31') s where s.ledger_id = taller and s.category = 'Equipo/Tecnología') = 1200.50, 'no cuenta en el presupuesto de la otra cuenta';
  raise notice '✓ los presupuestos siguen al movimiento';

  assert not exists (
    (select * from tarjeta_antes except select * from public.spent_by_card(ana, '2026-03-01', '2026-03-31'))
    union all
    (select * from public.spent_by_card(ana, '2026-03-01', '2026-03-31') except select * from tarjeta_antes)), 'cambió lo gastado con la tarjeta';
  raise notice '✓ lo que se debe en la tarjeta no cambia';

  assert (select (date, hora, amount, type, source, description, card_id)::text from public.transactions where id = '30000000-0000-0000-0000-000000000001')
       = (select ('2026-03-10'::date, '08:15'::time, 1200.50::numeric(14,2), 'expense'::text, 'ai'::text, 'Programa'::text, '10000000-0000-0000-0000-0000000000a1'::uuid)::text), 'cambió algo más que la cuenta y la categoría';
  assert (select transaction_id from public.email_movimientos where gmail_id = 'aviso-1') = '30000000-0000-0000-0000-000000000001', 'el aviso del correo se desenlazó';
  raise notice '✓ fecha, hora, monto, tarjeta y aviso del correo quedan igual';
end $$;

-- A una cuenta ajena no, ni aunque se sepa su id.
do $$
declare n int;
begin
  begin
    update public.transactions set ledger_id = '20000000-0000-0000-0000-0000000000b1' where id = '30000000-0000-0000-0000-000000000002';
    raise exception 'se pudo mandar un movimiento a la cuenta de otra persona';
  exception when insufficient_privilege then null;
  end;
  update public.transactions set ledger_id = '20000000-0000-0000-0000-0000000000a1' where id = '30000000-0000-0000-0000-000000000004';
  get diagnostics n = row_count;
  assert n = 0, 'se pudo traer un movimiento de otra persona';
  raise notice '✓ solo entre las cuentas propias, en la base y no solo en la pantalla';
end $$;

-- La vuelta: cada uno a su cuenta con la categoría que tenía.
update public.transactions
   set ledger_id = '20000000-0000-0000-0000-0000000000a1', scope = 'personal', category = 'Suscripciones', subcategory = null
 where id in ('30000000-0000-0000-0000-000000000001') and ledger_id = '20000000-0000-0000-0000-0000000000a2';
update public.transactions
   set ledger_id = '20000000-0000-0000-0000-0000000000a1', scope = 'personal', category = 'Freelance', subcategory = null
 where id in ('30000000-0000-0000-0000-000000000003') and ledger_id = '20000000-0000-0000-0000-0000000000a2';
do $$ begin
  assert not exists (select * from antes except select * from public.ledger_stats('00000000-0000-0000-0000-0000000000a1')), 'al deshacer los saldos no vuelven a ser los de antes';
  raise notice '✓ deshacer deja los saldos como estaban';
end $$;

-- ─── La categoría que allá no existe, que se crea al pasar ───────────────────
-- Lo que hace lib/db.ts: la crea, después mueve, y al deshacer la saca si nadie
-- la usa. Acá se prueba que las políticas y el índice lo permitan y lo frenen.
do $$
declare
  ana constant uuid := '00000000-0000-0000-0000-0000000000a1';
  personal constant uuid := '20000000-0000-0000-0000-0000000000a1';
  taller constant uuid := '20000000-0000-0000-0000-0000000000a2';
  ajena constant uuid := '20000000-0000-0000-0000-0000000000b1';
  nueva uuid;
  saldo_personal numeric := (select balance from public.ledger_stats(ana) where ledger_id = personal);
  saldo_taller numeric := (select balance from public.ledger_stats(ana) where ledger_id = taller);
begin
  assert not exists (select 1 from public.categories where ledger_id = taller and name = 'Suscripciones'), 'la prueba ya no prueba nada: el negocio trae Suscripciones';
  insert into public.categories (user_id, ledger_id, name, type, icon, color)
    select ana, taller, name, type, icon, color from public.categories
     where ledger_id = personal and type = 'expense' and name = 'Suscripciones' and parent_id is null
    returning id into nueva;
  assert nueva is not null, 'no se pudo crear la categoría en la otra cuenta';
  insert into public.categories (user_id, ledger_id, name, type, parent_id) values (ana, taller, 'Software', 'expense', nueva);
  update public.transactions set ledger_id = taller, scope = 'business', category = 'Suscripciones', subcategory = 'Software'
   where id = '30000000-0000-0000-0000-000000000001';

  assert (select balance from public.ledger_stats(ana) where ledger_id = personal) = saldo_personal + 1200.50, 'el saldo de la cuenta de donde sale no cierra';
  assert (select balance from public.ledger_stats(ana) where ledger_id = taller) = saldo_taller - 1200.50, 'el saldo de la cuenta a donde va no cierra';
  assert (select total from public.summary_by_category(ana, taller, '2026-03-01', '2026-03-31') where category = 'Suscripciones') = 1200.50, 'la categoría creada no suma en el mes';
  raise notice '✓ con la categoría creada, los saldos y el mes cierran';

  begin
    insert into public.categories (user_id, ledger_id, name, type) values (ana, taller, 'Suscripciones', 'expense');
    raise exception 'se pudo crear dos veces la misma categoría';
  exception when unique_violation then null;
  end;
  begin
    insert into public.categories (user_id, ledger_id, name, type) values (ana, ajena, 'Suscripciones nuevas', 'expense');
    raise exception 'se pudo crear una categoría en la cuenta de otra persona';
  exception when insufficient_privilege then null;
  end;
  raise notice '✓ no se repite, y no se puede crear en una cuenta ajena';

  update public.transactions set ledger_id = personal, scope = 'personal', category = 'Suscripciones', subcategory = null
   where id = '30000000-0000-0000-0000-000000000001';
  delete from public.categories where parent_id = nueva;
  delete from public.categories where id = nueva;
  assert (select balance from public.ledger_stats(ana) where ledger_id = personal) = saldo_personal, 'al deshacer el saldo no vuelve';
  assert not exists (select 1 from public.categories where ledger_id = taller and name = 'Suscripciones'), 'la categoría creada no se fue';
  raise notice '✓ deshacer deja las dos cuentas como estaban';
end $$;

-- En una compartida la puede crear cualquiera de los que la usan, no solo el dueño.
reset role;
insert into public.ledger_members (ledger_id, user_id, role)
values ('20000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'member');
set role authenticated;
do $$
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
  insert into public.categories (user_id, ledger_id, name, type)
  values ('00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000b1', 'La creó Ana', 'expense');
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false);
  assert exists (select 1 from public.categories where name = 'La creó Ana'), 'el dueño no ve la que creó la otra persona';
  raise notice '✓ en una cuenta compartida la crea cualquiera de los dos y la ven los dos';
end $$;
