import { PinpointSMSVoiceV2Client, SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { customOutputs } from '@/lib/amplifyOutputsCustom';
import { australianMobile, maskedMobile } from '@/lib/operatorMobile';
import { NO_MOBILE_REASON, type ChannelResult } from '@/lib/notifyOperatorOutcome';
import { effectiveTextConsent, NO_CONSENT_REASON } from '@/lib/textConsent';
import type { IamDataClient } from '@/lib/server/iamDataClient';

const smsClient = new PinpointSMSVoiceV2Client({ region: process.env.AWS_REGION || 'ap-southeast-2' });

/**
 * The SMS account is shared by every branch, so only production texts any
 * Operator; every other branch texts only the numbers in SMS_TEST_NUMBERS
 * (docs/adr/0010-notify-operator-texts-from-a-registered-sender-name.md). That
 * list comes from the build environment, not amplify_outputs.json, which is
 * served to browsers.
 */
function isTextableHere(international: string): boolean {
  if (customOutputs.branchName === 'main') return true;
  return (process.env.SMS_TEST_NUMBERS || '')
    .split(',')
    .some((raw) => australianMobile(raw)?.international === international);
}

/**
 * Texts one Operator about their own work when they have an Australian mobile,
 * Text Consent (ADR 0016, ADR 0017) and this site may text it. Every text the
 * app sends an Operator goes through here, so the sender, the consent check and
 * the branch gate cannot differ between Notify Operator and Payout Notices.
 * `mobile` is the masked number, for the audit entry.
 */
export async function textOperator(
  client: IamDataClient,
  { operatorSub, body }: { operatorSub?: string | null; body: string }
): Promise<{ result: ChannelResult; mobile?: string }> {
  const { data: operator } = operatorSub
    ? await client.models.Operator.get({ id: operatorSub })
    : { data: null };
  if (!operator?.phone) {
    return { result: { status: 'skipped', reason: NO_MOBILE_REASON } };
  }
  const mobile = australianMobile(operator.phone);
  if (!mobile) {
    return { result: { status: 'skipped', reason: 'Text not sent: the Operator\'s mobile number isn\'t an Australian mobile' } };
  }
  const masked = maskedMobile(mobile);
  // Text Consent (ADR 0016): only an Operator who said yes for this very number. A row
  // that can't be read is treated as no answer rather than guessed at.
  const { data: consent } = await client.models.OperatorTextConsent.get({ id: operator.id });
  const consentState = effectiveTextConsent({
    phone: operator.phone,
    textConsent: consent?.textConsent,
    textConsentMobile: consent?.textConsentMobile,
    textConsentScope: consent?.textConsentScope,
  });
  if (consentState !== 'yes') {
    return { result: { status: 'skipped', reason: NO_CONSENT_REASON.notAgreed }, mobile: masked };
  }
  if (!customOutputs.smsConfigurationSetName) {
    return { result: { status: 'skipped', reason: 'Text not sent: texting isn\'t set up on this site' }, mobile: masked };
  }
  if (!isTextableHere(mobile.international)) {
    return { result: { status: 'skipped', reason: 'Text not sent: development only texts test numbers' }, mobile: masked };
  }

  try {
    const result = await smsClient.send(
      new SendTextMessageCommand({
        DestinationPhoneNumber: mobile.international,
        OriginationIdentity: customOutputs.smsSenderId || 'NULLDEVICE',
        MessageBody: body,
        MessageType: 'TRANSACTIONAL',
        ConfigurationSetName: customOutputs.smsConfigurationSetName,
      })
    );
    console.log(`Text sent to ${masked}, MessageId: ${result.MessageId}`);
    return { result: { status: 'sent', to: mobile.local }, mobile: masked };
  } catch (err) {
    console.error('SMS send failed:', err);
    const errorMessage = err instanceof Error ? err.message : 'Unknown error';
    return { result: { status: 'failed', reason: `Text not sent: ${errorMessage}` }, mobile: masked };
  }
}
