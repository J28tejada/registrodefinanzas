import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import {
  AlertCircle, ChevronLeft, ChevronRight, CreditCard, FileUp, Plus, Scale,
} from 'lucide-react-native';
import Texto from '../../componentes/Texto';
import Pantalla from '../../componentes/Pantalla';
import AvisosDeTarjeta from '../../componentes/AvisosDeTarjeta';
import FormularioDeTarjeta from '../../componentes/FormularioDeTarjeta';
import { budgetTone } from '../../componentes/BarraDePresupuesto';
import { useCuenta } from '../../componentes/ContextoDeCuenta';
import { useSesion } from '../../componentes/ContextoDeSesion';
import { useFormatters } from '../../componentes/ContextoDeAjustes';
import { db } from '../../lib/datos';
import { getCardsWithUsage } from '@compartido/db';
import { limitesDelMes } from '@compartido/format';
import { avisosDeTarjetas } from '@compartido/tarjetas';
import { resumenDeDiasParaPagar } from '@compartido/linea-de-tiempo';
import { ENTRADAS } from '@compartido/extractos/textos-plan';
import { CARD_GROUPS, CARD_KIND_LABEL, CardWithUsage, LEDGER_COLOR_MAP, llevaSaldo } from '@compartido/types';
import { useColores } from '../../lib/colores';
import { controlDeCarga } from '@compartido/carga';
import { CUADRE } from '@compartido/cuadre-textos';

