-- El cuadre: que cada cuenta de banco dé, al peso, lo mismo que dice el banco.
-- Correlo después de 0029_notificaciones_push.sql. Agrega columnas, tablas y
-- funciones: no cambia ni borra un solo movimiento de los que ya hay.
--
-- La idea es vieja y simple: si se sabe cuánto había en una cuenta un día y se
-- anota todo lo que entra y sale, cualquier otro día el saldo se puede calcular
-- y comparar con el del banco. Para eso faltaban cuatro cosas:
--
--   • un saldo inicial con su hora (la fecha sola cuenta dos veces lo de ese día);
--   • saber que la tarjeta de débito no tiene plata propia: gasta la de su cuenta;
--   • el traspaso, que es plata que cambia de cuenta sin ser gasto ni ingreso;
--   • un lugar donde guardar lo que dijo el banco cada vez que se miró.

-- ─── La cuenta ───────────────────────────────────────────────────────────────

alter table public.cards
  -- A qué hora se miró el saldo inicial. Null = el del comienzo del día, o sea
  -- que lo de ese día cuenta entero.
  add column if not exists opening_time time,
  -- La cuenta de la que gasta una tarjeta de débito.
  add column if not exists account_id uuid references public.cards (id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'cards_no_sale_de_si_misma') then
    alter table public.cards add constraint cards_no_sale_de_si_misma
      check (account_id is null or account_id <> id);
  end if;
end $$;
create index if not exists cards_account_idx on public.cards (account_id) where account_id is not null;

comment on column public.cards.opening_balance is 'Lo que ya se debía (crédito) o lo que había (banco y efectivo) al empezar a seguirla acá.';
comment on column public.cards.opening_time is 'Hora del saldo inicial. Null = comienzo del día.';
comment on column public.cards.account_id is 'En una de débito, la cuenta de banco de la que sale la plata.';

alter table public.card_payments
  add column if not exists hora time;

-- ─── Los traspasos ───────────────────────────────────────────────────────────
--
-- Plata que pasa de una cuenta propia a otra: el retiro del cajero que se hace
-- efectivo, el efectivo que se deposita, lo que se manda de un banco a otro. No
-- va en `transactions` porque no es gasto ni ingreso: ahí inflaría los dos.
--
-- El que termina en una tarjeta de crédito NO va acá: es un pago, y los pagos
-- ya viven en `card_payments`, de donde sale el estado de cuenta.

create table if not exists public.traspasos (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  from_card_id uuid not null references public.cards (id) on delete cascade,
  to_card_id   uuid not null references public.cards (id) on delete cascade,
  amount       numeric(14,2) not null check (amount > 0),
  date         date not null,
  hora         time,
  notes        text not null default '' check (length(notes) <= 200),
  source       text not null default 'manual' check (length(source) <= 20),
  created_at   timestamptz not null default now(),
  constraint traspasos_entre_dos check (from_card_id <> to_card_id)
);
create index if not exists traspasos_user_idx on public.traspasos (user_id, date desc);
create index if not exists traspasos_from_idx on public.traspasos (from_card_id);
create index if not exists traspasos_to_idx   on public.traspasos (to_card_id);

alter table public.traspasos enable row level security;
drop policy if exists "propios" on public.traspasos;
-- Además del dueño se mira que las dos cuentas sean suyas: la clave foránea
-- acepta cualquier id que exista, también el de otra persona.
create policy "propios" on public.traspasos for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.cards c where c.id = from_card_id and c.user_id = (select auth.uid()))
    and exists (select 1 from public.cards c where c.id = to_card_id   and c.user_id = (select auth.uid()))
  );

-- ─── Lo que dijo el banco ────────────────────────────────────────────────────

