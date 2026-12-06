import { TEXT_CONSENT_SCOPE } from '@/lib/textConsent';
jest.mock('next/server', () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

const verifyMock = jest.fn();
const payoutGetMock = jest.fn();
const customerGetMock = jest.fn();
const operatorGetMock = jest.fn();
const consentGetMock = jest.fn();
const auditCreateMock = jest.fn();
const smsSendMock = jest.fn();
const customOutputs: Record<string, string | undefined> = {};

jest.mock('aws-jwt-verify', () => ({
  CognitoJwtVerifier: { create: jest.fn(() => ({ verify: verifyMock })) },
}));

jest.mock('@aws-sdk/client-pinpoint-sms-voice-v2', () => ({
  PinpointSMSVoiceV2Client: jest.fn(() => ({ send: smsSendMock })),
  SendTextMessageCommand: jest.fn(function SendTextMessageCommand(input) {
    this.input = input;
  }),
}));

jest.mock('@/lib/amplifyOutputsCustom', () => ({ customOutputs }));

jest.mock('@/lib/server/iamDataClient', () => ({
  getIamDataClient: () => ({
    models: {
      OperatorPayout: { get: payoutGetMock },
      Customer: { get: customerGetMock },
      Operator: { get: operatorGetMock },
      OperatorTextConsent: { get: consentGetMock },
      AuditLog: { create: auditCreateMock },
    },
  }),
}));

import { POST } from '@/app/api/admin/send-payout-notices/route';

const send = (body: unknown = { payoutIds: ['p1'] }) =>
  POST({ headers: new Headers({ authorization: 'Bearer token-value' }), json: async () => body } as any);

const sentTexts = () => smsSendMock.mock.calls.map(([command]) => command.input);
const audits = () => auditCreateMock.mock.calls.map(([input]) => ({ ...input, details: JSON.parse(input.details) }));

const payout = (id: string, operatorSub: string, extra: Record<string, unknown> = {}) => ({
  id, operatorSub, customerId: 'cust-1', amount: 1234.5, periodStartDate: '2026-10-01', periodEndDate: '2026-10-31', status: 'pending', ...extra,
});

describe('send payout notices API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    verifyMock.mockResolvedValue({ sub: 'sub-admin-1', 'cognito:groups': ['administrator'] });
    Object.assign(customOutputs, { branchName: 'main', smsConfigurationSetName: 'nulldevice-sms-main', smsSenderId: 'NULLDEVICE' });
    delete process.env.SMS_TEST_NUMBERS;

    payoutGetMock.mockImplementation(async ({ id }: { id: string }) => ({ data: payout(id, id === 'p2' ? 'op-2' : 'op-1') }));
    customerGetMock.mockResolvedValue({ data: { id: 'cust-1', name: 'Acme Supplies' } });
    operatorGetMock.mockImplementation(async ({ id }: { id: string }) => ({
      data: { id, phone: id === 'op-2' ? '0498 765 432' : '0412 345 678' },
    }));
    consentGetMock.mockImplementation(async ({ id }: { id: string }) => ({
      data: {
        id, textConsent: 'yes', textConsentScope: TEXT_CONSENT_SCOPE,
        textConsentMobile: id === 'op-2' ? '+61498765432' : '+61412345678',
      },
    }));
    smsSendMock.mockResolvedValue({ MessageId: 'sms-1' });
    auditCreateMock.mockResolvedValue({ data: {} });
  });

  it('refuses anyone who is not an administrator', async () => {
    verifyMock.mockResolvedValue({ sub: 'sub-op-1', 'cognito:groups': ['operator'] });
    const res = await send();
    expect(res.status).toBe(403);
    expect(smsSendMock).not.toHaveBeenCalled();
  });

  it('needs at least one payout id', async () => {
    expect((await send({ payoutIds: [] })).status).toBe(400);
    expect((await send({})).status).toBe(400);
    expect((await send({ payoutIds: [7] })).status).toBe(400);
  });

  it('texts the Operator the Customer and period, never the amount', async () => {
    const body = await (await send()).json();
    expect(body.results).toEqual([{ payoutId: 'p1', operatorSub: 'op-1', status: 'sent', to: '0412 345 678' }]);
    expect(sentTexts()).toEqual([
      expect.objectContaining({
        DestinationPhoneNumber: '+61412345678',
        OriginationIdentity: 'NULLDEVICE',
        MessageType: 'TRANSACTIONAL',
        ConfigurationSetName: 'nulldevice-sms-main',
        MessageBody: expect.stringMatching(/^NullDevice: A payout for Acme Supplies, 1 Oct - 31 Oct, is ready\. https:\/\/.+\/operator\/payouts$/),
      }),
    ]);
    expect(sentTexts()[0].MessageBody).not.toMatch(/1234|\$/);
  });

  it('gives each Operator their own outcome and still texts the rest when one is skipped', async () => {
    consentGetMock.mockImplementation(async ({ id }: { id: string }) =>
      id === 'op-2' ? { data: null } : { data: { id, textConsent: 'yes', textConsentMobile: '+61412345678', textConsentScope: TEXT_CONSENT_SCOPE } }
    );
    const body = await (await send({ payoutIds: ['p1', 'p2'] })).json();
    expect(body.results).toEqual([
      expect.objectContaining({ payoutId: 'p1', status: 'sent' }),
      { payoutId: 'p2', operatorSub: 'op-2', status: 'skipped', reason: "Text not sent: the Operator hasn't agreed to texts" },
    ]);
    expect(smsSendMock).toHaveBeenCalledTimes(1);
  });

  it('reports an Operator with no mobile as skipped', async () => {
    operatorGetMock.mockResolvedValue({ data: { id: 'op-1', phone: null } });
    const body = await (await send()).json();
    expect(body.results[0]).toMatchObject({ status: 'skipped', reason: 'Text not sent: the Operator has no mobile number' });
  });

  it('reports a failed send and carries on with the next Payout', async () => {
    smsSendMock.mockRejectedValueOnce(new Error('throttled')).mockResolvedValueOnce({ MessageId: 'sms-2' });
    const res = await send({ payoutIds: ['p1', 'p2'] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results.map((r: { status: string }) => r.status)).toEqual(['failed', 'sent']);
    expect(body.results[0].reason).toContain('throttled');
  });

  it('carries on with the next Payout when reading one fails outright', async () => {
    operatorGetMock.mockRejectedValueOnce(new Error('network down'));
    const res = await send({ payoutIds: ['p1', 'p2'] });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results).toEqual([
      { payoutId: 'p1', operatorSub: 'op-1', status: 'failed', reason: 'Text not sent: network down' },
      expect.objectContaining({ payoutId: 'p2', status: 'sent' }),
    ]);
  });

  it('texts a repeated Payout id once', async () => {
    const body = await (await send({ payoutIds: ['p1', 'p1'] })).json();
    expect(body.results).toHaveLength(1);
    expect(smsSendMock).toHaveBeenCalledTimes(1);
  });

  it('refuses a batch too big to finish before the request is cut off', async () => {
    const res = await send({ payoutIds: Array.from({ length: 51 }, (_, i) => `p${i}`) });
    expect(res.status).toBe(400);
    expect(smsSendMock).not.toHaveBeenCalled();
  });

  it('never texts for a Payout imported from history', async () => {
    payoutGetMock.mockResolvedValue({ data: payout('p1', 'op-1', { routeId: 'route-9' }) });
    const body = await (await send()).json();
    expect(body.results[0]).toEqual({
      payoutId: 'p1', operatorSub: 'op-1', status: 'skipped', reason: 'Text not sent: Payouts imported from history are never texted',
    });
    expect(smsSendMock).not.toHaveBeenCalled();
  });

  it('reports a Payout that cannot be found without texting anyone', async () => {
    payoutGetMock.mockResolvedValue({ data: null });
    const body = await (await send()).json();
    expect(body.results).toEqual([{ payoutId: 'p1', operatorSub: null, status: 'failed', reason: 'Payout not found' }]);
    expect(smsSendMock).not.toHaveBeenCalled();
  });

  it('only texts test numbers off production', async () => {
    Object.assign(customOutputs, { branchName: 'development' });
    process.env.SMS_TEST_NUMBERS = '0499 111 222';
    const body = await (await send()).json();
    expect(body.results[0]).toMatchObject({ status: 'skipped', reason: 'Text not sent: development only texts test numbers' });
    expect(smsSendMock).not.toHaveBeenCalled();
  });

  it('records one audit entry per attempt, skips included, with the administrator as actor', async () => {
    consentGetMock.mockImplementation(async ({ id }: { id: string }) =>
      id === 'op-2' ? { data: null } : { data: { id, textConsent: 'yes', textConsentMobile: '+61412345678', textConsentScope: TEXT_CONSENT_SCOPE } }
    );
    await send({ payoutIds: ['p1', 'p2'] });
    const entries = audits();
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      operatorId: 'sub-admin-1', customerId: 'cust-1', resourceType: 'operator', resourceId: 'op-1',
      action: 'payout.notice_texted', status: 'success',
      details: { payoutId: 'p1', text: { status: 'sent' } },
    });
    expect(entries[1]).toMatchObject({
      resourceId: 'op-2', action: 'payout.notice_texted', status: 'failure',
      details: { payoutId: 'p2', text: { status: 'skipped' } },
    });
    expect(JSON.stringify(entries)).not.toContain('345');
    expect(JSON.stringify(entries)).not.toContain('1234');
  });

  it('still answers when an audit entry cannot be written', async () => {
    auditCreateMock.mockResolvedValue({ errors: [{ message: 'boom' }] });
    const res = await send();
    expect(res.status).toBe(200);
    expect((await res.json()).results[0].status).toBe('sent');
  });
});
