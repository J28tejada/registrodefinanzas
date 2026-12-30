import SeccionDeAjustesMarco from '../../componentes/SeccionDeAjustes';
import AjustesGenerales from '../../componentes/AjustesGenerales';

/** El gemelo de app/settings/general/page.tsx. */
export default function AjustesGeneralesPantalla() {
  return (
    <SeccionDeAjustesMarco seccion="general">
      <AjustesGenerales />
    </SeccionDeAjustesMarco>
  );
}