create table if not exists public.saldos_reales (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  card_id    uuid not null references public.cards (id) on delete cascade,
  fecha      date not null,
  hora       time,
  -- Lo que hay. En una de crédito, lo que se debe: por eso puede ser negativo
  -- (saldo a favor, o una corriente sobregirada).
  saldo      numeric(14,2) not null,
  -- Lo que daba la app al guardarlo. Es una foto: la diferencia de hoy se
  -- calcula de nuevo, porque después del cuadre se anota lo que faltaba.
  saldo_app  numeric(14,2),
  nota       text not null default '' check (length(nota) <= 200),
  created_at timestamptz not null default now(),
  -- Uno por cuenta y por día: volver a mandarlo corrige el anterior.
  constraint saldos_reales_uno_por_dia unique (card_id, fecha)
);
create index if not exists saldos_reales_user_idx on public.saldos_reales (user_id, fecha desc);

alter table public.saldos_reales enable row level security;
drop policy if exists "propios" on public.saldos_reales;
create policy "propios" on public.saldos_reales for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.cards c where c.id = card_id and c.user_id = (select auth.uid()))
  );

-- ─── Los avisos del banco ────────────────────────────────────────────────────

alter table public.email_movimientos
  -- En qué terminó un aviso que no era gasto ni ingreso. `set null`, igual que
  -- transaction_id: si se borra, el aviso sigue anotado y el cuadre lo señala.
  add column if not exists traspaso_id uuid references public.traspasos (id) on delete set null,
  add column if not exists card_payment_id uuid references public.card_payments (id) on delete set null,
  -- El impuesto y la comisión que cobró el banco por encima del monto. Null =
  -- el aviso no lo dijo, que no es lo mismo que cero.
  add column if not exists cargos_centavos bigint check (cargos_centavos is null or cargos_centavos >= 0);
create index if not exists email_movimientos_traspaso_idx on public.email_movimientos (traspaso_id);
create index if not exists email_movimientos_pago_idx on public.email_movimientos (card_payment_id);

-- ─── Todo lo que mueve cada cuenta ───────────────────────────────────────────

/**
 * La hora en que se anotó algo, si se anotó el mismo día en que pasó.
 *
 * Lo cargado a mano no trae hora. Pero si el saldo se miró a las 10 y el gasto
 * se anotó a las 8 de ese día, es seguro que ya estaba adentro del saldo. Si se
 * anotó otro día no dice nada, y devuelve null.
 *
 * Una zona mal escrita no puede dejar a nadie sin saldos: cae a la de acá.
 */
create or replace function public.hora_de_anotado(p_creado timestamptz, p_fecha date, p_zona text)
returns time language plpgsql stable set search_path = public as $$
declare v_local timestamp;
begin
  begin
    v_local := p_creado at time zone coalesce(nullif(p_zona, ''), 'America/Santo_Domingo');
  exception when others then
    v_local := p_creado at time zone 'America/Santo_Domingo';
  end;
  return case when v_local::date = p_fecha then v_local::time end;
end $$;

/**
 * Una fila por cada vez que una cuenta subió o bajó, venga de donde venga.
 *
 * `account_id` es la cuenta que se mueve: en una de débito unida, su cuenta de
 * banco. `card_id` es el medio que se usó, para poder decir "con la débito".
 * Con `account_id` null van los gastos e ingresos que no dicen de qué cuenta
 * son: no mueven ningún saldo, y por eso mismo son lo primero que se mira
 * cuando una cuenta no da.
 *
 * `security_invoker`: RLS de cada tabla aplica a quien pregunta. Sin eso una
 * vista corre como su dueño y mostraría lo de todos.
 */
