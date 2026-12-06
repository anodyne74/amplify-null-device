/**
 * When a Payout is a duplicate (#772): the same Operator, the same Customer and
 * the exact same period. A different or overlapping period is a different
 * Payout, and one imported from history (it has a Route) is never a duplicate
 * of a period Payout.
 *
 * `payoutKey` is also the id a new Payout is created under. DynamoDB refuses a
 * second create with an existing id, so two administrators raising the same
 * Payout at once can't both succeed -- which a list-then-write check alone
 * can't promise. Payouts made before this have random ids, so the list check
 * still covers them.
 */
export interface PayoutPeriod {
  customerId: string;
  periodStartDate: string;
  periodEndDate: string;
}

export function payoutKey(payout: PayoutPeriod & { operatorSub: string }): string {
  return ['payout', payout.operatorSub, payout.customerId, payout.periodStartDate, payout.periodEndDate].join('_');
}

/** The key a new Payout is created under: only a Payout for a whole period has one, not one for a Route or with no dates. */
export function periodPayoutKey(
  payout: { operatorSub: string; customerId: string; periodStartDate?: string | null; periodEndDate?: string | null; routeId?: string | null }
): string | undefined {
  const { periodStartDate, periodEndDate } = payout;
  if (payout.routeId || !periodStartDate || !periodEndDate) return undefined;
  return payoutKey({ operatorSub: payout.operatorSub, customerId: payout.customerId, periodStartDate, periodEndDate });
}

interface RaisedPayout {
  operatorSub: string;
  customerId: string;
  periodStartDate?: string | null;
  periodEndDate?: string | null;
  routeId?: string | null;
}

/** The Operators who already have a Payout for exactly this Customer and period, whatever its status. */
export function alreadyRaisedOperators(existing: readonly RaisedPayout[], period: PayoutPeriod): Set<string> {
  return new Set(
    existing
      .filter(
        (p) =>
          !p.routeId &&
          p.customerId === period.customerId &&
          p.periodStartDate === period.periodStartDate &&
          p.periodEndDate === period.periodEndDate
      )
      .map((p) => p.operatorSub)
  );
}
