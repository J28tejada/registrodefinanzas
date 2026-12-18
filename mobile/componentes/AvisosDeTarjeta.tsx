import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { CalendarClock, CircleCheck, Loader2, Scissors } from 'lucide-react-native';
import Texto from './Texto';
import { useFormatters } from './ContextoDeAjustes';
import { db } from '../lib/datos';
import { marcarPagoHecho } from '@compartido/db';
import { AvisoDeTarjeta, cuandoVence } from '@compartido/tarjetas';
import { useColores } from '../lib/colores';

/**
 * El cartel de "se te viene el corte" o "se te viene el pago".
 *
 * El gemelo de components/CardAlerts.tsx. Existe además del aviso por WhatsApp
 * porque el aviso puede no llegar: hay que tener el chat vinculado, y no todos
 * lo tienen. Acá se ve igual al abrir la app.
 *
 * El del pago dice solo la fecha, sin el monto, y trae "Marcar como pagada"
 * para los bancos que no avisan cuando reciben el pago. El porqué de las dos
 * cosas está en el gemelo de la web.
 */
export default function AvisosDeTarjeta({
  avisos, usuario,
}: {
  avisos: AvisoDeTarjeta[];
  usuario: string | undefined;
}) {
  const paleta = useColores();
  const fmt = useFormatters();
  // Los que se marcaron en esta visita, con lo que tenían antes para poder
  // deshacerlo. Al volver a cargar, la lista ya viene sin ellos.
  const [marcados, setMarcados] = useState<Map<string, string | null>>(new Map());
  const [enCurso, setEnCurso] = useState<string | null>(null);
  const [error, setError] = useState<{ clave: string; texto: string } | null>(null);

  if (avisos.length === 0) return null;

  /** Guarda `fecha` como el vencimiento pagado de la tarjeta (null = ninguno). */
  const guardar = async (clave: string, cardId: string, fecha: string | null) => {
    if (!usuario) return false;
    setEnCurso(clave);
    setError(null);
    try {
      const res = await marcarPagoHecho(db(usuario), cardId, fecha);
      if (!res.ok) { setError({ clave, texto: res.error }); return false; }
      return true;
    } catch (err) {
      setError({ clave, texto: err instanceof Error ? err.message : 'No se pudo marcar el pago' });
      return false;
    } finally {
      setEnCurso(null);
    }
  };

  const marcar = async (aviso: AvisoDeTarjeta, clave: string) => {
    if (await guardar(clave, aviso.card.id, aviso.date)) {
      setMarcados(m => new Map(m).set(clave, aviso.card.paid_due_date));
    }
  };

  const deshacer = async (aviso: AvisoDeTarjeta, clave: string) => {
    const anterior = marcados.get(clave) ?? null;
    if (await guardar(clave, aviso.card.id, anterior)) {
      setMarcados(m => { const n = new Map(m); n.delete(clave); return n; });
    }
  };

  return (
    <View className="gap-2">
      {avisos.map(aviso => {
        const clave = `${aviso.card.id}-${aviso.kind}`;
        const esPago = aviso.kind === 'due';
        const ocupado = enCurso === clave;
        const fallo = error?.clave === clave ? error.texto : '';

        // Recién marcado: queda un renglón callado con la salida, por si se
        // tocó sin querer.
        if (marcados.has(clave)) {
          return (
            <View
              key={clave}
              className="flex-row items-center gap-2.5 border rounded-xl px-4 py-3 bg-hundido border-linea"
            >
              <CircleCheck size={16} color={paleta.acento} />
              <View className="flex-1">
                <Texto className="text-sm text-tinta-2">
                  {`Marcaste como pagado el vencimiento del ${fmt.date(aviso.date)} de `}
                  <Texto className="text-sm font-medium text-tinta">{aviso.card.name}</Texto>
                  {'.'}
                </Texto>
                {fallo ? <Texto className="text-sm text-peligro mt-1">{fallo}</Texto> : null}
              </View>
              <Pressable
                onPress={() => deshacer(aviso, clave)}
                disabled={ocupado}
                className={`flex-row items-center gap-1.5 ${ocupado ? 'opacity-60' : ''}`}
              >
                {ocupado ? <Loader2 size={14} color={paleta.tinta} /> : null}
                <Texto className="text-xs font-medium text-tinta">Deshacer</Texto>
              </Pressable>
            </View>
          );
        }

        // El pago urge y el corte solo informa: dejar pasar una fecha de pago
        // cuesta plata, un corte no.
        const caja = esPago
          ? 'bg-aviso/10 border-aviso/30'
          : 'bg-hundido border-linea-fuerte';
        const color = esPago ? paleta.aviso : paleta.tinta;

        return (
          <View key={clave} className={`border rounded-xl px-4 py-3 ${caja}`}>
            <Link href={`/cards/${aviso.card.id}` as never} asChild>
              <Pressable className="flex-row items-start gap-2.5">
                <View className="mt-0.5">
                  {esPago ? <CalendarClock size={16} color={color} /> : <Scissors size={16} color={color} />}
                </View>
                <Texto className="text-sm flex-1" style={{ color }}>
                  {esPago ? (
                    <>
                      <Texto className="text-sm font-medium" style={{ color }}>{aviso.card.name}</Texto>
                      {` vence el ${fmt.date(aviso.date)} — ${cuandoVence(aviso.daysBefore)}.`}
                    </>
                  ) : (
                    <>
                      <Texto className="text-sm font-medium" style={{ color }}>{aviso.card.name}</Texto>
                      {` corta el ${fmt.date(aviso.date)} — ${cuandoVence(aviso.daysBefore)}. `}
                      {'Lo que compres después entra en el estado de cuenta siguiente.'}
                    </>
                  )}
                </Texto>
              </Pressable>
            </Link>

            {esPago ? (
              <View className="flex-row items-center justify-end gap-3 mt-2">
                {fallo ? <Texto className="text-xs text-peligro flex-1">{fallo}</Texto> : null}
                <Pressable
                  onPress={() => marcar(aviso, clave)}
                  disabled={ocupado || !usuario}
                  className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-lg border border-aviso/40 active:bg-aviso/10 ${
                    ocupado ? 'opacity-60' : ''
                  }`}
                >
                  {ocupado
                    ? <Loader2 size={14} color={paleta.aviso} />
                    : <CircleCheck size={14} color={paleta.aviso} />}
                  <Texto className="text-xs font-medium" style={{ color: paleta.aviso }}>
                    Marcar como pagada
                  </Texto>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}