create or replace view public.movimientos_de_cuentas with (security_invoker = true) as
  with crudos as (
    select t.user_id, t.card_id, 'movimiento'::text as clase, t.id as ref_id,
           t.date as fecha, t.hora, (t.type = 'income') as entra, t.amount::numeric as monto,
           t.description as descripcion, t.category as categoria, t.ledger_id, t.created_at
      from public.transactions t
    union all
    select x.user_id, x.to_card_id, 'traspaso', x.id, x.date, x.hora, true, x.amount::numeric,
           x.notes, null, null, x.created_at
      from public.traspasos x
    union all
    select x.user_id, x.from_card_id, 'traspaso', x.id, x.date, x.hora, false, x.amount::numeric,
           x.notes, null, null, x.created_at
      from public.traspasos x
    union all
    -- El pago baja lo que se debe en la tarjeta y, si se sabe de dónde salió,
    -- baja también esa cuenta.
    select p.user_id, p.card_id, 'pago', p.id, p.date, p.hora, true, p.amount::numeric,
           p.notes, null, null, p.created_at
      from public.card_payments p
    union all
    select p.user_id, p.source_card_id, 'pago', p.id, p.date, p.hora, false, p.amount::numeric,
           p.notes, null, null, p.created_at
      from public.card_payments p where p.source_card_id is not null
  )
  select k.user_id,
         case when c.kind = 'debit' then coalesce(c.account_id, c.id) else c.id end as account_id,
         k.card_id, k.clase, k.ref_id, k.fecha,
         coalesce(k.hora, public.hora_de_anotado(k.created_at, k.fecha, s.timezone)) as hora,
         (k.hora is not null) as hora_cierta,
         k.entra, k.monto, k.descripcion, k.categoria, k.ledger_id, k.created_at
    from crudos k
    left join public.cards c on c.id = k.card_id and c.user_id = k.user_id
    left join public.user_settings s on s.user_id = k.user_id
   -- Con una tarjeta que no es suya no hay cuenta suya que se mueva.
   where k.card_id is null or c.id is not null;

/**
 * Cuánto tenía que haber en cada cuenta en cada momento pedido.
 *
 * Los tres arreglos van en paralelo; `n` es la posición, para poder pedir la
 * misma cuenta en varias fechas de una sola vez (el historial). Fecha null =
 * hasta ahora; hora null = hasta el final de ese día.
 *
 * Lo del día del saldo inicial cuenta solo si pasó después de la hora en que se
 * miró. Lo que no tiene hora cuenta: de las dos equivocaciones es la que se ve,
 * y la pantalla lo señala.
 *
 * `saldo` null = a esa cuenta le falta el saldo inicial, o se pregunta por un
 * día de antes. Filtra por `p_user` a mano, como el resto: el cron y el chat
 * entran con la llave de servicio, que saltea RLS.
 */
create or replace function public.saldos_de_cuentas(
  p_user uuid, p_cards uuid[], p_fechas date[], p_horas time[]
)
returns table (n int, card_id uuid, saldo numeric, entro numeric, salio numeric, cuantos int)
language sql stable set search_path = public as $$
  with pedido as (
    select z.n::int as n, c.id, c.kind, c.opening_balance, c.opening_date, c.opening_time, z.fecha, z.hora
      from unnest(p_cards, p_fechas, p_horas) with ordinality as z(card_id, fecha, hora, n)
      join public.cards c on c.id = z.card_id and c.user_id = p_user
  ),
  movs as materialized (
    select m.account_id, m.fecha, m.hora, m.entra, m.monto
      from public.movimientos_de_cuentas m where m.user_id = p_user
  ),
  sumas as (
    select p.n,
           coalesce(sum(m.monto) filter (where m.entra), 0)     as entro,
           coalesce(sum(m.monto) filter (where not m.entra), 0) as salio,
           count(m.monto)::int as cuantos
      from pedido p
      left join movs m
        on m.account_id = p.id
       and (m.fecha > p.opening_date
            or (m.fecha = p.opening_date
                and (p.opening_time is null or m.hora is null or m.hora > p.opening_time)))
       and (p.fecha is null
            or m.fecha < p.fecha
            or (m.fecha = p.fecha and (p.hora is null or m.hora is null or m.hora <= p.hora)))
     group by p.n
  )
  select p.n, p.id,
         case when p.opening_date is null or p.fecha < p.opening_date then null
              when p.kind = 'credit' then p.opening_balance + s.salio - s.entro
              else p.opening_balance + s.entro - s.salio end,
         s.entro, s.salio, s.cuantos
    from pedido p join sumas s on s.n = p.n
   order by p.n
$$;

/**
 * El saldo de las de crédito (0020), ahora desde la misma vista que el cuadre:
 * las dos pantallas no pueden decir deudas distintas.
 *
 * Lo que cambia: respeta la hora del saldo inicial, y un avance de efectivo
 * —un traspaso que sale de la tarjeta— cuenta como algo que se debe.
 */
