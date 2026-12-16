import { NextResponse } from 'next/server';
import { getEstadoDelCorreo } from '@/lib/db';
import { conSesion } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

export async function GET() {
  return conSesion(async db => NextResponse.json(await getEstadoDelCorreo(db)));
}
