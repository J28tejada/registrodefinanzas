-- El pago de la tarjeta, marcado a mano como hecho.
-- Correlo después de 0026_hora_de_los_movimientos.sql. No depende de ella: si
-- la 0026 todavía no está, esta corre igual después de la 0025.
--
-- Hay bancos que no mandan nada cuando reciben el pago: se paga desde su
-- propia app y ningún correo dice que entró. Sin eso, el aviso de "vence el
-- 20" se queda en pantalla hasta el 20 aunque ya se haya pagado el 15.
--
-- Una fecha y no un sí/no: lo que se marca es ESE vencimiento. Cuando pasa y
-- llega el del mes siguiente, la fecha ya no coincide y el aviso vuelve solo,
-- sin que haya que acordarse de desmarcar nada.
--
-- No registra un pago ni toca el saldo: eso sigue siendo "Registrar un pago",
-- en `card_payments`, con el monto que de verdad se pagó.

alter table public.cards
  add column if not exists paid_due_date date;

notify pgrst, 'reload schema';
