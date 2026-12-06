import { NextRequest, NextResponse } from 'next/server';
import { authorizeIamRequest } from '@/lib/server/authorizeIamRequest';
import { textOperator } from '@/lib/server/textOperator';
import { APP_DOMAIN } from '@/lib/publicAppConfig';
import { recordAudit } from '@/lib/auditLog';
import { payoutNoticeText } from '@/lib/payoutNoticeText';
import type { PayoutNoticeResult } from '@/lib/notifyOperatorOutcome';

/** A batch runs one Payout after another inside one request, and SSR is cut off at about 28 seconds. */
const MAX_PAYOUTS = 50;

/**
 * Texts each Operator a Payout Notice for the Payouts the administrator has
 * just raised (CONTEXT.md, ADR 0017). The browser writes the Payouts straight
 * to AppSync and can't send a text, so it hands the ids here. One text per
 * Payout; consent, mobile and branch rules are textOperator's. A text that
 * fails or is skipped never stops the others, and nothing here touches the
 * Payout itself. Every attempt is audited against the Operator, with the
 * Payout id but never the amount or the number.
 *
 * Body: { payoutIds: string[] }, at most 50. A Payout imported from history (it has a Route) is never
 * texted, whatever the caller sends. Responds { results: PayoutNoticeResult[] }.
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await authorizeIamRequest(request, 'administrator');
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const { client, claims } = auth;

    const body = (await request.json()) as { payoutIds?: unknown };
    const ids = body.payoutIds;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === 'string' && id)) {
      return NextResponse.json({ error: 'payoutIds must be a list of Payout ids' }, { status: 400 });
    }
    const payoutIds = [...new Set(ids as string[])];
    if (payoutIds.length > MAX_PAYOUTS) {
      return NextResponse.json({ error: `Send at most ${MAX_PAYOUTS} payouts at a time` }, { status: 400 });
    }

    const appBaseUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || `https://${APP_DOMAIN}`).replace(/\/$/, '');
    const payoutsLink = `${appBaseUrl}/operator/payouts`;
    const customerNames = new Map<string, string>();

    const noticeFor = async (payoutId: string): Promise<PayoutNoticeResult> => {
      const { data: payout } = await client.models.OperatorPayout.get({ id: payoutId });
      if (!payout) return { payoutId, operatorSub: null, status: 'failed', reason: 'Payout not found' };

      let text: Awaited<ReturnType<typeof textOperator>>;
      if (payout.routeId) {
        text = { result: { status: 'skipped', reason: 'Text not sent: Payouts imported from history are never texted' } };
      } else {
        if (!customerNames.has(payout.customerId)) {
          const { data: customer } = await client.models.Customer.get({ id: payout.customerId });
          customerNames.set(payout.customerId, customer?.name ?? '');
        }
        try {
          text = await textOperator(client, {
            operatorSub: payout.operatorSub,
            body: payoutNoticeText({
              customerName: customerNames.get(payout.customerId) ?? '',
              periodStartDate: payout.periodStartDate,
              periodEndDate: payout.periodEndDate,
              payoutsLink,
            }),
          });
        } catch (err) {
          console.error('Payout Notice text failed:', err);
          const reason = err instanceof Error ? err.message : 'Unknown error';
          text = { result: { status: 'failed', reason: `Text not sent: ${reason}` } };
        }
      }

      const audit = await recordAudit(client, {
        actor: claims.sub,
        customerId: payout.customerId,
        eventType: 'data_access',
        resource: { type: 'operator', id: payout.operatorSub },
        action: 'payout.notice_texted',
        ...(text.result.status === 'sent' ? {} : { failure: text.result.reason }),
        details: { payoutId, text: { ...text.result, ...(text.mobile ? { to: text.mobile } : {}) } },
      });
      if (!audit.ok) console.error('Payout Notice audit entry not written:', audit.errors);

      return { payoutId, operatorSub: payout.operatorSub, ...text.result };
    };

    const results: PayoutNoticeResult[] = [];
    for (const payoutId of payoutIds) {
      // One Payout failing outright (a read that throws) must not stop the Operators after it.
      results.push(
        await noticeFor(payoutId).catch((err): PayoutNoticeResult => {
          console.error('Payout Notice failed:', err);
          return { payoutId, operatorSub: null, status: 'failed', reason: 'Text not sent: could not read the Payout' };
        })
      );
    }

    return NextResponse.json({ results });
  } catch (err) {
    console.error('Unexpected error in send-payout-notices:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
