import SeccionDeAjustesMarco from '../../componentes/SeccionDeAjustes';
import PanelDeCategorias from '../../componentes/PanelDeCategorias';

/** El gemelo de app/settings/categorias/page.tsx. */
export default function AjustesDeCategorias() {
  return (
    <SeccionDeAjustesMarco seccion="categorias">
      <PanelDeCategorias />
    </SeccionDeAjustesMarco>
  );
}
