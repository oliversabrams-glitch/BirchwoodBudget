import type { Db } from '@/lib/db/types';
import { getCycleStartDay, setCycleStartDay } from './cycle';

/**
 * Typed settings registry. `cycle_start_day` lives in cycle_settings (history kept); the rest in app_settings.
 * Add new settings here (additively) with a default and a validator.
 */
type Def<T> = {
  label: string;
  help: string;
  default: T;
  kind: 'int' | 'string' | 'boolean' | 'pence';
  min?: number;
  max?: number;
  validate: (v: unknown) => v is T;
};

const isInt = (min: number, max: number) => (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

export const SETTINGS = {
  cycle_start_day: {
    label: 'Cycle start day', help: 'Day of the month each budget cycle starts (1-28). Default 24.',
    default: 24, kind: 'int', min: 1, max: 28, validate: isInt(1, 28),
  } satisfies Def<number>,
  agent_name: {
    label: 'Assistant name', help: 'What the assistant is called.',
    default: 'Birch', kind: 'string',
    validate: (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 40,
  } satisfies Def<string>,
  oneoff_warning_lead_cycles: {
    label: 'One-off warning lead (cycles)', help: 'How many cycles ahead to warn about a one-off.',
    default: 1, kind: 'int', min: 0, max: 12, validate: isInt(0, 12),
  } satisfies Def<number>,
  insight_min_annual_pence: {
    label: 'Smallest saving pointer (per year)', help: 'Pointers worth less than this per year are hidden.',
    default: 10000, kind: 'pence', min: 0, validate: isInt(0, Number.MAX_SAFE_INTEGER),
  } satisfies Def<number>,
  insight_overbudget_min_pence: {
    label: 'Over-budget threshold', help: 'Only count a cycle as over budget when it exceeds the budget by more than this.',
    default: 0, kind: 'pence', min: 0, validate: isInt(0, Number.MAX_SAFE_INTEGER),
  } satisfies Def<number>,
  subscription_price_rise_min_pence: {
    label: 'Subscription price-rise threshold', help: 'Flag a price rise only when it is at least this much.',
    default: 1, kind: 'pence', min: 0, validate: isInt(0, Number.MAX_SAFE_INTEGER),
  } satisfies Def<number>,
  flexible_rollover_enabled: {
    label: 'Roll flexible underspend forward', help: 'Carry unspent flexible budget into the next cycle.',
    default: true, kind: 'boolean', validate: (v: unknown): v is boolean => typeof v === 'boolean',
  } satisfies Def<boolean>,
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = (typeof SETTINGS)[K]['default'] extends infer D
  ? D extends boolean ? boolean : D extends number ? number : D extends string ? string : never
  : never;

export type SettingValues = { [K in SettingKey]: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export class InvalidSettingError extends Error {
  constructor(key: string, detail: string) {
    super(`Invalid value for setting "${key}": ${detail}`);
    this.name = 'InvalidSettingError';
  }
}

export function validateSetting<K extends SettingKey>(key: K, value: unknown): SettingValue<K> {
  const def = SETTINGS[key] as Def<unknown>;
  if (!def) throw new InvalidSettingError(key, 'unknown setting');
  if (!def.validate(value)) throw new InvalidSettingError(key, `got ${JSON.stringify(value)}`);
  return value as SettingValue<K>;
}

export async function getSetting<K extends SettingKey>(db: Db, key: K): Promise<SettingValue<K>> {
  if (!(key in SETTINGS)) throw new InvalidSettingError(String(key), 'unknown setting');
  if (key === 'cycle_start_day') return (await getCycleStartDay(db)) as SettingValue<K>;
  const row = await db.maybeOne<{ value: unknown }>('select value from app_settings where key = $1', [key]);
  if (!row) return SETTINGS[key].default as SettingValue<K>;
  return validateSetting(key, row.value); // a stored but invalid value is an error, not silently replaced
}

export async function setSetting<K extends SettingKey>(db: Db, key: K, value: SettingValue<K>): Promise<void> {
  const v = validateSetting(key, value);
  if (key === 'cycle_start_day') {
    await setCycleStartDay(db, v as number);
    return;
  }
  await db.query(
    `insert into app_settings (key, value) values ($1, $2::jsonb)
     on conflict (owner_id, key) do update set value = excluded.value`,
    [key, JSON.stringify(v)],
  );
}

export async function getAllSettings(db: Db): Promise<SettingValues> {
  const out: Record<string, unknown> = {};
  for (const k of SETTING_KEYS) out[k] = await getSetting(db, k);
  return out as SettingValues;
}
