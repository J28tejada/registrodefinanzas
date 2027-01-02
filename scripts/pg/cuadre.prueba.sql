-- Lo que tiene que cumplir el cuadre (0030): que el saldo de cada cuenta salga
-- exacto de lo anotado, sin contar dos veces lo del día del saldo inicial, y
-- que un traspaso mueva las dos cuentas sin ser gasto ni ingreso.
--
-- Datos inventados: el repo es público. Corre con `npm run migraciones`, como
-- `authenticated` con un usuario "conectado": RLS aplica de verdad.

\set ON_ERROR_STOP 1
set client_min_messages = notice;
set timezone = 'UTC';

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'ana@prueba.invalid'),
  ('00000000-0000-0000-0000-0000000000b1', 'beto@prueba.invalid');
insert into public.user_settings (user_id, timezone) values
  ('00000000-0000-0000-0000-0000000000a1', 'America/Santo_Domingo')
  on conflict (user_id) do update set timezone = excluded.timezone;

insert into public.ledgers (id, user_id, name, type) values
  ('20000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a1', 'De Ana', 'personal'),
  ('20000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', 'Taller de Ana', 'business'),
  ('20000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', 'De Beto', 'personal');
insert into public.ledger_members (ledger_id, user_id, role)
select id, user_id, 'owner' from public.ledgers on conflict do nothing;

-- c1 corriente, d1 su débito, e1 efectivo, v1 crédito, d2 débito sin unir.
insert into public.cards (id, user_id, name, kind, opening_balance, opening_date, opening_time) values
  ('10000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000a1', 'Corriente inventada', 'checking', 10000, '2026-03-10', '10:00'),
  ('10000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a1', 'Efectivo', 'cash', 500, '2026-03-10', null),
  ('10000000-0000-0000-0000-00000000000f', '00000000-0000-0000-0000-0000000000a1', 'Visa inventada', 'credit', 2000, '2026-03-10', '10:00'),
  ('10000000-0000-0000-0000-0000000000b9', '00000000-0000-0000-0000-0000000000b1', 'La de Beto', 'savings', 70, '2026-03-01', null);
insert into public.cards (id, user_id, name, kind, account_id) values
  ('10000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1', 'Débito inventada', 'debit', '10000000-0000-0000-0000-0000000000c1'),
  ('10000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a1', 'Débito suelta', 'debit', null);

