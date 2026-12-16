import { NextResponse } from 'next/server';
import { conSesion } from '@/lib/supabase/session';
import { revisarCorreo } from '@/lib/correos/escanear';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Revisar el correo ahora, con la sesión de la persona. Deja los avisos nuevos
 * por confirmar y dice cuántos: la lista se lee después, de la base.
 *
 * La usan la pantalla del correo y las dos apps al abrir, cuando la última
 * revisión es vieja. El teléfono pasa por acá porque leer Gmail pide la clave
 * de Google, que vive solo en el servidor.
 */
async function revisar() {
  return conSesion(async db => NextResponse.json(await revisarCorreo(db)));
}

export const POST = revisar;
export const GET = revisar;
