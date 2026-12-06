/**
 * Create an operator payout record (a pending driver-split payout owed for a period)
 *
 * A Payout for a period is created under its payoutKey, so raising the same
 * Operator, Customer and period twice fails in DynamoDB, even from two
 * sessions at once (#772). That is reported as PayoutAlreadyRaisedError, not
 * as a failure. A Payout for one Route, or with no period, keeps a generated id.
 *
 * Returns its data or throws a DataError (lib/graphqlResult.ts).
 */
import { getDataClient } from '@/lib/data-client';
import { DataError, resultData, withDataError } from '@/lib/graphqlResult';
import { periodPayoutKey } from '@/lib/payoutKey';

/** The Payout for this Operator, Customer and period already exists. */
export class PayoutAlreadyRaisedError extends DataError {
  constructor(cause?: unknown) {
    super('That payout was already raised.', cause);
    this.name = 'PayoutAlreadyRaisedError';
  }
}

/** A create refused because the id exists. Matched on the error type and on its message, as only mocks have shown the type. */
function isIdTaken(error: unknown): boolean {
  const { errorType, message } = error as { errorType?: string; message?: string };
  return /ConditionalCheckFailed/.test(errorType ?? '') || /conditional request failed/i.test(message ?? '');
}

export async function createOperatorPayout(input: {
  operatorSub: string;
  customerId: string;
  routeId?: string;
  periodStartDate?: string;
  periodEndDate?: string;
  amount: number;
  status?: 'pending' | 'paid';
  notes?: string;
}) {
  const id = periodPayoutKey(input);

  return withDataError('Failed to create payout.', async () => {
    const result = await getDataClient().models.OperatorPayout.create({ ...(id ? { id } : {}), status: 'pending', ...input });
    if (id && result.errors?.some(isIdTaken)) {
      throw new PayoutAlreadyRaisedError(result.errors);
    }
    return resultData(result);
  });
}
