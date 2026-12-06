'use client';

import { Field } from '@/app/components/ui/forms/Field';
import { Switch } from '@/app/components/ui/forms/Switch';
import { useCurrentUserId } from '@/lib/use-user-groups';
import { useTextConsent } from '@/lib/useTextConsent';

/** Operator's own switch for texts about their Routes and payouts (Text Consent, ADR 0016, ADR 0017). */
export function TextConsentSetting() {
  const userId = useCurrentUserId();
  const { status, state, hasMobile, saving, saveError, answer } = useTextConsent(userId);

  let hint = 'We text your mobile when a Route is assigned to you, and when a payout is raised for you.';
  if (status === 'error') hint = "Couldn't load your answer. Reload to try again.";
  else if (status === 'ready' && !hasMobile) hint = 'Add an Australian mobile number to get texts about your Routes and payouts.';
  else if (status === 'ready' && state === 'unset') hint = 'You haven’t answered yet, so we won’t text you.';

  return (
    <Field label="Texts about your Routes and payouts" htmlFor="settings-text-consent" hint={hint} error={saveError ?? undefined}>
      <Switch
        id="settings-text-consent"
        checked={state === 'yes'}
        disabled={status !== 'ready' || !hasMobile || saving}
        onChange={(event) => void answer(event.target.checked ? 'yes' : 'no')}
        label={state === 'yes' ? 'On' : 'Off'}
      />
    </Field>
  );
}
