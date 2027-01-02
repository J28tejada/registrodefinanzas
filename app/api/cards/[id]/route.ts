import { NextRequest, NextResponse } from 'next/server';
import {
  deleteCard, getAllTransactions, getCardDetail, getCards, getSettings, mediosDeCuenta, updateCard,
} from '@/lib/db';
import { conSesion } from '@/lib/supabase/session';
import { hoyEnZona, limitesDelMes } from '@/lib/format';
import { Card, CardKind } from '@/lib/types';
import { leerCamposDeCiclo } from '../validacion';

export const dynamic = 'force-dynamic';

type Contexto = { params: Promise<{ id: string }> };

const TIPOS: CardKind[] = ['credit', 'debit', 'checking', 'savings', 'cash', 'transfer', 'other'];

/** El detalle de una tarjeta en un mes, con los movimientos que lo componen. */
export async function GET(req: NextRequest, { params }: Contexto) {
  const { id } = await params;
  return conSesion(async db => {
    try {
      const mes = req.nextUrl.searchParams.get('month');
      const settings = await getSettings(db);
      const referencia = /^\d{4}-\d{2}$/.test(mes ?? '') ? `${mes}-01` : hoyEnZona(settings.timezone);
      const { start, end } = limitesDelMes(referencia);

      const detail = await getCardDetail(db, id, start, end, hoyEnZona(settings.timezone));
      if (!detail) return NextResponse.json({ error: 'Ese medio de pago no existe.' }, { status: 404 });

      // En una cuenta de banco, también lo que se pagó con sus débitos.
      const transactions = await getAllTransactions(db, {
        card_ids: await mediosDeCuenta(db, detail.card), startDate: start, endDate: end,
      });

      // Los otros medios de pago, para decir de dónde salió la plata al
      // registrar un pago. Van acá y no en una llamada aparte: la pantalla los
      // necesita siempre y son cuatro filas.
      const todas = await getCards(db, true);
      const mediosDePago = todas
        .filter(c => c.id !== id && !c.archived)
        .map(c => ({ id: c.id, name: c.name }));
      // Para decir entre qué cuentas fue cada traspaso, también con las archivadas.
      const cuentas = todas.map(c => ({ id: c.id, name: c.name, last4: c.last4 }));

      return NextResponse.json({ month: start.slice(0, 7), detail, transactions, mediosDePago, cuentas });
    } catch (err) {
      return NextResponse.json({ error: mensaje(err) }, { status: 500 });
    }
  });
}

export async function PATCH(req: NextRequest, { params }: Contexto) {
  const { id } = await params;
  return conSesion(async db => {
    try {
      const b = await req.json().catch(() => ({}));
      const cambios: Partial<Omit<Card, 'id' | 'created_at'>> = {};

      if (b.name !== undefined) {
        const name = String(b.name).trim();
        if (!name) return NextResponse.json({ error: 'El nombre no puede quedar vacío.' }, { status: 400 });
        cambios.name = name;
      }
      if (b.kind !== undefined) {
        if (!TIPOS.includes(b.kind)) {
          return NextResponse.json({ error: 'Tipo de medio de pago inválido.' }, { status: 400 });
        }
        cambios.kind = b.kind;
      }
      if (b.last4 !== undefined) {
        const last4 = String(b.last4).replace(/\D/g, '').slice(-4);
        if (last4 && last4.length !== 4) {
          return NextResponse.json({ error: 'Los últimos dígitos tienen que ser cuatro.' }, { status: 400 });
        }
        cambios.last4 = last4;
      }
      if (b.issuer !== undefined) cambios.issuer = String(b.issuer).trim();
      if (b.color !== undefined) cambios.color = b.color;
      if (b.archived !== undefined) cambios.archived = Boolean(b.archived);

      const ciclo = leerCamposDeCiclo(b);
      if (!ciclo.ok) return NextResponse.json({ error: ciclo.error }, { status: 400 });
      Object.assign(cambios, ciclo.campos);

      if (Object.keys(cambios).length === 0) {
        return NextResponse.json({ error: 'No hay nada que cambiar.' }, { status: 400 });
      }

      const res = await updateCard(db, id, cambios);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
      return NextResponse.json(res.card);
    } catch (err) {
      return NextResponse.json({ error: mensaje(err) }, { status: 500 });
    }
  });
}

export async function DELETE(_req: NextRequest, { params }: Contexto) {
  const { id } = await params;
  return conSesion(async db => {
    try {
      const res = await deleteCard(db, id);
      if (!res.ok) return NextResponse.json({ error: res.error }, { status: 409 });
      return NextResponse.json({ ok: true });
    } catch (err) {
      return NextResponse.json({ error: mensaje(err) }, { status: 500 });
    }
  });
}

function mensaje(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
