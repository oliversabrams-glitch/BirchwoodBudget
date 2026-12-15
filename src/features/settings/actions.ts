'use server';
import { revalidatePath } from 'next/cache';
import { getAllSettings, SETTINGS, SETTING_KEYS, setSetting, type SettingKey } from '@/lib/data/settings';
import { getDb } from '@/lib/db';
import { MoneyParseError, parsePence } from '@/lib/money';

export interface SettingsFormState {
  status: 'idle' | 'saved' | 'error';
  message: string | null;
  /** Field-level errors by setting key. */
  errors: Partial<Record<SettingKey, string>>;
  /** Raw submitted strings, so a failed save does not lose what was typed. */
  values: Partial<Record<SettingKey, string>> | null;
}

function parseField(key: SettingKey, raw: FormDataEntryValue | null): unknown {
  const kind = SETTINGS[key].kind;
  if (kind === 'boolean') return raw === 'on';
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (kind === 'string') return text;
  if (text === '') throw new Error('Enter a value');
  if (kind === 'int') {
    if (!/^-?\d+$/.test(text)) throw new Error('Enter a whole number');
    return Number(text);
  }
  try {
    return parsePence(text); // pence settings are entered in pounds, e.g. 100.00
  } catch (e) {
    if (e instanceof MoneyParseError) throw new Error('Enter an amount like 100 or 100.00');
    throw e;
  }
}

export async function saveSettings(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  const db = await getDb();
  const current = await getAllSettings(db);
  const errors: SettingsFormState['errors'] = {};
  const values: Record<string, string> = {};
  const parsed: Partial<Record<SettingKey, unknown>> = {};

  for (const key of SETTING_KEYS) {
    const raw = formData.get(key);
    values[key] = typeof raw === 'string' ? raw : raw === null ? '' : 'on';
    try {
      const v = parseField(key, raw);
      if (!SETTINGS[key].validate(v)) throw new Error('That value is not allowed');
      parsed[key] = v;
    } catch (e) {
      errors[key] = (e as Error).message;
    }
  }
  if (Object.keys(errors).length) {
    return { status: 'error', message: 'Nothing was saved. Fix the highlighted fields.', errors, values };
  }
  for (const key of SETTING_KEYS) {
    if (parsed[key] !== current[key]) await setSetting(db, key, parsed[key] as never);
  }
  revalidatePath('/', 'layout');
  return { status: 'saved', message: 'Settings saved.', errors: {}, values: null };
}
