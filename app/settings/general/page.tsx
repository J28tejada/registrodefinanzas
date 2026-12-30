'use client';

import SettingsSection from '@/components/SettingsSection';
import GeneralSettings from '@/components/GeneralSettings';

export default function GeneralSettingsPage() {
  return (
    <SettingsSection seccion="general">
      <GeneralSettings />
    </SettingsSection>
  );
}
