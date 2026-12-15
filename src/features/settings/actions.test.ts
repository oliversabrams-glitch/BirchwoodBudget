import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllSettings } from '@/lib/data/settings';
import type { Db } from '@/lib/db/types';
import { asUser, createTestDb, createUser, type TestDb } from '@/test/db';

let root: TestDb;
let db: Db;
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock('@/lib/db', () => ({ getDb: async () => db }));

import { saveSettings, type SettingsFormState } from './actions';

const idle: SettingsFormState = { status: 'idle', message: null, errors: {}, values: null };
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const valid = {
  cycle_start_day: '24', agent_name: 'Birch', oneoff_warning_lead_cycles: '1', insight_min_annual_pence: '100.00',
  insight_overbudget_min_pence: '0.00', subscription_price_rise_min_pence: '0.01', flexible_rollover_enabled: 'on',
};

beforeAll(async () => {
  root = await createTestDb();
});
beforeEach(async () => {
  db = asUser(root, await createUser(root));
  revalidatePath.mockClear();
});
afterAll(async () => { await root.pg.close(); });

describe('saveSettings', () => {
  it('saves valid values (pounds in, pence stored) and refreshes the layout', async () => {
    const r = await saveSettings(idle, form({ ...valid, cycle_start_day: '20', agent_name: 'Willow', insight_min_annual_pence: '250.50', flexible_rollover_enabled: '' }));
    expect(r.status).toBe('saved');
    expect(await getAllSettings(db)).toMatchObject({
      cycle_start_day: 20, agent_name: 'Willow', insight_min_annual_pence: 25050, flexible_rollover_enabled: false, subscription_price_rise_min_pence: 1,
    });
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('an unchecked checkbox (absent from the form) turns a boolean off', async () => {
    const { flexible_rollover_enabled: _omit, ...rest } = valid;
    void _omit;
    expect((await saveSettings(idle, form(rest))).status).toBe('saved');
    expect((await getAllSettings(db)).flexible_rollover_enabled).toBe(false);
  });

  it('saves nothing at all when any field is invalid, reports each error and keeps what was typed', async () => {
    const r = await saveSettings(idle, form({ ...valid, agent_name: 'Changed', cycle_start_day: '31', insight_min_annual_pence: '12.5', oneoff_warning_lead_cycles: 'two' }));
    expect(r.status).toBe('error');
    expect(Object.keys(r.errors).sort()).toEqual(['cycle_start_day', 'insight_min_annual_pence', 'oneoff_warning_lead_cycles']);
    expect(r.values?.agent_name).toBe('Changed');
    expect((await getAllSettings(db)).agent_name).toBe('Birch'); // the valid field was not saved either
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('does not rewrite settings that did not change (cycle start day history stays clean)', async () => {
    await saveSettings(idle, form(valid));
    expect((await db.query('select 1 from cycle_settings')).length).toBe(0);
    expect((await db.query('select 1 from app_settings')).length).toBe(0);
    await saveSettings(idle, form({ ...valid, cycle_start_day: '15' }));
    expect((await db.query('select 1 from cycle_settings')).length).toBe(1);
    await saveSettings(idle, form({ ...valid, cycle_start_day: '15' }));
    expect((await db.query('select 1 from cycle_settings')).length).toBe(1);
  });

  it('rejects an empty name and out-of-range lead', async () => {
    const r = await saveSettings(idle, form({ ...valid, agent_name: '  ', oneoff_warning_lead_cycles: '13' }));
    expect(Object.keys(r.errors).sort()).toEqual(['agent_name', 'oneoff_warning_lead_cycles']);
  });
});
