import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotImplemented } from '@/lib/types';

const plan = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: () => undefined }));
vi.mock('@/lib/db', () => ({ getDb: async () => ({}) }));
vi.mock('@/features/pots/api', () => ({ planCycleAroundWarning: (...a: unknown[]) => plan(...a) }));

import { planAroundWarning } from './actions';

const form = (potId: string | null, cycleId: string | null) => {
  const f = new FormData();
  if (potId !== null) f.set('oneOffId', potId);
  if (cycleId !== null) f.set('cycleId', cycleId);
  return f;
};
const idle = { status: 'idle', message: null } as const;

beforeEach(() => { plan.mockReset(); });

describe('planAroundWarning', () => {
  it('calls the pots contract and reports done', async () => {
    plan.mockResolvedValue(undefined);
    const r = await planAroundWarning(idle, form('pot-1', '2027-01'));
    expect(plan).toHaveBeenCalledWith({}, 'pot-1', '2027-01');
    expect(r.status).toBe('done');
  });
  it('shows "Not available yet" while lane E is not implemented', async () => {
    plan.mockImplementation(async () => { throw new NotImplemented('x'); });
    expect(await planAroundWarning(idle, form('pot-1', '2027-01'))).toEqual({ status: 'unavailable', message: 'Not available yet' });
  });
  it('other failures are an error, not a crash', async () => {
    plan.mockImplementation(async () => { throw new Error('boom'); });
    expect((await planAroundWarning(idle, form('pot-1', '2027-01'))).status).toBe('error');
  });
  it('rejects missing or malformed input without calling the contract', async () => {
    expect((await planAroundWarning(idle, form(null, '2027-01'))).status).toBe('error');
    expect((await planAroundWarning(idle, form('p', 'January'))).status).toBe('error');
    expect(plan).not.toHaveBeenCalled();
  });
});
