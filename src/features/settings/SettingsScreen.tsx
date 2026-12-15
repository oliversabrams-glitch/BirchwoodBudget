import { Card, ScreenHeader } from '@/components/ui';
import { isDemoMode } from '@/lib/config';
import { getAllSettings, SETTINGS, SETTING_KEYS } from '@/lib/data/settings';
import { getDb } from '@/lib/db';
import { formatPenceInput } from '@/lib/money';
import { SettingsForm, type SettingField } from './SettingsForm';

/** Settings: edits every registered setting (see lib/data/settings.ts). Owned by the foundation. */
export default async function SettingsScreen() {
  const db = await getDb();
  const values = await getAllSettings(db);
  const fields: SettingField[] = SETTING_KEYS.map((key) => {
    const def = SETTINGS[key];
    const v = values[key];
    return {
      key,
      label: def.label,
      help: def.help,
      kind: def.kind,
      initial: def.kind === 'boolean' ? (v ? 'on' : '') : def.kind === 'pence' ? formatPenceInput(v as number) : String(v),
      min: 'min' in def && def.kind === 'int' ? def.min : undefined,
      max: 'max' in def && def.kind === 'int' ? def.max : undefined,
    };
  });
  return (
    <div className="stack">
      <ScreenHeader title="Settings" subtitle="Change how cycles, warnings and pointers behave." />
      <Card>
        {isDemoMode() ? <p className="muted" style={{ marginBottom: 14 }}>Demo mode: changes last until the server restarts.</p> : null}
        <SettingsForm fields={fields} />
      </Card>
    </div>
  );
}