/** El gemelo de app/cards/page.tsx. */
export default function Billetera() {
  const paleta = useColores();
  const fmt = useFormatters();
  const { transactionVersion } = useCuenta();
  const { session } = useSesion();
  const usuario = session?.user?.id;

  const [mes, setMes] = useState<string>(() => fmt.today().slice(0, 7));
  const [cards, setCards] = useState<CardWithUsage[]>([]);
  const [verArchivadas, setVerArchivadas] = useState(false);
  const [creando, setCreando] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [pedirCarga] = useState(() => controlDeCarga(setCargando));
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    if (!usuario) return;
    const carga = pedirCarga(`${usuario}|${mes}|${verArchivadas}`);
    let ok = false;
    setError('');
    try {
      const { start, end } = limitesDelMes(`${mes}-01`);
      // El saldo es el de hoy aunque se esté mirando un mes viejo: navegar a
      // marzo no cambia cuánto se debe ahora.
      const medios = await getCardsWithUsage(db(usuario), start, end, verArchivadas, fmt.today());
      if (!carga.vigente()) return;
      setCards(medios);
      ok = true;
    } catch (err) {
      if (!carga.vigente()) return;
      setError(err instanceof Error ? err.message : 'No se pudo cargar la billetera');
    } finally {
      carga.terminar(ok);
    }
  }, [usuario, mes, verArchivadas, fmt, pedirCarga]);

  useEffect(() => { cargar(); }, [cargar, transactionVersion]);

  const moverMes = (delta: number) => {
    const [a, m] = mes.split('-').map(Number);
    const d = new Date(Date.UTC(a, m - 1 + delta, 1));
    setMes(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  };

  // El saldo y las fechas ya vienen calculados; acá solo se filtra qué vence.
  const avisos = avisosDeTarjetas(
    cards, new Map(cards.filter(c => c.balance).map(c => [c.id, c.balance!])),
  );

  const total = cards.reduce((s, c) => s + c.gastoDelMes, 0);
  const activas = cards.filter(c => !c.archived);
  // La que más pesa en el mes: es la respuesta a "¿con qué estoy gastando?".
  const lider = cards.reduce<CardWithUsage | null>(
    (mayor, c) => (c.gastoDelMes > (mayor?.gastoDelMes ?? 0) ? c : mayor), null,
  );

  return (
    <Pantalla className="gap-6">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Texto className="text-xl font-semibold text-tinta">Billetera</Texto>
          <Texto className="text-tinta-2 text-sm">
            Tus tarjetas, cuentas y efectivo, con cuánto va por cada uno
          </Texto>
        </View>
        {/* Los dos del mismo alto aunque uno lleve borde: items-stretch. */}
        <View className="flex-row items-stretch gap-2">
          {/* Secundario, de vidrio: importar es de una vez al mes, "Nueva" es
              lo que se viene a hacer acá. Solo el ícono, igual que "Nueva", y
              el nombre entero para quien no lo ve. 11px y no 12: con el borde
              mide lo mismo que "Nueva", que no lo tiene. */}
          <Link href="/cuadre" asChild>
            <Pressable
              accessibilityLabel={CUADRE.titulo}
              className="px-[11px] py-2 bg-panel border border-t-borde-luz border-linea-fuerte active:bg-presionado rounded-lg flex-row items-center gap-1.5"
            >
              <Scale size={16} color={paleta.tinta} />
            </Pressable>
          </Link>
          <Link href="/cards/importar" asChild>
            <Pressable
              accessibilityLabel={ENTRADAS.botonCompleto}
              className="px-[11px] py-2 bg-panel border border-t-borde-luz border-linea-fuerte active:bg-presionado rounded-lg flex-row items-center gap-1.5"
            >
              <FileUp size={16} color={paleta.tinta} />
            </Pressable>
          </Link>
          <Pressable
            onPress={() => setCreando(v => !v)}
            accessibilityLabel="Nuevo medio de pago"
            className="px-3 py-2 bg-primario active:bg-primario/85 rounded-lg flex-row items-center gap-1.5"
          >
            <Plus size={16} color={paleta.sobrePrimario} />
          </Pressable>
        </View>
      </View>

      <View className="flex-row items-center justify-center gap-1">
        <Pressable onPress={() => moverMes(-1)} className="p-1">
          <ChevronLeft size={16} color={paleta.tinta2} />
        </Pressable>
        <Texto className="text-sm text-tinta text-center" style={{ minWidth: 140 }}>
          {fmt.monthLabel(`${mes}-01`)}
        </Texto>
        <Pressable onPress={() => moverMes(1)} className="p-1">
          <ChevronRight size={16} color={paleta.tinta2} />
        </Pressable>
      </View>

      {error ? (
        <View className="flex-row items-start gap-2 bg-peligro/10 border border-peligro/20 rounded-xl px-4 py-3">
          <View className="mt-0.5"><AlertCircle size={16} color={paleta.peligro} /></View>
          <Texto className="text-peligro text-sm flex-1">{error}</Texto>
        </View>
      ) : null}

      <AvisosDeTarjeta avisos={avisos} usuario={usuario} />

      {creando && usuario ? (
        <FormularioDeTarjeta
          usuario={usuario}
          onListo={async () => { setCreando(false); await cargar(); }}
          onCancelar={() => setCreando(false)}
        />
      ) : null}

      {cards.length > 0 ? (
        // Dos columnas en el teléfono: con tres, "RD$2,250.00" no entra en su
        // tercio y el número —que es a lo que se viene— sale cortado.
        <View className="bg-panel border border-t-borde-luz border-linea rounded-2xl p-4 gap-3">
          <View className="flex-row gap-3">
            <View className="flex-1">
              <Texto className="text-2xs text-tinta-2">Gastado</Texto>
              <Texto className="text-lg font-semibold text-tinta mt-1" numberOfLines={1}>{fmt.money(total)}</Texto>
            </View>
            <View className="flex-1">
              <Texto className="text-2xs text-tinta-2">En uso</Texto>
              <Texto className="text-lg font-semibold text-tinta mt-1">{activas.length}</Texto>
            </View>
          </View>
          <View>
            <Texto className="text-2xs text-tinta-2">La que más</Texto>
            <Texto className="text-sm font-semibold text-acento mt-1.5" numberOfLines={1}>
              {lider && lider.gastoDelMes > 0 ? lider.name : '—'}
            </Texto>
          </View>
        </View>
      ) : null}

      {cargando ? (
        <View className="gap-2">
          {[0, 1, 2].map(i => (
            <View key={i} className="h-20 bg-hundido rounded-xl" />
          ))}
        </View>
      ) : cards.length === 0 ? (
        <View className="items-center py-12 bg-panel border border-t-borde-luz border-linea rounded-2xl">
          <CreditCard size={32} color={paleta.tinta3} />
          <Texto className="text-sm text-tinta-2 mt-3">
            {verArchivadas ? 'No tenés nada archivado.' : 'Todavía no cargaste ninguno.'}
          </Texto>
          <Texto className="text-xs text-tinta-2 mt-1">
            Una tarjeta, tu cuenta corriente o de ahorro, el efectivo.
          </Texto>
        </View>
      ) : (
        // Agrupado: una tarjeta y una cuenta de banco no se leen igual, y en una
        // lista sola hay que mirar el subtítulo de cada fila para distinguirlas.
        <View className="gap-5">
          {CARD_GROUPS.map(({ titulo, kinds }) => {
            const delGrupo = cards.filter(c => kinds.includes(c.kind));
            if (delGrupo.length === 0) return null;
            return (
              <View key={titulo} className="gap-2">
                <Texto className="text-xs font-medium text-tinta-2 px-1">
                  {titulo}
                </Texto>
                {delGrupo.map(c => <Fila key={c.id} card={c} total={total} fmt={fmt} hoy={fmt.today()} />)}
              </View>
            );
          })}
        </View>
      )}

      <Pressable onPress={() => setVerArchivadas(v => !v)}>
        <Texto className="text-xs text-tinta-2">
          {verArchivadas ? 'Ver solo las activas' : 'Ver también las archivadas'}
        </Texto>
      </Pressable>
    </Pantalla>
  );
}

