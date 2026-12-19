-- La hora en que pasó un movimiento, para lo que viene de los avisos del banco.
-- Correlo después de 0025_correos_por_confirmar.sql.
--
-- Una columna aparte y no cambiar `date` a timestamp: `date` es el día en que
-- cuenta el movimiento (totales, presupuestos, cortes de tarjeta), y pasarlo a
-- timestamp traería la zona horaria a cada una de esas cuentas. La hora es un
-- dato más, y puede faltar: lo anotado a mano hasta hoy no la tiene.
--
-- Hora dominicana, sin zona: la app es de acá y el aviso del banco ya la da así.
-- El código anota igual sin esta migración: solo se pierde la hora.

alter table public.transactions
  add column if not exists hora time;

alter table public.email_movimientos
  add column if not exists hora time;
