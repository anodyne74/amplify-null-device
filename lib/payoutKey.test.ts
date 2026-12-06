import { alreadyRaisedOperators, payoutKey, periodPayoutKey } from './payoutKey';

const period = { customerId: 'cust-1', periodStartDate: '2026-10-01', periodEndDate: '2026-10-31' };
const raised = (operatorSub: string, extra: Record<string, unknown> = {}) => ({ id: `id-${operatorSub}`, operatorSub, ...period, ...extra });

describe('payoutKey', () => {
  it('is the same for the same Operator, Customer and exact period', () => {
    expect(payoutKey({ operatorSub: 'op-1', ...period })).toBe(payoutKey({ operatorSub: 'op-1', ...period }));
  });

  it.each([
    ['another Operator', { operatorSub: 'op-2' }],
    ['another Customer', { customerId: 'cust-2' }],
    ['a different start', { periodStartDate: '2026-10-02' }],
    ['a different end', { periodEndDate: '2026-10-30' }],
  ])('differs for %s', (_label, change) => {
    expect(payoutKey({ operatorSub: 'op-1', ...period, ...change })).not.toBe(payoutKey({ operatorSub: 'op-1', ...period }));
  });

  it('is safe to use as a record id', () => {
    expect(payoutKey({ operatorSub: 'a1b2-c3', ...period })).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('periodPayoutKey', () => {
  it('is the key for a Payout with a period and no Route', () => {
    expect(periodPayoutKey({ operatorSub: 'op-1', ...period })).toBe(payoutKey({ operatorSub: 'op-1', ...period }));
  });

  it('is none for a Payout for one Route or with no period', () => {
    expect(periodPayoutKey({ operatorSub: 'op-1', ...period, routeId: 'route-9' })).toBeUndefined();
    expect(periodPayoutKey({ operatorSub: 'op-1', customerId: 'cust-1' })).toBeUndefined();
    expect(periodPayoutKey({ operatorSub: 'op-1', customerId: 'cust-1', periodStartDate: '2026-10-01' })).toBeUndefined();
  });
});

describe('alreadyRaisedOperators', () => {
  it('lists the Operators with a Payout for exactly that Customer and period', () => {
    const existing = [raised('op-1'), raised('op-2', { customerId: 'cust-2' }), raised('op-3', { periodEndDate: '2026-10-15' })];
    expect([...alreadyRaisedOperators(existing, period)]).toEqual(['op-1']);
  });

  it('counts a Payout whatever its status, so a Paid one is not raised again', () => {
    expect(alreadyRaisedOperators([raised('op-1', { status: 'paid' })], period).has('op-1')).toBe(true);
  });

  it('does not count overlapping but different periods', () => {
    expect(alreadyRaisedOperators([raised('op-1', { periodStartDate: '2026-10-15' })], period).size).toBe(0);
  });

  it('ignores a Payout imported from history, which is for one Route', () => {
    expect(alreadyRaisedOperators([raised('op-1', { routeId: 'route-9' })], period).size).toBe(0);
  });
});
