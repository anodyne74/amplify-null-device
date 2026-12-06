/**
 * Text Consent (CONTEXT.md, ADR 0016, ADR 0017): an Operator's yes or no to
 * texts about their own work. It belongs to the mobile number it was given for, so what
 * counts is `effectiveTextConsent()`, never the stored answer alone: the
 * answer stands only while the Operator's mobile is the one recorded with it.
 * A replaced or removed number therefore takes the Operator back to unset
 * without anything having to notice the number changed.
 *
 * It likewise belongs to the question it answered: an answer stands only if it
 * carries TEXT_CONSENT_SCOPE. Answers recorded before the question covered
 * payouts carry none, so they read as unset without any row being rewritten.
 */
import { australianMobile } from './operatorMobile';

/** What the question asked (ADR 0017); an answer given under any other wording does not stand. */
export const TEXT_CONSENT_SCOPE = 'routes-and-payouts';

export type TextConsentAnswer = 'yes' | 'no';
export type TextConsentState = TextConsentAnswer | 'unset';

export interface TextConsentRecord {
  id: string;
  phone?: string | null;
  textConsent?: TextConsentAnswer | null;
  textConsentMobile?: string | null;
  textConsentScope?: string | null;
}

export const NO_CONSENT_REASON = {
  /** The skipped-text reason Notify Operator and Payout Notice show. */
  notAgreed: "Text not sent: the Operator hasn't agreed to texts",
  noMobile: 'Add an Australian mobile number before recording a yes',
};

export function effectiveTextConsent(operator: Omit<TextConsentRecord, 'id'> & { id?: string }): TextConsentState {
  const answer = operator.textConsent;
  if (answer !== 'yes' && answer !== 'no') return 'unset';
  if (operator.textConsentScope !== TEXT_CONSENT_SCOPE) return 'unset';
  const current = australianMobile(operator.phone)?.international;
  const given = australianMobile(operator.textConsentMobile)?.international;
  return current && current === given ? answer : 'unset';
}

/**
 * Whether to put the "may we text you?" question to this Operator: they have no
 * current answer and there is a mobile to text. Without a mobile a yes can't be
 * recorded, so the question waits until one is added.
 */
export function shouldAskTextConsent(operator: Omit<TextConsentRecord, 'id'> & { id?: string }): boolean {
  return effectiveTextConsent(operator) === 'unset' && australianMobile(operator.phone) !== null;
}

export interface TextConsentToggle {
  /** The answer the administrator's switch records next. */
  next: TextConsentAnswer;
  /** Turning on needs "the Operator agreed to this, directly"; turning off doesn't. */
  needsAgreement: boolean;
  /** Why the switch can't be used now, if it can't. */
  disabledReason: string | null;
}

/** What the administrator's switch does from the Operator's current state; mirrors planTextConsentChange. */
export function textConsentToggle(state: TextConsentState, hasMobile: boolean): TextConsentToggle {
  if (state === 'yes') return { next: 'no', needsAgreement: false, disabledReason: null };
  return { next: 'yes', needsAgreement: true, disabledReason: hasMobile ? null : NO_CONSENT_REASON.noMobile };
}

export interface TextConsentChangeInput {
  caller: { sub: string; administrator: boolean };
  operator: TextConsentRecord;
  consent: TextConsentAnswer;
  /** An administrator saying the Operator agreed to them directly; needed to turn it on. */
  operatorAgreed?: boolean;
  now: string;
}

export type TextConsentPlan =
  | {
      ok: true;
      next: { textConsent: TextConsentAnswer; textConsentAt: string; textConsentMobile: string; textConsentScope: string };
      details: {
        previous: TextConsentState;
        /** The stored answer when it was given to an earlier question, which `previous` reads as unset (ADR 0017). */
        earlierAnswer?: TextConsentAnswer;
        next: TextConsentAnswer;
        by: 'operator' | 'administrator';
        operatorAgreed?: true;
      };
    }
  | { ok: false; status: 400 | 403; error: string };

export function planTextConsentChange({ caller, operator, consent, operatorAgreed, now }: TextConsentChangeInput): TextConsentPlan {
  const administrator = caller.administrator;
  if (!administrator && caller.sub !== operator.id) {
    return { ok: false, status: 403, error: 'You can only change your own answer' };
  }
  if (administrator && consent === 'yes' && operatorAgreed !== true) {
    return { ok: false, status: 400, error: 'Confirm that the Operator agreed to texts' };
  }
  const mobile = australianMobile(operator.phone);
  if (consent === 'yes' && !mobile) {
    return { ok: false, status: 400, error: NO_CONSENT_REASON.noMobile };
  }
  return {
    ok: true,
    next: {
      textConsent: consent,
      textConsentAt: now,
      // A no without a mobile is held against no number, so it reads as unset once one is added.
      textConsentMobile: mobile?.international ?? '',
      textConsentScope: TEXT_CONSENT_SCOPE,
    },
    details: {
      previous: effectiveTextConsent(operator),
      ...(operator.textConsentScope !== TEXT_CONSENT_SCOPE && (operator.textConsent === 'yes' || operator.textConsent === 'no')
        ? { earlierAnswer: operator.textConsent }
        : {}),
      next: consent,
      by: administrator ? 'administrator' : 'operator',
      ...(administrator && consent === 'yes' ? { operatorAgreed: true as const } : {}),
    },
  };
}