insert into public.transactions (id, user_id, ledger_id, type, scope, amount, category, description, date, hora, source, card_id, created_at) values
  -- El día del saldo inicial: uno antes de la hora, uno después y uno sin hora.
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 111, 'Alimentación', 'Antes de mirar el saldo', '2026-03-10', '09:30', 'email', '10000000-0000-0000-0000-0000000000d1', '2026-03-10 20:00Z'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 250.25, 'Alimentación', 'Después de mirarlo', '2026-03-10', '12:30', 'email', '10000000-0000-0000-0000-0000000000d1', '2026-03-10 20:00Z'),
  -- Sin hora y anotado ese mismo día a las 8 a. m. de acá (12:00 UTC): ya estaba adentro.
  ('30000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 99, 'Alimentación', 'Anotado a mano temprano', '2026-03-10', null, 'manual', '10000000-0000-0000-0000-0000000000c1', '2026-03-10 12:00Z'),
  -- Sin hora y anotado otro día: no se sabe, y cuenta.
  ('30000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 10, 'Alimentación', 'Anotado días después', '2026-03-10', null, 'manual', '10000000-0000-0000-0000-0000000000c1', '2026-03-12 12:00Z'),
  -- El mes: un cobro en OTRO libro mueve la misma cuenta.
  ('30000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a2', 'income', 'business', 3000, 'Ventas', 'Cliente', '2026-03-14', null, 'manual', '10000000-0000-0000-0000-0000000000c1', '2026-03-14 12:00Z'),
  ('30000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 700, 'Alimentación', 'Con la de crédito', '2026-03-15', '13:00', 'manual', '10000000-0000-0000-0000-00000000000f', '2026-03-15 18:00Z'),
  ('30000000-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 800, 'Por asignar', 'Retiro del cajero', '2026-03-16', '18:00', 'email', '10000000-0000-0000-0000-0000000000d1', '2026-03-16 23:00Z'),
  -- Una sin medio, y una de antes de empezar: ninguna mueve nada.
  ('30000000-0000-0000-0000-000000000008', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 45, 'Alimentación', 'Sin cuenta', '2026-03-16', null, 'manual', null, '2026-03-16 23:00Z'),
  ('30000000-0000-0000-0000-000000000009', '00000000-0000-0000-0000-0000000000a1', '20000000-0000-0000-0000-0000000000a1', 'expense', 'personal', 5000, 'Alimentación', 'De antes', '2026-03-01', null, 'manual', '10000000-0000-0000-0000-0000000000c1', '2026-03-01 23:00Z');

insert into public.email_movimientos (id, user_id, gmail_id, banco, tipo, centavos, moneda, fecha, estado, transaction_id, recibido) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'aviso-retiro', 'popular', 'retiro', 80000, 'DOP', '2026-03-16', 'anotado', '30000000-0000-0000-0000-000000000007', now()),
  ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 'aviso-otro', 'popular', 'retiro', 20000, 'DOP', '2026-03-18', 'pendiente', null, now());

set role authenticated;
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false); end $$;

do $$
declare
  ana constant uuid := '00000000-0000-0000-0000-0000000000a1';
  cte constant uuid := '10000000-0000-0000-0000-0000000000c1';
  deb constant uuid := '10000000-0000-0000-0000-0000000000d1';
  efe constant uuid := '10000000-0000-0000-0000-0000000000e1';
  visa constant uuid := '10000000-0000-0000-0000-00000000000f';
  suelta constant uuid := '10000000-0000-0000-0000-0000000000d2';
  beto constant uuid := '10000000-0000-0000-0000-0000000000b9';
  r record; j jsonb; pago uuid; tras uuid; gastos numeric; ingresos numeric;
begin
  -- 10.000 − 250,25 (débito) − 10 (sin hora) + 3.000 − 800 (retiro)
  assert (select saldo from public.saldos_de_cuentas(ana, array[cte], array[null]::date[], array[null]::time[])) = 11939.75,
    'el saldo de la corriente no suma su débito, los dos libros y solo lo de después del saldo inicial';
  raise notice '✓ la cuenta baja con su débito, desde la hora del saldo inicial';
  assert (select array_agg(descripcion) from public.movimientos_de_cuentas where account_id is null) = array['Sin cuenta'],
    'lo que no dice de qué cuenta es tiene que salir aparte, sin mover ninguna';
  raise notice '✓ lo que no tiene cuenta se ve, y no mueve nada';

  select * into r from public.saldos_de_cuentas(ana, array[cte, cte, cte, efe], array['2026-03-10','2026-03-10','2026-03-09', null]::date[], array['11:00', null, null, null]::time[]) where n = 1;
  assert r.saldo = 9990, 'a las 11 todavía no había pasado lo de las 12:30';
  assert (select saldo from public.saldos_de_cuentas(ana, array[cte, cte], array['2026-03-10','2026-03-10']::date[], array['11:00', null]::time[]) where n = 2) = 9739.75, 'al final del día sí';
  assert (select saldo from public.saldos_de_cuentas(ana, array[cte], array['2026-03-09']::date[], array[null]::time[])) is null, 'antes del saldo inicial no hay saldo que decir';
  raise notice '✓ el saldo a una hora y a una fecha';

  assert (select saldo from public.saldos_de_cuentas(ana, array[suelta], array[null]::date[], array[null]::time[])) is null, 'sin saldo inicial no se inventa uno';
  assert (select saldo from public.saldos_de_cuentas(ana, array[visa], array[null]::date[], array[null]::time[])) = 2700, 'en la de crédito, lo que se debe';
  assert (select count(*) from public.saldos_de_cuentas(ana, array[beto], array[null]::date[], array[null]::time[])) = 0, 'la cuenta de otro no contesta';
  raise notice '✓ crédito al revés, sin saldo inicial null, y la de otro no se ve';

  -- ── Un retiro que estaba como gasto se hace traspaso ──
  select coalesce(sum(amount) filter (where type = 'expense'), 0) into gastos from public.transactions;
  j := public.anotar_traspaso(ana, jsonb_build_object('from_card_id', deb, 'to_card_id', efe, 'amount', 800,
         'date', '2026-03-16', 'hora', '18:00', 'transaction_id', '30000000-0000-0000-0000-000000000007'));
  tras := (j->>'id')::uuid;
  assert j->>'clase' = 'traspaso', 'a efectivo es un traspaso';
  assert not exists (select 1 from public.transactions where id = '30000000-0000-0000-0000-000000000007'), 'el gasto que era el retiro tiene que irse';
  assert (select traspaso_id from public.email_movimientos where gmail_id = 'aviso-retiro') = tras, 'el aviso del banco sigue a su traspaso';
  assert (select saldo from public.saldos_de_cuentas(ana, array[cte], array[null]::date[], array[null]::time[])) = 11939.75, 'la cuenta no cambia: antes salía como gasto, ahora como traspaso';
  assert (select saldo from public.saldos_de_cuentas(ana, array[efe], array[null]::date[], array[null]::time[])) = 1300, 'y el efectivo sube';
  assert (select sum(amount) filter (where type = 'expense') from public.transactions) = gastos - 800, 'el traspaso no es gasto';
  raise notice '✓ convertir un retiro en traspaso mueve las dos cuentas';

  -- ── Corregirlo en su lugar ──
  j := public.anotar_traspaso(ana, jsonb_build_object('from_card_id', cte, 'to_card_id', efe, 'amount', 900,
         'date', '2026-03-17', 'clase', 'traspaso', 'id', tras));
  assert (j->>'id')::uuid = tras, 'corregir conserva el id';
  assert (select saldo from public.saldos_de_cuentas(ana, array[efe], array[null]::date[], array[null]::time[])) = 1400, 'y el monto nuevo';

  -- ── Era un pago a la tarjeta: cambia de tabla y se lleva su aviso ──
  j := public.anotar_traspaso(ana, jsonb_build_object('from_card_id', cte, 'to_card_id', visa, 'amount', 900,
         'date', '2026-03-17', 'clase', 'traspaso', 'id', tras));
  pago := (j->>'id')::uuid;
  assert j->>'clase' = 'pago' and not exists (select 1 from public.traspasos), 'a la de crédito es un pago';
  assert (select card_payment_id from public.email_movimientos where gmail_id = 'aviso-retiro') = pago, 'el aviso sigue al pago';
  assert (select saldo from public.saldos_de_cuentas(ana, array[visa], array[null]::date[], array[null]::time[])) = 1800, 'el pago baja la deuda';
  assert (select saldo from public.saldos_de_cuentas(ana, array[cte], array[null]::date[], array[null]::time[])) = 11839.75, 'y la cuenta de donde salió';
  raise notice '✓ un traspaso a la de crédito es un pago';

  -- ── card_balances dice lo mismo que el cuadre ──
  select * into r from public.card_balances(ana, array[visa], array['2026-03-31']::date[]);
  assert r.charged = 700 and r.paid = 900 and r.credited = 0 and r.cycle_charged = 0, 'el estado de cuenta no cierra';
  perform public.anotar_traspaso(ana, jsonb_build_object('from_card_id', visa, 'to_card_id', efe, 'amount', 300, 'date', '2026-03-20'));
  select * into r from public.card_balances(ana, array[visa], array['2026-03-18']::date[]);
  assert r.charged = 1000 and r.cycle_charged = 300, 'el avance de efectivo también se debe';
  raise notice '✓ el estado de la tarjeta y el cuadre dan lo mismo';

  -- ── Un aviso pendiente ──
  j := public.anotar_traspaso(ana, jsonb_build_object('from_card_id', deb, 'to_card_id', efe, 'amount', 200,
         'date', '2026-03-18', 'source', 'email', 'email_id', '40000000-0000-0000-0000-000000000002'));
  assert (select estado = 'anotado' and traspaso_id = (j->>'id')::uuid from public.email_movimientos where gmail_id = 'aviso-otro'), 'el aviso queda anotado';
  begin
    perform public.anotar_traspaso(ana, jsonb_build_object('from_card_id', deb, 'to_card_id', efe, 'amount', 200,
      'date', '2026-03-18', 'email_id', '40000000-0000-0000-0000-000000000002'));
    assert false, 'un aviso no se puede anotar dos veces';
  exception when raise_exception then assert sqlerrm = 'AVISO_YA_RESUELTO', sqlerrm; end;
  assert (select count(*) from public.traspasos where amount = 200) = 1, 'el segundo intento no puede dejar nada';
  raise notice '✓ un aviso se anota una sola vez';

  -- ── Lo que no se puede ──
  begin
    perform public.anotar_traspaso(ana, jsonb_build_object('from_card_id', deb, 'to_card_id', cte, 'amount', 1, 'date', '2026-03-18'));
    assert false, 'la débito y su cuenta son la misma plata';
  exception when raise_exception then assert sqlerrm = 'MISMA_CUENTA', sqlerrm; end;
  begin
    perform public.anotar_traspaso(ana, jsonb_build_object('from_card_id', cte, 'to_card_id', beto, 'amount', 1, 'date', '2026-03-18'));
    assert false, 'no se pasa plata a la cuenta de otro';
  exception when raise_exception then assert sqlerrm = 'CUENTA_INVALIDA', sqlerrm; end;
  begin
    perform public.anotar_traspaso('00000000-0000-0000-0000-0000000000b1', jsonb_build_object('from_card_id', cte, 'to_card_id', efe, 'amount', 1, 'date', '2026-03-18'));
    assert false, 'no se anota en nombre de otro';
  exception when raise_exception then assert sqlerrm = 'NO_AUTENTICADO', sqlerrm; end;
  begin
    insert into public.traspasos (user_id, from_card_id, to_card_id, amount, date) values (ana, cte, beto, 5, '2026-03-18');
    assert false, 'RLS tiene que frenar la cuenta de otro';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.saldos_reales (user_id, card_id, fecha, saldo) values (ana, beto, '2026-03-18', 5);
    assert false, 'RLS tiene que frenar el saldo de otro';
  exception when insufficient_privilege then null; end;
  begin
    update public.cards set account_id = id where id = deb;
    assert false, 'una débito no sale de sí misma';
  exception when check_violation then null; end;
  raise notice '✓ lo ajeno y lo que no mueve plata se rechaza';

  -- ── El saldo real: uno por día, mandarlo otra vez lo corrige ──
  insert into public.saldos_reales (user_id, card_id, fecha, hora, saldo) values (ana, cte, '2026-03-31', '08:50', 11000)
    on conflict (card_id, fecha) do update set saldo = excluded.saldo;
  insert into public.saldos_reales (user_id, card_id, fecha, hora, saldo) values (ana, cte, '2026-03-31', '08:55', 11600)
    on conflict (card_id, fecha) do update set saldo = excluded.saldo, hora = excluded.hora;
  assert (select count(*) = 1 and max(saldo) = 11600 from public.saldos_reales), 'el saldo de un día es uno';
  raise notice '✓ el saldo real de un día es uno solo';
end $$;

-- Beto no ve nada de Ana, tampoco por la vista.
do $$ begin perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000b1', false); end $$;
do $$ begin
  assert (select count(*) from public.movimientos_de_cuentas) = 0, 'la vista muestra lo de otro';
  assert (select count(*) from public.traspasos) = 0 and (select count(*) from public.saldos_reales) = 0, 'se ve lo de otro';
  assert (select count(*) from public.saldos_de_cuentas('00000000-0000-0000-0000-0000000000a1', array['10000000-0000-0000-0000-0000000000c1']::uuid[], array[null]::date[], array[null]::time[])) = 0, 'el saldo de otro no se contesta';
  raise notice '✓ nadie ve las cuentas de otro';
end $$;

-- Una zona horaria mal guardada no deja a nadie sin saldos.
reset role;
do $$ begin
  assert public.hora_de_anotado('2026-03-10 12:00Z', '2026-03-10', 'Marte/Olimpo') = '08:00', 'la zona rota tiene que caer a la de acá';
  assert public.hora_de_anotado('2026-03-11 12:00Z', '2026-03-10', null) is null, 'anotado otro día no dice la hora';
  raise notice '✓ la hora en que se anotó';
end $$;