create or replace function public.card_balances(
  p_user uuid, p_cards uuid[], p_cuts date[]
)
returns table (
  card_id       uuid,
  charged       numeric,
  credited      numeric,
  paid          numeric,
  cycle_charged numeric
)
language sql stable as $$
  with pedido as (
    select z.card_id, z.cut,
           -- Antes del saldo inicial no se mira nada: eso ya está adentro.
           coalesce(c.opening_date, '-infinity'::date) as arranque, c.opening_time
      from unnest(p_cards, p_cuts) as z(card_id, cut)
      join public.cards c on c.id = z.card_id and c.user_id = p_user
  ),
  movs as materialized (
    select m.card_id, m.clase, m.fecha, m.hora, m.entra, m.monto
      from public.movimientos_de_cuentas m where m.user_id = p_user
  )
  select p.card_id,
         coalesce(sum(m.monto) filter (where not m.entra), 0)::numeric,
         -- Un ingreso cargado a la tarjeta es plata que volvió a ella —una
         -- devolución, un reembolso— y baja lo que se debe.
         coalesce(sum(m.monto) filter (where m.entra and m.clase = 'movimiento'), 0)::numeric,
         coalesce(sum(m.monto) filter (where m.entra and m.clase <> 'movimiento'), 0)::numeric,
         coalesce(sum(m.monto) filter (where not m.entra and m.fecha > p.cut), 0)::numeric
    from pedido p
    left join movs m
      on m.card_id = p.card_id
     and (m.fecha > p.arranque
          or (m.fecha = p.arranque
              and (p.opening_time is null or m.hora is null or m.hora > p.opening_time)))
   group by p.card_id
$$;

/**
 * Anota (o corrige) un traspaso, todo o nada.
 *
 * Es una función y no tres escrituras desde la app por lo que puede pasar en el
 * medio: convertir en traspaso un retiro que estaba como gasto es borrar uno y
 * crear el otro, y si se corta a la mitad la plata desaparece o se duplica.
 *
 * `p` lleva from_card_id, to_card_id, amount, date, y si hace falta hora, notes
 * y source. Además, a lo sumo uno de:
 *   • transaction_id: el gasto o ingreso que en realidad era un traspaso. Se
 *     borra, y el aviso del banco que lo había anotado queda apuntando acá.
 *   • clase + id ('traspaso' | 'pago'): el que se está corrigiendo.
 * Y email_id: el aviso pendiente que lo origina, que queda anotado.
 *
 * Termine donde termine lo decide la cuenta de destino: en una de crédito es un
 * pago y va a card_payments; en cualquier otra, a traspasos.
 */
