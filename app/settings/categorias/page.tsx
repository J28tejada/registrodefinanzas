'use client';

import SettingsSection from '@/components/SettingsSection';
import CategoriesPanel from '@/components/CategoriesPanel';

export default function CategoriesSettingsPage() {
  return (
    <SettingsSection seccion="categorias">
      <CategoriesPanel />
    </SettingsSection>
  );
}
