import { NextRequest, NextResponse } from 'next/server';
import { exchangeCodeForTokens, getUserEmail } from '@/lib/gmail';
import { marcarEscaneoDelCorreo, saveEmailConnection } from '@/lib/db';
import { requireDb } from '@/lib/supabase/session';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const code = searchParams.get('code');
  const error = searchParams.get('error');

  // Sin la barra final: con ella, '/email' quedaba '//email'.
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin).replace(/\/+$/, '');

  if (error || !code) {
    return NextResponse.redirect(`${appUrl}/email?error=access_denied`);
  }

  // Qué paso falló, para el log: sin esto "Error al autenticar" no decía si
  // faltaba la sesión, si Google no aceptó el código o si no se pudo guardar.
  let paso = 'sesion';
  try {
    // La cuenta de Gmail queda atada al usuario que inició el flujo.
    const db = await requireDb();
    paso = 'codigo';
    const tokens = await exchangeCodeForTokens(code);
    paso = 'cuenta';
    const email = await getUserEmail(tokens.access_token!);
    paso = 'guardar';

    await saveEmailConnection(db, {
      email,
      access_token: tokens.access_token!,
      refresh_token: tokens.refresh_token ?? null,
      token_expiry: tokens.expiry_date ?? null,
    });
    // Reconectar es justamente lo que pedía el aviso de permiso vencido.
    await marcarEscaneoDelCorreo(db, { necesita_reconectar: false });

    return NextResponse.redirect(`${appUrl}/email?connected=1`);
  } catch (err) {
    // Solo el paso y el mensaje: nunca los tokens.
    console.error(`[correo] conectar falló en "${paso}":`, err instanceof Error ? err.message : String(err));
    return NextResponse.redirect(`${appUrl}/email?error=auth_failed`);
  }
}
