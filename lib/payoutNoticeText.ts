/**
 * The text a Payout Notice sends (CONTEXT.md, ADR 0017). It names the Customer
 * and the period but never the amount: the sender is one-way and the text shows
 * on a lock screen, so the amount stays behind sign-in. Like the Notify
 * Operator text it fits one SMS, and only the Customer's name is shortened.
 */
import { plainSmsText, SMS_MAX_LENGTH } from './notifyOperatorText';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayAndMonth(date: string | null | undefined): string | null {
  const match = date ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? `${Number(match[3])} ${MONTHS[month - 1]}` : null;
}

/** `2026-10-01`, `2026-10-31` → `1 Oct - 31 Oct`; one day is `7 Oct`; no usable dates is empty. */
export function payoutPeriodText(start: string | null | undefined, end: string | null | undefined): string {
  const from = dayAndMonth(start);
  const to = dayAndMonth(end);
  if (!from || !to) return '';
  return from === to ? from : `${from} - ${to}`;
}

export interface PayoutNoticeTextInput {
  customerName: string;
  periodStartDate?: string | null;
  periodEndDate?: string | null;
  /** The Operator's payouts page, `https://<domain>/operator/payouts`. */
  payoutsLink: string;
}

export function payoutNoticeText(input: PayoutNoticeTextInput): string {
  const period = payoutPeriodText(input.periodStartDate, input.periodEndDate);
  const write = (customer: string) =>
    `NullDevice: A payout for ${customer}${period ? `, ${period},` : ''} is ready. ${input.payoutsLink}`;

  const customer = plainSmsText(input.customerName).trim() || 'a customer';
  const full = write(customer);
  if (full.length <= SMS_MAX_LENGTH) return full;

  const room = customer.length - (full.length - SMS_MAX_LENGTH) - '...'.length;
  return write(`${customer.slice(0, Math.max(room, 1)).trimEnd()}...`);
}