create or replace function public.anotar_traspaso(p_user uuid, p jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_desde public.cards%rowtype;
  v_hasta public.cards%rowtype;
  v_monto numeric(14,2) := (p->>'amount')::numeric;
  v_fecha date := (p->>'date')::date;
  v_hora  time := nullif(p->>'hora', '')::time;
  v_notas text := left(btrim(coalesce(p->>'notes', '')), 200);
  v_source text := left(coalesce(nullif(p->>'source', ''), 'manual'), 20);
  v_tx     uuid := nullif(p->>'transaction_id', '')::uuid;
  v_previo uuid := nullif(p->>'id', '')::uuid;
  v_previa text := nullif(p->>'clase', '');
  v_email  uuid := nullif(p->>'email_id', '')::uuid;
  v_clase  text;
  v_id     uuid;
begin
  -- Con alguien conectado, solo lo suyo. Sin nadie es la llave de servicio (el
  -- cron, el chat): un anónimo no pasa de acá porque RLS no le deja ver cuentas.
  if auth.uid() is not null and auth.uid() <> p_user then raise exception 'NO_AUTENTICADO'; end if;
  if v_monto is null or v_monto <= 0 or v_fecha is null then raise exception 'DATOS_INVALIDOS'; end if;

  select * into v_desde from public.cards where id = nullif(p->>'from_card_id', '')::uuid and user_id = p_user;
  if not found then raise exception 'CUENTA_INVALIDA'; end if;
  select * into v_hasta from public.cards where id = nullif(p->>'to_card_id', '')::uuid and user_id = p_user;
  if not found then raise exception 'CUENTA_INVALIDA'; end if;
  -- La débito y su cuenta son la misma plata: pasar de una a otra no mueve nada.
  if (case when v_desde.kind = 'debit' then coalesce(v_desde.account_id, v_desde.id) else v_desde.id end)
   = (case when v_hasta.kind = 'debit' then coalesce(v_hasta.account_id, v_hasta.id) else v_hasta.id end) then
    raise exception 'MISMA_CUENTA';
  end if;
  v_clase := case when v_hasta.kind = 'credit' then 'pago' else 'traspaso' end;

  -- Corregir uno de la misma clase lo cambia en su lugar: conserva su id, y con
  -- él lo que apunta (el aviso del banco, la línea del estado de cuenta).
  if v_previo is not null and v_previa = v_clase then
    if v_clase = 'pago' then
      update public.card_payments
         set card_id = v_hasta.id, source_card_id = v_desde.id, amount = v_monto,
             date = v_fecha, hora = v_hora, notes = v_notas
       where id = v_previo and user_id = p_user returning id into v_id;
    else
      update public.traspasos
         set from_card_id = v_desde.id, to_card_id = v_hasta.id, amount = v_monto,
             date = v_fecha, hora = v_hora, notes = v_notas
       where id = v_previo and user_id = p_user returning id into v_id;
    end if;
    if v_id is null then raise exception 'NO_EXISTE'; end if;
    return jsonb_build_object('clase', v_clase, 'id', v_id);
  end if;

  if v_clase = 'pago' then
    insert into public.card_payments (card_id, user_id, amount, date, hora, source_card_id, notes)
    values (v_hasta.id, p_user, v_monto, v_fecha, v_hora, v_desde.id, v_notas) returning id into v_id;
  else
    insert into public.traspasos (user_id, from_card_id, to_card_id, amount, date, hora, notes, source)
    values (p_user, v_desde.id, v_hasta.id, v_monto, v_fecha, v_hora, v_notas, v_source) returning id into v_id;
  end if;

  if v_tx is not null then
    -- Solo lo propio: en una cuenta compartida, lo de otro no es de mis cuentas.
    perform 1 from public.transactions where id = v_tx and user_id = p_user for update;
    if not found then raise exception 'NO_EXISTE'; end if;
    update public.email_movimientos
       set transaction_id = null,
           traspaso_id = case when v_clase = 'traspaso' then v_id end,
           card_payment_id = case when v_clase = 'pago' then v_id end
     where transaction_id = v_tx and user_id = p_user;
    delete from public.transactions where id = v_tx and user_id = p_user;
  elsif v_previo is not null then
    update public.email_movimientos
       set traspaso_id = case when v_clase = 'traspaso' then v_id end,
           card_payment_id = case when v_clase = 'pago' then v_id end
     where user_id = p_user
       and ((v_previa = 'traspaso' and traspaso_id = v_previo) or (v_previa = 'pago' and card_payment_id = v_previo));
    if v_previa = 'traspaso' then
      delete from public.traspasos where id = v_previo and user_id = p_user;
    elsif v_previa = 'pago' then
      delete from public.card_payments where id = v_previo and user_id = p_user;
    else
      raise exception 'DATOS_INVALIDOS';
    end if;
    if not found then raise exception 'NO_EXISTE'; end if;
  end if;

  if v_email is not null then
    -- Solo si sigue pendiente: el cron y la persona pueden llegar a la vez, y
    -- el segundo tiene que irse sin dejar nada anotado.
    update public.email_movimientos
       set estado = 'anotado',
           traspaso_id = case when v_clase = 'traspaso' then v_id end,
           card_payment_id = case when v_clase = 'pago' then v_id end
     where id = v_email and user_id = p_user and estado = 'pendiente';
    if not found then raise exception 'AVISO_YA_RESUELTO'; end if;
  end if;

  return jsonb_build_object('clase', v_clase, 'id', v_id);
end $$;

notify pgrst, 'reload schema';
