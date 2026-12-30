import SeccionDeAjustesMarco from '../../componentes/SeccionDeAjustes';
import PanelDeNotificaciones from '../../componentes/PanelDeNotificaciones';

/** El gemelo de app/settings/notificaciones/page.tsx. */
export default function AjustesDeNotificaciones() {
  return (
    <SeccionDeAjustesMarco seccion="notificaciones">
      <PanelDeNotificaciones />
    </SeccionDeAjustesMarco>
  );
}
