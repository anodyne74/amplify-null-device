const mockCreate = jest.fn();

jest.mock('aws-amplify/data', () => ({
  generateClient: () => ({ models: { OperatorPayout: { create: mockCreate } } }),
}));

import { createOperatorPayout, PayoutAlreadyRaisedError } from './CreateOperatorPayout';
import { DataError } from '../graphqlResult';
import { payoutKey } from '../payoutKey';

const period = { operatorSub: 'op-1', customerId: 'cust-1', periodStartDate: '2026-10-01', periodEndDate: '2026-10-31', amount: 120 };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
  mockCreate.mockResolvedValue({ data: { id: 'new' }, errors: undefined });
});

describe('createOperatorPayout', () => {
  it('creates a period Payout under its key, pending', async () => {
    await createOperatorPayout(period);
    expect(mockCreate).toHaveBeenCalledWith({ ...period, id: payoutKey(period), status: 'pending' });
  });

  it('leaves a Payout for one Route under a generated id', async () => {
    await createOperatorPayout({ ...period, routeId: 'route-9' });
    expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('id');
  });

  it('leaves a Payout with no period under a generated id', async () => {
    await createOperatorPayout({ operatorSub: 'op-1', customerId: 'cust-1', amount: 120 });
    expect(mockCreate.mock.calls[0][0]).not.toHaveProperty('id');
  });

  it('says so when that Payout was already raised, rather than reporting a failure', async () => {
    mockCreate.mockResolvedValue({ data: null, errors: [{ errorType: 'DynamoDB:ConditionalCheckFailedException', message: 'The conditional request failed' }] });
    await expect(createOperatorPayout(period)).rejects.toBeInstanceOf(PayoutAlreadyRaisedError);
  });

  it('recognises the refusal by its message too, in case the error type is worded differently', async () => {
    mockCreate.mockResolvedValue({ data: null, errors: [{ errorType: 'DynamoDB:SomethingElse', message: 'The conditional request failed' }] });
    await expect(createOperatorPayout(period)).rejects.toBeInstanceOf(PayoutAlreadyRaisedError);
  });

  it('still reports any other failure as a data error', async () => {
    mockCreate.mockResolvedValue({ data: null, errors: [{ errorType: 'Unauthorized', message: 'no' }] });
    const failure = createOperatorPayout(period);
    await expect(failure).rejects.toBeInstanceOf(DataError);
    await expect(failure).rejects.not.toBeInstanceOf(PayoutAlreadyRaisedError);
  });
});
