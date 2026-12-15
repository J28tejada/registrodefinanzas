import {
  AccessoryWidgetBackground, HStack, Image, Link, Spacer, Text, VStack, ZStack,
} from '@expo/ui/swift-ui';
import {
  background, containerBackground, font, foregroundStyle, frame, padding, shapes, widgetURL,
} from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import tema from '@compartido/tema.json';

/**
 * El widget de la pantalla de inicio del iPhone: anotar sin buscar la app.
 *
 * No tiene gemelo en la web: un widget de iOS no tiene equivalente en el
 * navegador. Tampoco anota nada él solo. iOS no deja escribir dentro de un
 * widget, así que cada botón abre la app en el lugar justo: el formulario de
 * siempre ya en gasto o en ingreso, o el asistente, que entiende "gasté 500 en
 * gasolina". Por voz todavía no: el teléfono no tiene dictado (ver CLAUDE.md).
 *
 * La función de abajo NO corre en la app. La directiva 'widget' la convierte
 * en texto, la app se lo pasa a iOS al arrancar, y la extensión del widget la
 * evalúa aparte, con solo los componentes de @expo/ui. Por eso adentro no se
 * puede usar nada de afuera: ni constantes de este archivo, ni `tema.json`.
 * Los colores le llegan como props, que es la única puerta, y así siguen
 * saliendo de un solo lugar.
 */

interface Colores {
  fondo: string;
  fondoLuz: string;
  boton: string;
  tinta: string;
  tinta2: string;
  primario: string;
  sobrePrimario: string;
  acento: string;
}

export interface PropsDelWidget {
  claro: Colores;
  oscuro: Colores;
}

function RegistroRapido(props: PropsDelWidget, entorno: WidgetEnvironment) {
  'widget';
  const GASTO = 'jobidai://nuevo?tipo=gasto';
  const INGRESO = 'jobidai://nuevo?tipo=ingreso';
  const ASISTENTE = 'jobidai://chat';

  // En la pantalla de bloqueo iOS pinta todo de un solo tono y los colores
  // propios no cuentan: un círculo con el + y listo.
  if (entorno.widgetFamily === 'accessoryCircular') {
    return (
      <ZStack modifiers={[widgetURL(GASTO)]}>
        <AccessoryWidgetBackground />
        <Image systemName="plus" size={22} />
      </ZStack>
    );
  }

  // Antes de que la app mande los colores (la galería de widgets de iOS lo
  // dibuja antes de abrir la app) no hay props: los estilos del sistema
  // alcanzan para que se vea bien hasta entonces.
  const c = props?.claro ? (entorno.colorScheme === 'dark' ? props.oscuro : props.claro) : null;
  const tinta = c ? c.tinta : { type: 'hierarchical' as const, style: 'primary' as const };
  const tinta2 = c ? c.tinta2 : { type: 'hierarchical' as const, style: 'secondary' as const };
  const boton = c ? c.boton : { type: 'hierarchical' as const, style: 'quaternary' as const };

  // El mismo fondo que la app: liso, con la luz que baja desde arriba.
  const fondo = containerBackground(
    c
      ? { type: 'linearGradient', colors: [c.fondoLuz, c.fondo], startPoint: { x: 0.5, y: 0 }, endPoint: { x: 0.5, y: 1 } }
      : { type: 'material', material: 'regular' },
    'widget',
  );

  if (entorno.widgetFamily === 'systemMedium') {
    // Un Link por botón: en el mediano iOS respeta cada zona por separado.
    // Gasto va lleno porque es lo que más se anota; ingreso lleva el verde
    // de lo que entra, y el asistente queda en tinta.
    return (
      <VStack alignment="leading" spacing={10} modifiers={[fondo]}>
        <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(tinta2)]}>Anotar</Text>
        <HStack spacing={8}>
          <Link destination={GASTO}>
            <VStack spacing={6} modifiers={[
              frame({ maxWidth: 1000, maxHeight: 1000 }),
              background(c ? c.primario : tinta, shapes.roundedRectangle({ cornerRadius: 16, roundedCornerStyle: 'continuous' })),
            ]}>
              <Image systemName="minus" size={20} color={c ? c.sobrePrimario : undefined} />
              <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(c ? c.sobrePrimario : tinta)]}>Gasto</Text>
            </VStack>
          </Link>
          <Link destination={INGRESO}>
            <VStack spacing={6} modifiers={[
              frame({ maxWidth: 1000, maxHeight: 1000 }),
              background(boton, shapes.roundedRectangle({ cornerRadius: 16, roundedCornerStyle: 'continuous' })),
            ]}>
              <Image systemName="plus" size={20} color={c ? c.acento : undefined} />
              <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(tinta)]}>Ingreso</Text>
            </VStack>
          </Link>
          <Link destination={ASISTENTE}>
            <VStack spacing={6} modifiers={[
              frame({ maxWidth: 1000, maxHeight: 1000 }),
              background(boton, shapes.roundedRectangle({ cornerRadius: 16, roundedCornerStyle: 'continuous' })),
            ]}>
              <Image systemName="sparkles" size={20} color={c ? c.tinta : undefined} />
              <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(tinta)]}>Asistente</Text>
            </VStack>
          </Link>
        </HStack>
      </VStack>
    );
  }

  // El chico tiene un solo toque posible (iOS no acepta varios Link ahí):
  // anotar un gasto, que es para lo que se busca la app nueve de cada diez.
  return (
    <VStack alignment="leading" spacing={0} modifiers={[fondo, widgetURL(GASTO)]}>
      <Text modifiers={[font({ size: 13, weight: 'semibold' }), foregroundStyle(tinta2)]}>Jobidai</Text>
      <Spacer />
      <ZStack modifiers={[
        frame({ width: 48, height: 48 }),
        background(c ? c.primario : tinta, shapes.circle()),
      ]}>
        <Image systemName="plus" size={22} color={c ? c.sobrePrimario : undefined} />
      </ZStack>
      <Text modifiers={[padding({ top: 8 }), font({ size: 15, weight: 'semibold' }), foregroundStyle(tinta)]}>Anotar gasto</Text>
    </VStack>
  );
}

const widget = createWidget<PropsDelWidget>('RegistroRapido', RegistroRapido);

/** Lo que el widget necesita de `tema.json`: los mismos colores que la app. */
function colores(t: Record<string, string>): Colores {
  return {
    fondo: t.fondo,
    fondoLuz: t['fondo-luz'],
    // `hundido` es casi transparente: sobre el degradé del widget se ve igual
    // que sobre el fondo de la app.
    boton: t.hundido,
    tinta: t.tinta,
    tinta2: t['tinta-2'],
    primario: t.primario,
    sobrePrimario: t['sobre-primario'],
    acento: t.acento,
  };
}

/**
 * Le pasa a iOS el dibujo del widget y sus colores. Corre al arrancar la app:
 * hasta la primera vez que se abre después de instalarla, el widget no sabe
 * cómo dibujarse.
 */
export function prepararWidget() {
  widget.updateSnapshot({ claro: colores(tema.claro), oscuro: colores(tema.oscuro) });
}
