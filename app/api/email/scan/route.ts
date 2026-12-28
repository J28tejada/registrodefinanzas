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
  return conSesion(async db => {
    // La lista de lo que entró es para el aviso push del cron; la pantalla la
    // lee de la base, así que acá vuelven solo los números, como siempre.
    const { avisos: _avisos, ...numeros } = await revisarCorreo(db);
    return NextResponse.json(numeros);
  });
}

export const POST = revisar;
export const GET = revisar;
