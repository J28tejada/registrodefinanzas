'use client';

import MonthSummary from '@/components/MonthSummary';
import BudgetBar from '@/components/BudgetBar';
import CategoryIcon from '@/components/CategoryIcon';
import TransactionList from '@/components/TransactionList';
import CardStatement from '@/components/CardStatement';
import CardTimeline from '@/components/CardTimeline';
import BankStatementSummary from '@/components/BankStatementSummary';
import BankStatementReview from '@/components/BankStatementReview';
import BankStatementLineSheet from '@/components/BankStatementLineSheet';
import { PanelDePase } from '@/components/MoveToLedgerSheet';
import AccountCheck from '@/components/AccountCheck';
import {
  CATEGORIAS_DEL_EXTRACTO, CUADRE_DE_CUENTAS, DIAS_PARA_PAGAR, ESTADOS_DE_CUENTA, EXTRACTO_HOJA, EXTRACTO_RESUMEN, EXTRACTO_SECCIONES,
  ICONOS, MOVIMIENTOS, MOVIMIENTOS_ANCHO, MOVIMIENTOS_ELIGIENDO, PASE_HOJA, PIEZAS, PRESUPUESTOS, RESUMENES,
} from '@/lib/galeria';
import { makeFormatters } from '@/lib/format';
import { DEFAULT_SETTINGS } from '@/lib/types';

/**
 * Los montos del estado de cuenta con la configuración fija y no la de quien
 * mira: la galería tiene que dibujar lo mismo con sesión o sin ella, y lo
 * mismo que el teléfono, que también la fija.
 */
const fmt = makeFormatters(DEFAULT_SETTINGS);
const dinero = (centavos: number) => fmt.money(centavos / 100);
const nada = () => {};

/**
 * El catálogo de componentes de la web, para compararlo con el del teléfono.
 *
 * No es una pantalla de la app: no lee datos del usuario ni llama a ninguna API.
 * Dibuja los componentes REALES con los especímenes de `lib/galeria.ts`, que son
 * los mismos que usa la galería de Expo. `scripts/comparar-galeria.mjs`
 * fotografía las dos y las resta.
 *
 * Que dibuje los componentes de verdad y no una copia es todo el punto: una
 * galería con su propio JSX comprobaría que la galería se ve igual, no la app.
 */
export default function GaleriaPage() {
  return (
    <div className="min-h-screen bg-fondo p-6">
      <div className="max-w-3xl mx-auto space-y-8">
        <div>
          <h1 className="text-xl font-semibold text-tinta">Galería · web</h1>
          <p className="text-tinta-2 text-sm">{PIEZAS.length} piezas para comparar con el teléfono</p>
        </div>

        {RESUMENES.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <MonthSummary income={p.income} expenses={p.expenses} balance={p.balance} />
          </Pieza>
        ))}

        {PRESUPUESTOS.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <BudgetBar budget={p.budget} />
          </Pieza>
        ))}

        {[...MOVIMIENTOS, ...MOVIMIENTOS_ANCHO].map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <TransactionList transactions={p.transactions} onEdit={() => {}} onDelete={() => {}} />
          </Pieza>
        ))}

        {ESTADOS_DE_CUENTA.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <CardStatement
              card={p.card} balance={p.balance} payments={p.payments}
              mediosDePago={p.mediosDePago} onCambio={() => {}}
            />
          </Pieza>
        ))}

        {DIAS_PARA_PAGAR.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <CardTimeline
              diaDeCorte={p.diaDeCorte} diaDePago={p.diaDePago} hoy={p.hoy}
              compraInicial={p.compraInicial} enLinea={p.enLinea}
            />
          </Pieza>
        ))}

        <Pieza id={EXTRACTO_RESUMEN.id} titulo={EXTRACTO_RESUMEN.titulo} ancho={EXTRACTO_RESUMEN.ancho}>
          <BankStatementSummary
            resumen={EXTRACTO_RESUMEN.resumen} boton={EXTRACTO_RESUMEN.boton} dinero={dinero}
            libros={EXTRACTO_RESUMEN.libros} libroId={EXTRACTO_RESUMEN.libroId} onLibro={nada}
            onCambio={nada} onConteo={nada} onImportar={nada}
          />
        </Pieza>

        {EXTRACTO_SECCIONES.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <BankStatementReview
              seccion={p.seccion} abierta onAlternar={nada} dinero={dinero}
              categorias={CATEGORIAS_DEL_EXTRACTO} onCambio={nada} onAbrirFila={nada}
            />
          </Pieza>
        ))}

        <Pieza id={EXTRACTO_HOJA.id} titulo={EXTRACTO_HOJA.titulo} ancho={EXTRACTO_HOJA.ancho}>
          <BankStatementLineSheet
            hoja={EXTRACTO_HOJA.hoja} dinero={dinero} categorias={CATEGORIAS_DEL_EXTRACTO}
            onCambio={nada} onCerrar={nada} enLinea
          />
        </Pieza>

        <Pieza id={MOVIMIENTOS_ELIGIENDO.id} titulo={MOVIMIENTOS_ELIGIENDO.titulo} ancho={MOVIMIENTOS_ELIGIENDO.ancho}>
          <TransactionList
            transactions={MOVIMIENTOS_ELIGIENDO.transactions} elegidos={MOVIMIENTOS_ELIGIENDO.elegidos}
            onAlternar={nada} onEdit={nada} onDelete={nada}
          />
        </Pieza>

        <Pieza id={PASE_HOJA.id} titulo={PASE_HOJA.titulo} ancho={PASE_HOJA.ancho}>
          <PanelDePase
            movimientos={PASE_HOJA.movimientos} cuentas={PASE_HOJA.cuentas} destinoId={PASE_HOJA.destinoId}
            categorias={PASE_HOJA.categorias} cargando={false} elegidas={{}} dinero={fmt.money}
            pasando={false} error="" onDestino={nada} onElegir={nada} onPasar={nada} onCerrar={nada} enLinea
          />
        </Pieza>

        {CUADRE_DE_CUENTAS.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <AccountCheck cuenta={p.cuenta} onPista={nada} onAnotarDiferencia={nada} />
          </Pieza>
        ))}

        {ICONOS.map(p => (
          <Pieza key={p.id} id={p.id} titulo={p.titulo} ancho={p.ancho}>
            <CategoryIcon icon={p.icon} color={p.color} type={p.type} size={p.size} />
          </Pieza>
        ))}
      </div>
    </div>
  );
}

/**
 * El envoltorio de cada pieza.
 *
 * El ancho va fijo y en píxeles: si un lado midiera 320 y el otro 318, todas las
 * piezas darían distinto y el diff no serviría para nada. El `data-pieza` es lo
 * que el comparador busca para recortar.
 */
function Pieza({ id, titulo, ancho, children }: {
  id: string; titulo: string; ancho: number; children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-xs text-tinta-2 mb-2">{titulo}</p>
      <div data-pieza={id} style={{ width: ancho }}>{children}</div>
    </div>
  );
}
