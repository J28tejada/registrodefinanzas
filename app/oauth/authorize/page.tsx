/**
 * La pantalla donde el dueño le da (o no) acceso a Claude.
 *
 * Solo web, sin gemela en el teléfono: el login de OAuth lo abre Claude en un
 * navegador, nunca adentro de la app. El middleware ya mandó al login a quien
 * llegue sin sesión, y lo trae de vuelta acá con el pedido entero.
 *
 * Muestra a dónde vuelve el código (claude.ai, o la compu propia para Claude
 * Code), como pide el estándar de MCP: es lo que deja ver un pedido raro.
 */
import { AlertCircle, Bot, Check, Wallet } from 'lucide-react';
import { createClient } from '@/lib/supabase/server';
import { leerConfig, esDueno, permisoDeConsentimiento, validarAutorizacion } from '@/lib/mcp/oauth';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';

export const dynamic = 'force-dynamic';

const PUEDE = [
  'Ver tus cuentas, saldos, categorías y medios de pago',
  'Buscar tus movimientos',
  'Anotar gastos e ingresos',
  'Cambiarle la categoría a un movimiento',
];

function Aviso({ texto }: { texto: string }) {
  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4">
      <div className="w-full max-w-sm flex items-start gap-2 text-peligro text-sm bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
        <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
        <span>{texto}</span>
      </div>
    </div>
  );
}

export default async function Autorizar({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const crudos = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(crudos)) if (typeof v === 'string') q.set(k, v);

  const h = await headers();
  const origen = `${h.get('x-forwarded-proto') ?? 'https'}://${h.get('host') ?? ''}`;
  const c = leerConfig(process.env, origen);
  if (!c.ok) return <Aviso texto={c.error} />;

  const v = await validarAutorizacion(c.config, q);
  if (!v.ok) {
    // El cliente y la vuelta ya se validaron: el error puede volver a Claude.
    if ('redirigir' in v) redirect(v.redirigir);
    return <Aviso texto={v.mostrar} />;
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return <Aviso texto="La sesión se cerró. Volvé a conectar desde Claude." />;
  if (!esDueno(c.config, user.email)) {
    return <Aviso texto={`La cuenta ${user.email ?? ''} no puede conectar Claude a Jobidai Wallet. Entrá con la cuenta del dueño.`} />;
  }

  const permiso = await permisoDeConsentimiento(c.config, user.id, v.pedido);
  const vuelta = new URL(v.pedido.redirectUri);
  const esLocal = vuelta.protocol === 'http:';

  return (
    <div className="min-h-[80vh] flex items-center justify-center px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-3">
          <div className="flex items-center justify-center gap-3">
            <div className="w-12 h-12 bg-primario rounded-lg flex items-center justify-center">
              <Wallet className="w-6 h-6 text-sobre-primario" />
            </div>
            <div className="w-12 h-12 bg-panel border border-t-borde-luz border-linea rounded-lg flex items-center justify-center">
              <Bot className="w-6 h-6 text-tinta" />
            </div>
          </div>
          <h1 className="text-xl font-semibold text-tinta">Conectar Claude a Jobidai Wallet</h1>
          <p className="text-sm text-tinta-2">
            {v.pedido.nombreDelCliente} quiere acceso a tus finanzas como <span className="text-tinta">{user.email}</span>.
          </p>
        </div>

        <div className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-5 sm:p-6 space-y-4">
          <p className="text-xs text-tinta-2">Va a poder:</p>
          <ul className="space-y-2">
            {PUEDE.map(p => (
              <li key={p} className="flex items-start gap-2 text-sm text-tinta">
                <Check className="w-4 h-4 mt-0.5 flex-shrink-0 text-acento" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-tinta-2">No puede borrar nada ni tocar tu configuración.</p>
          <p className="text-xs text-tinta-2">
            Vuelve a: <span className="text-tinta">{vuelta.host}</span>
            {esLocal && ' (un programa en esta compu, como Claude Code: dale acceso solo si lo abriste vos)'}
          </p>

          <form method="post" action="/api/oauth/authorize" className="space-y-2">
            <input type="hidden" name="permiso" value={permiso} />
            <button
              type="submit" name="decision" value="permitir"
              className="w-full py-3 bg-primario hover:bg-primario/85 text-sobre-primario rounded-lg text-sm font-medium transition-colors"
            >
              Permitir
            </button>
            <button
              type="submit" name="decision" value="rechazar"
              className="w-full py-3 bg-panel border border-t-borde-luz border-linea-fuerte hover:bg-presionado text-tinta rounded-lg text-sm font-medium transition-colors"
            >
              No, cancelar
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
