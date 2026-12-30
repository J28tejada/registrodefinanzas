'use client';

import SettingsSection from '@/components/SettingsSection';
import NotificationsPanel from '@/components/NotificationsPanel';

export default function NotificationsSettingsPage() {
  return (
    <SettingsSection seccion="notificaciones">
      <NotificationsPanel />
    </SettingsSection>
  );
}
