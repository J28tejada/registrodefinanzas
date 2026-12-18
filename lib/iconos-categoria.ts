import {
  Baby, Banknote, Bike, BookOpen, Briefcase, Building2, Bus, Cake, Camera, Car,
  Church, Clapperboard, Cloud, Coffee, Coins, CreditCard, Dog, Droplet, Dumbbell,
  FolderOpen, Footprints, Fuel, Gamepad2, Gift, Globe, GraduationCap, Hammer,
  Heart, HeartPulse, Home, Hourglass, Key, Landmark, Lightbulb, LucideIcon, Megaphone,
  Monitor, Music, Package, Palmtree, PawPrint, Percent, Pill, Pizza, Plane, Printer,
  PiggyBank, RefreshCw, Receipt, Scale, Scissors, Shield, Shirt, ShoppingBag,
  ShoppingCart, Smartphone, Sofa, Sparkles, Sprout, Star, Stethoscope, Tag,
  Ticket, TrendingUp, Truck, UtensilsCrossed, Users, Watch, Wifi, Wine, Wrench,
  Zap,
} from 'lucide-react';
/**
 * El mapa de íconos de la WEB: clave -> componente de `lucide-react`.
 *
 * Qué claves existen, en qué grupo va cada una y con qué ícono se dibuja está
 * en `categorias-catalogo.ts`, que no depende de la plataforma y que el
 * teléfono también usa. Acá solo se resuelven esos nombres contra el paquete
 * de la web; `mobile/lib/iconos-categoria.ts` hace lo mismo contra
 * `lucide-react-native`.
 *
 * Los imports van nombrados uno por uno y no con `import *`: así el empaquetador
 * deja afuera los mil y pico de íconos que no se usan. El precio es que hay dos
 * listas que mantener iguales, y por eso existe `scripts/verificar-iconos.mjs`.
 */
export const ICONOS_CATEGORIA: Record<string, LucideIcon> = {
  // Día a día
  utensilios: UtensilsCrossed,
  cafe: Coffee,
  carrito: ShoppingCart,
  bolsa: ShoppingBag,
  pizza: Pizza,
  copa: Wine,
  torta: Cake,
  // Transporte
  auto: Car,
  combustible: Fuel,
  bus: Bus,
  camion: Truck,
  moto: Bike,
  avion: Plane,
  // Hogar y servicios
  casa: Home,
  edificio: Building2,
  llave: Key,
  sofa: Sofa,
  rayo: Zap,
  agua: Droplet,
  luz: Lightbulb,
  wifi: Wifi,
  herramienta: Wrench,
  martillo: Hammer,
  // Salud y cuidado
  salud: HeartPulse,
  pastilla: Pill,
  estetoscopio: Stethoscope,
  gimnasio: Dumbbell,
  tijera: Scissors,
  brillo: Sparkles,
  // Compras y ocio
  remera: Shirt,
  regalo: Gift,
  zapatos: Footprints,
  reloj: Watch,
  musica: Music,
  cine: Clapperboard,
  juegos: Gamepad2,
  libro: BookOpen,
  entrada: Ticket,
  playa: Palmtree,
  camara: Camera,
  // Trabajo
  maletin: Briefcase,
  monitor: Monitor,
  telefono: Smartphone,
  altavoz: Megaphone,
  carpeta: FolderOpen,
  personas: Users,
  caja: Package,
  impresora: Printer,
  escuela: GraduationCap,
  // Dinero
  billetes: Banknote,
  tarjeta: CreditCard,
  tendencia: TrendingUp,
  porcentaje: Percent,
  recibo: Receipt,
  alcancia: PiggyBank,
  banco: Landmark,
  monedas: Coins,
  balanza: Scale,
  // Otros
  etiqueta: Tag,
  corazon: Heart,
  estrella: Star,
  mascota: PawPrint,
  perro: Dog,
  planta: Sprout,
  iglesia: Church,
  repetir: RefreshCw,
  nube: Cloud,
  mundo: Globe,
  bebe: Baby,
  escudo: Shield,
  espera: Hourglass,
};
/** El ícono genérico: el que le toca a una categoría que no eligió ninguno. */
export const ICONO_POR_DEFECTO = Tag;
/**
 * El componente de una clave.
 *
 * Nunca devuelve null: una clave vieja o mal escrita cae en el genérico. Si
 * devolviera null, cada lugar que dibuja una categoría tendría que acordarse de
 * contemplarlo, y el que se olvide rompe la pantalla entera.
 */
export function iconoDeCategoria(clave: string | null | undefined): LucideIcon {
  return (clave && ICONOS_CATEGORIA[clave]) || ICONO_POR_DEFECTO;
}
// Lo que no depende de la plataforma se re-exporta desde acá para que nada de
// la web tenga que cambiar de import.
export {
  GRUPOS_DE_ICONOS,
  COLORES_CATEGORIA,
  NOMBRES_DE_ICONO,
  NOMBRE_ICONO_POR_DEFECTO,
  colorDeCategoria,
  sugerirIcono,
} from './categorias-catalogo';
