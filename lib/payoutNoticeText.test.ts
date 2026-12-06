import { payoutNoticeText, payoutPeriodText } from './payoutNoticeText';
import { isSingleSms, SMS_MAX_LENGTH } from './notifyOperatorText';

const link = 'https://nulldevice.dev/operator/payouts';
const base = { customerName: 'Acme Supplies', periodStartDate: '2026-10-01', periodEndDate: '2026-10-31', payoutsLink: link };

describe('payoutPeriodText', () => {
  it('writes a period as day and month', () => {
    expect(payoutPeriodText('2026-10-01', '2026-10-31')).toBe('1 Oct - 31 Oct');
  });

  it('writes a one-day period as one date', () => {
    expect(payoutPeriodText('2026-10-07', '2026-10-07')).toBe('7 Oct');
  });

  it('keeps both months when the period crosses the year end', () => {
    expect(payoutPeriodText('2026-12-28', '2027-01-03')).toBe('28 Dec - 3 Jan');
  });

  it('is empty when a date is missing or not a date', () => {
    expect(payoutPeriodText(null, '2026-10-31')).toBe('');
    expect(payoutPeriodText('2026-10-01', undefined)).toBe('');
    expect(payoutPeriodText('soon', '2026-10-31')).toBe('');
  });
});

describe('payoutNoticeText', () => {
  it('names the Customer and the period and links to the payouts page', () => {
    expect(payoutNoticeText(base)).toBe(
      'NullDevice: A payout for Acme Supplies, 1 Oct - 31 Oct, is ready. https://nulldevice.dev/operator/payouts'
    );
  });

  it('leaves the period out when the Payout has none', () => {
    expect(payoutNoticeText({ ...base, periodStartDate: null })).toBe(
      'NullDevice: A payout for Acme Supplies is ready. https://nulldevice.dev/operator/payouts'
    );
  });

  it('falls back to "a customer" when the Customer has no name', () => {
    expect(payoutNoticeText({ ...base, customerName: '  ' })).toContain('A payout for a customer, 1 Oct - 31 Oct,');
  });

  it('shortens only the Customer to stay within one SMS', () => {
    const text = payoutNoticeText({ ...base, customerName: 'The Very Long Named Property Maintenance And Signage Company Of Greater Sydney Pty Ltd Trading As Something Else Entirely' });
    expect(text.length).toBeLessThanOrEqual(SMS_MAX_LENGTH);
    expect(text).toContain('...');
    expect(text.endsWith(`1 Oct - 31 Oct, is ready. ${link}`)).toBe(true);
  });

  it('swaps characters outside the basic SMS alphabet so it stays one SMS', () => {
    const text = payoutNoticeText({ ...base, customerName: 'O’Brien – Signs “R” Us 🚚' });
    expect(isSingleSms(text)).toBe(true);
    expect(text).toContain("O'Brien - Signs \"R\" Us");
  });

  it('never carries an amount', () => {
    expect(payoutNoticeText(base)).not.toMatch(/\$|\d+\.\d\d/);
  });
});