/** Una tarjeta de la lista. Toda la fila entra al detalle. */
function Fila({ card, total, fmt, hoy }: {
  card: CardWithUsage;
  total: number;
  fmt: { money: (n: number) => string; date: (iso: string) => string };
  hoy: string;
}) {
  const paleta = useColores();
  const colores = LEDGER_COLOR_MAP[card.color] ?? { dark: paleta.lineaFuerte, main: paleta.tinta3 };
  const parte = total > 0 ? (card.gastoDelMes / total) * 100 : 0;
  const saldo = card.balance;
  // Solo las de crédito: las demás no tienen ciclo aunque les quede un día
  // de corte guardado de antes de cambiarles el tipo.
  const plazo = llevaSaldo(card) ? resumenDeDiasParaPagar(hoy, card.statement_day, card.due_day) : null;

  return (
    <Link href={`/cards/${card.id}` as never} asChild>
      <Pressable
        className="bg-panel border border-t-borde-luz border-linea active:border-linea-fuerte rounded-2xl p-4"
        style={card.archived ? { opacity: 0.6 } : undefined}
      >
        <View className="flex-row items-center gap-3">
          <View className="w-11 h-8 rounded-md" style={{ backgroundColor: colores.main }} />
          <View className="flex-1">
            {/* El nombre se queda con el renglón entero. Los últimos cuatro bajan
                a la línea de abajo: en un teléfono le comían la mitad al nombre. */}
            <Texto className="text-sm font-medium text-tinta" numberOfLines={1}>{card.name}</Texto>
            <Texto className="text-xs text-tinta-2" numberOfLines={1}>
              {CARD_KIND_LABEL[card.kind]}
              {card.issuer ? ` · ${card.issuer}` : ''}
              {card.last4 ? ` · ···· ${card.last4}` : ''}
              {card.archived ? ' · archivada' : ''}
            </Texto>
          </View>
          {/* En una cuenta con saldo, lo que hay: es la pregunta. Lo gastado en el
              mes baja a la línea chica. */}
          <View className="items-end">
            <Texto className="text-sm font-semibold text-tinta">{fmt.money(card.saldo ?? card.gastoDelMes)}</Texto>
            <Texto className="text-2xs text-tinta-2">
              {card.saldo !== null ? `${fmt.money(card.gastoDelMes)} gastado` : `${card.usos} mov.`}
            </Texto>
          </View>
          <ChevronRight size={16} color={paleta.tinta3} />
        </View>

        {/* En una tarjeta de crédito lo que se quiere saber no es cuánto se gastó
            este mes sino cuánto se debe, y cuánto queda de cupo. */}
        {saldo ? (
          <View className="mt-3 gap-1.5">
            {card.credit_limit != null ? (
              <View className="h-1.5 bg-hundido rounded-full overflow-hidden">
                <View className={`h-full rounded-full ${budgetTone(saldo.usoDelLimite ?? 0).bar}`}
                  style={{ width: `${Math.min(saldo.usoDelLimite ?? 0, 100)}%` }} />
              </View>
            ) : null}
            <View className="flex-row items-center justify-between gap-2">
              <Texto className="text-2xs text-tinta-2 flex-1" numberOfLines={1}>
                {saldo.saldo > 0 ? `Debés ${fmt.money(saldo.saldo)}` : 'Al día'}
                {card.credit_limit != null && saldo.usoDelLimite != null
                  ? ` · ${Math.round(saldo.usoDelLimite)}% del límite` : ''}
              </Texto>
              {saldo.ciclo ? (
                <Texto className={`text-2xs ${saldo.ciclo.daysToDue <= 3 ? 'text-aviso' : 'text-tinta-2'}`}>
                  paga {fmt.date(saldo.ciclo.nextDue)}
                </Texto>
              ) : null}
            </View>
            {/* Para elegir con cuál pagar hoy sin entrar a cada una: la que da
                más días es la que conviene. */}
            {plazo ? <Texto className="text-2xs text-tinta-2">{plazo}</Texto> : null}
          </View>
        ) : parte > 0 ? (
          <View className="mt-3 h-1.5 bg-hundido rounded-full overflow-hidden">
            <View className="h-full rounded-full" style={{ width: `${parte}%`, backgroundColor: colores.main }} />
          </View>
        ) : null}
      </Pressable>
    </Link>
  );
}
