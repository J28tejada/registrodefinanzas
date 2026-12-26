/**
 * `mcp_grants` (0028): los códigos de autorización y los tokens de renovación
 * del conector, hasheados. Solo la service role la toca; RLS está prendida y
 * sin políticas, así que ni el navegador ni el teléfono la pueden leer.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AlmacenDeConcesiones, Concesion, TipoDeConcesion } from './oauth';

/** El texto que se muestra si la tabla todavía no existe en la base. */
export const FALTA_LA_TABLA = 'Falta correr la migración 0028_conector_mcp.sql en Supabase.';

function fallar(contexto: string, error: { code?: string; message?: string }): never {
  // PGRST205 / 42P01: la tabla no existe. Vercel despliega antes de que se
  // corra la migración a mano; que el motivo se lea claro en el log.
  if (error.code === 'PGRST205' || error.code === '42P01') throw new Error(FALTA_LA_TABLA);
  throw new Error(`${contexto}: ${error.message ?? 'error desconocido'}`);
}

export function almacenEnSupabase(supabase: SupabaseClient): AlmacenDeConcesiones {
  return {
    async guardar(c: Concesion) {
      const { error } = await supabase.from('mcp_grants').insert(c);
      if (error) fallar('No se pudo guardar el permiso del conector', error);
      // Limpieza de paso: cada conexión nueva barre lo vencido. Lo usado y
      // vigente se queda, porque es lo que delata un token reusado.
      if (c.kind === 'code') {
        await supabase.from('mcp_grants').delete().lt('expires_at', new Date().toISOString());
      }
    },

    async consumir(kind: TipoDeConcesion, hash: string) {
      const ahora = new Date().toISOString();
      // Un solo UPDATE condicionado: si dos canjes del mismo código llegan a la
      // vez, solo uno encuentra `used_at` vacío.
      const { data, error } = await supabase
        .from('mcp_grants')
        .update({ used_at: ahora })
        .eq('kind', kind)
        .eq('token_hash', hash)
        .is('used_at', null)
        .gt('expires_at', ahora)
        .select('kind, token_hash, family, user_id, email, client_id, redirect_uri, code_challenge, scope, expires_at')
        .maybeSingle();
      if (error) fallar('No se pudo leer el permiso del conector', error);
      if (data) return { estado: 'ok' as const, fila: data as Concesion };

      const { data: previa, error: e2 } = await supabase
        .from('mcp_grants').select('family, used_at').eq('kind', kind).eq('token_hash', hash).maybeSingle();
      if (e2) fallar('No se pudo leer el permiso del conector', e2);
      if (previa?.used_at) return { estado: 'usada' as const, family: previa.family as string };
      return { estado: 'nada' as const };
    },

    async revocarFamilia(family: string) {
      const { error } = await supabase.from('mcp_grants').delete().eq('family', family);
      if (error) fallar('No se pudo cerrar la conexión del conector', error);
    },
  };
}
