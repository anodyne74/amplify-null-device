'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { callApi } from '@/lib/apiClient';
import OperatorRoute from '@/app/components/OperatorRoute';
import LoadingSpinner from '@/app/components/LoadingSpinner';
import PageHeader from '@/app/administrator/components/PageHeader';
import { Card } from '@/app/components/ui/core/Card';
import { Button } from '@/app/components/ui/core/Button';
import { Badge } from '@/app/components/ui/core/Badge';
import { Checkbox } from '@/app/components/ui/forms/Checkbox';
import { Avatar } from '@/app/components/ui/core/Avatar';
import { Field } from '@/app/components/ui/forms/Field';
import { Input } from '@/app/components/ui/forms/Input';
import { Select } from '@/app/components/ui/forms/Select';
import { Switch } from '@/app/components/ui/forms/Switch';
import { StatTile } from '@/app/components/ui/data/StatTile';
import { DataTable, type DataColumn } from '@/app/components/ui/data/DataTable';
import { listOperators } from '@/lib/queries/ListOperators';
import { updateOperator } from '@/lib/queries/UpdateOperator';
import { listOperatorTextConsents } from '@/lib/queries/ListOperatorTextConsents';
import { effectiveTextConsent, textConsentToggle, TEXT_CONSENT_SCOPE, type TextConsentAnswer, type TextConsentState } from '@/lib/textConsent';
import { australianMobile, mobileForDisplay, mobileToStore } from '@/lib/operatorMobile';
import { getDateGroup } from '@/lib/aggregateRouteData';
import { formatDurationCompact } from '@/lib/dashboardAnalytics';
import { summarizeRoutesStopsThisMonth, summarizeAverageRouteDuration } from '@/lib/adminDashboardOverview';
import type { BillingCycle, Operator, OperatorStatus, Route } from '@/amplify/types';
import styles from './page.module.css';
import { listAllRoutes, listAllStops } from '@/lib/routes';
import { listAllCustomers } from '@/lib/customers';

type CognitoOperator = {
  id?: string;
  name?: string;
  email?: string;
  createdAt?: string;
};

type CustomerSummary = { id: string; name: string };

type StopSummary = { id: string; routeId?: string | null };

// A Driver is an Operator record joined to its Cognito identity — see the
// Operator model's doc comment in amplify/data/resource.ts: Driver and
// Operator are the same person/record. Cognito is the source of truth for
// who exists (name/email/login); the Operator DynamoDB row carries the
// driver-specific profile fields this screen edits.
type Driver = {
  id: string;
  name: string;
  email: string;
  phone: string;
  vehicleAndRego: string;
  status: OperatorStatus;
  driverSplitPercent: number | '';
  payCycle: BillingCycle;
  paySplitOnCompletedStopsOnly: boolean;
  assignedCustomerIds: string[];
  /** The mobile as last saved; edits in the Mobile box don't count until saved. */
  savedPhone: string;
  /** The stored Text Consent answer and the mobile it was given for (the answer in force is `textConsent`). */
  storedConsent: { textConsent?: TextConsentAnswer | null; textConsentMobile?: string | null; textConsentScope?: string | null };
  /** Text Consent in force now (CONTEXT.md): unset once the number has changed. */
  textConsent: TextConsentState;
};

const TEXT_CONSENT_LABEL: Record<TextConsentState, string> = { yes: 'Yes', no: 'No', unset: 'Not yet asked' };
const TEXT_CONSENT_TONE: Record<TextConsentState, 'success' | 'neutral' | 'warning'> = {
  yes: 'success',
  no: 'neutral',
  unset: 'warning',
};

const PAY_CYCLES: BillingCycle[] = ['weekly', 'fortnightly', 'monthly'];

type StoredConsent = Driver['storedConsent'];

function toDriver(cognitoUser: CognitoOperator, record?: Operator, storedConsent: StoredConsent = {}): Driver {
  return {
    id: cognitoUser.id || record?.id || '',
    name: record?.name || cognitoUser.name || 'Unknown operator',
    email: record?.email || cognitoUser.email || '',
    phone: mobileForDisplay(record?.phone),
    vehicleAndRego: record?.vehicleAndRego || '',
    status: record?.status || 'onboarding',
    driverSplitPercent: record?.driverSplitPercent ?? '',
    payCycle: record?.payCycle || 'fortnightly',
    paySplitOnCompletedStopsOnly: record?.paySplitOnCompletedStopsOnly ?? true,
    assignedCustomerIds: record?.assignedCustomerIds || [],
    savedPhone: record?.phone ?? '',
    storedConsent,
    textConsent: effectiveTextConsent({ phone: record?.phone, ...storedConsent }),
  };
}

function statusTone(status: OperatorStatus): 'success' | 'warning' | 'neutral' {
  if (status === 'active') return 'success';
  if (status === 'onboarding') return 'warning';
  return 'neutral';
}

function statusLabel(status: OperatorStatus): string {
  return status === 'active' ? 'Active' : status === 'onboarding' ? 'Onboarding' : 'Inactive';
}

export default function AdministratorDriversPage() {
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [customers, setCustomers] = useState<CustomerSummary[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [stops, setStops] = useState<StopSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [assignCustomerId, setAssignCustomerId] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [invitePending, setInvitePending] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteSuccess, setInviteSuccess] = useState<string | null>(null);
  const [resendPending, setResendPending] = useState(false);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [consentPending, setConsentPending] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [confirmingOn, setConfirmingOn] = useState(false);
  const [agreed, setAgreed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersPayload, operatorsResult, consentsResult, customersResult, routesResult, stopsResult] = await Promise.all([
        callApi('/api/admin/users', { action: 'listUsersInGroup', groupName: 'operator' }),
        listOperators(),
        listOperatorTextConsents(),
        listAllCustomers().catch(() => []),
        listAllRoutes(),
        listAllStops(),
      ]);

      const cognitoOperators = (usersPayload.users as CognitoOperator[]) || [];
      const records = operatorsResult as Operator[];
      const recordsById = new Map(records.map((r) => [r.id, r]));
      const consentsById = new Map(
        consentsResult.map((c) => [
          c.id,
          {
            textConsent: c.textConsent as TextConsentAnswer | null,
            textConsentMobile: c.textConsentMobile,
            textConsentScope: c.textConsentScope,
          },
        ])
      );

      const merged = cognitoOperators
        .filter((u) => u.id)
        .map((u) => toDriver(u, recordsById.get(u.id!), consentsById.get(u.id!)))
        .sort((a, b) => a.name.localeCompare(b.name));

      setDrivers(merged);
      setCustomers(customersResult as CustomerSummary[]);
      setRoutes(routesResult as unknown as Route[]);
      setStops(stopsResult as StopSummary[]);
      setSelectedId((current) => (current && merged.some((d) => d.id === current) ? current : merged[0]?.id || ''));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load operators.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // A half-made "turn texts on" belongs to the Operator it was started for.
  useEffect(() => {
    setConfirmingOn(false);
    setAgreed(false);
    setConsentError(null);
  }, [selectedId]);

  const selected = useMemo(() => drivers.find((d) => d.id === selectedId) || null, [drivers, selectedId]);

  const updateSelected = (patch: Partial<Driver>) => {
    if (!selected) return;
    setDrivers((prev) => prev.map((d) => (d.id === selected.id ? { ...d, ...patch } : d)));
  };

  const persist = async (id: string, updates: Partial<Driver>, appliedFields: Parameters<typeof updateOperator>[1]) => {
    setSaving(true);
    setSaveError(null);
    setSaveWarning(null);
    try {
      await updateOperator(id, appliedFields);
      setDrivers((prev) => prev.map((d) => (d.id === id ? { ...d, ...updates } : d)));
    } catch {
      setSaveError('Could not save that change.');
    }
    setSaving(false);
  };

  const handleSaveDriver = async () => {
    if (!selected) return;
    const mobile = mobileToStore(selected.phone);
    if (!mobile.ok) {
      setSaveError(mobile.error);
      return;
    }
    setSaving(true);
    await persist(
      selected.id,
      {
        phone: mobileForDisplay(mobile.phone),
        savedPhone: mobile.phone ?? '',
        // A different or removed number takes the answer back to not yet asked.
        textConsent: effectiveTextConsent({ phone: mobile.phone, ...selected.storedConsent }),
      },
      {
        phone: mobile.phone,
        vehicleAndRego: selected.vehicleAndRego || undefined,
        driverSplitPercent: selected.driverSplitPercent === '' ? undefined : Number(selected.driverSplitPercent),
        payCycle: selected.payCycle,
        paySplitOnCompletedStopsOnly: selected.paySplitOnCompletedStopsOnly,
      }
    );
  };

  const handleDeactivate = async () => {
    if (!selected) return;
    await persist(selected.id, { status: 'inactive' }, { status: 'inactive' });
  };

  const handleAssignCustomer = async () => {
    if (!selected || !assignCustomerId) return;
    if (selected.assignedCustomerIds.includes(assignCustomerId)) return;
    const nextIds = [...selected.assignedCustomerIds, assignCustomerId];
    await persist(selected.id, { assignedCustomerIds: nextIds }, { assignedCustomerIds: nextIds });
    setAssignCustomerId('');
  };

  const handleRemoveCustomer = async (customerId: string) => {
    if (!selected) return;
    const nextIds = selected.assignedCustomerIds.filter((id) => id !== customerId);
    await persist(selected.id, { assignedCustomerIds: nextIds }, { assignedCustomerIds: nextIds });
  };

  const handleTextConsent = async (consent: TextConsentAnswer) => {
    if (!selected) return;
    setConsentPending(true);
    setConsentError(null);
    try {
      await callApi('/api/operator/text-consent', {
        consent,
        operatorId: selected.id,
        ...(consent === 'yes' ? { operatorAgreed: true } : {}),
      });
      const mobile = australianMobile(selected.savedPhone);
      setDrivers((prev) =>
        prev.map((d) =>
          d.id === selected.id
            ? {
                ...d,
                textConsent: consent,
                storedConsent: { textConsent: consent, textConsentMobile: mobile?.international ?? '', textConsentScope: TEXT_CONSENT_SCOPE },
              }
            : d
        )
      );
      setAgreed(false);
      setConfirmingOn(false);
    } catch (e) {
      setConsentError(e instanceof Error ? e.message : 'Could not save that change.');
    }
    setConsentPending(false);
  };

  const handleInviteDriver = async () => {
    const email = inviteEmail.trim();
    if (!email) {
      setInviteError('Operator email is required.');
      return;
    }

    setInvitePending(true);
    setInviteError(null);
    setInviteSuccess(null);

    try {
      const result = await callApi('/api/admin/users', {
        action: 'createUser',
        email,
        name: inviteName.trim() || undefined,
        groupName: 'operator',
      });

      setInviteSuccess(
        result.created
          ? result.emailSent
            ? 'Invited. They’ll get an email with a link to set their password.'
            : 'Login created, but the invitation email could not be sent. Ask them to use "Forgot password" to get access.'
          : 'Already had a login. Added them to the operator group.'
      );
      setInviteEmail('');
      setInviteName('');
      await load();
    } catch (e) {
      setInviteError(e instanceof Error ? e.message : 'Could not invite that operator.');
    }

    setInvitePending(false);
  };

  const handleResendInvite = async () => {
    if (!selected) return;
    setResendPending(true);
    setResendMessage(null);
    setSaveError(null);
    try {
      const result = await callApi('/api/admin/users', {
        action: 'resendInvite',
        email: selected.email,
        groupName: 'operator',
        name: selected.name,
      });
      setResendMessage(
        result.emailSent
          ? `Invitation resent to ${selected.email}.`
          : `Invitation reset for ${selected.email}, but the email could not be sent. Ask them to use "Forgot password".`
      );
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Could not resend that invite.');
    }
    setResendPending(false);
  };

  const customerName = (id: string) => customers.find((c) => c.id === id)?.name ?? id.slice(0, 8);
  const unassignedCustomers = customers.filter((c) => !selected?.assignedCustomerIds.includes(c.id));

  const activeCount = drivers.filter((d) => d.status === 'active').length;
  const onboardingCount = drivers.filter((d) => d.status === 'onboarding').length;
  const splitValues = drivers.map((d) => d.driverSplitPercent).filter((v): v is number => v !== '');
  const avgSplit = splitValues.length > 0 ? splitValues.reduce((sum, v) => sum + v, 0) / splitValues.length : null;

  const routesStops = useMemo(() => summarizeRoutesStopsThisMonth(routes, stops), [routes, stops]);
  const avgDuration = useMemo(() => summarizeAverageRouteDuration(routes, stops), [routes, stops]);

  // Routes assigned to each driver this calendar month, for the "N routes
  // this month" hint in the detail panel below.
  const routesThisMonthByDriver = useMemo(() => {
    const thisMonthKey = getDateGroup(new Date().toISOString(), 'month');
    const counts = new Map<string, number>();
    routes.forEach((route) => {
      const date = route.actualEndTime || route.actualStartTime || route.createdAt;
      if (!date || !route.assignedOperatorSub) return;
      if (getDateGroup(date, 'month') !== thisMonthKey) return;
      counts.set(route.assignedOperatorSub, (counts.get(route.assignedOperatorSub) || 0) + 1);
    });
    return counts;
  }, [routes]);

  const columns: DataColumn<Driver>[] = [
    {
      key: 'name',
      header: 'Operator',
      render: (row) => (
        <div className={styles.driverCell}>
          <Avatar name={row.name} size="sm" />
          <div>
            <div className={styles.driverCellName}>{row.name}</div>
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge tone={statusTone(row.status)} dot>
          {statusLabel(row.status)}
        </Badge>
      ),
    },
    { key: 'vehicle', header: 'Vehicle', render: (row) => row.vehicleAndRego || '—' },
    {
      key: 'split',
      header: 'Split',
      align: 'right',
      render: (row) => (row.driverSplitPercent === '' ? '—' : `${row.driverSplitPercent}%`),
    },
    {
      key: 'texts',
      header: 'Texts',
      render: (row) => (
        <Badge tone={TEXT_CONSENT_TONE[row.textConsent]} dot>
          {TEXT_CONSENT_LABEL[row.textConsent]}
        </Badge>
      ),
    },
    {
      key: 'covers',
      header: 'Covers',
      render: (row) =>
        row.assignedCustomerIds.length === 0
          ? 'Unassigned'
          : `${row.assignedCustomerIds.length} customer${row.assignedCustomerIds.length === 1 ? '' : 's'}`,
    },
    {
      key: 'action',
      header: '',
      width: 120,
      align: 'right',
      render: (row) => (
        <Button
          type="button"
          variant={row.id === selectedId ? 'secondary' : 'ghost'}
          size="sm"
          aria-label={`Configure ${row.name}`}
          onClick={() => setSelectedId(row.id)}
        >
          {row.id === selectedId ? 'Configuring' : 'Configure'}
        </Button>
      ),
    },
  ];

  return (
    <OperatorRoute requireAdmin>
      <div className={styles.page}>
        <PageHeader
          title="Operators"
          subtitle="Roster, vehicles and pay split for everyone in the operator group"
        />

        {error && (
          <div className={styles.errorBanner} role="alert" aria-live="assertive">
            {error}
          </div>
        )}

        <div className={styles.statsGrid}>
          <StatTile label="Operators active" value={activeCount} caption={`${onboardingCount} onboarding`} icon="truck" />
          <StatTile
            label="Routes this month"
            value={loading ? '…' : routesStops.currentRoutes}
            delta={loading ? undefined : `${routesStops.deltaPercent}%`}
            direction={loading ? 'flat' : routesStops.direction}
            caption={`${routesStops.stopsServiced.toLocaleString()} stops serviced`}
            icon="route"
          />
          <StatTile
            label="Avg operator split"
            value={avgSplit === null ? '—' : `${avgSplit.toFixed(1)}%`}
            caption="of what we bill"
            icon="chart-column"
          />
          <StatTile
            label="Average route duration"
            value={loading || avgDuration.currentAverageMinutes === null ? '—' : formatDurationCompact(avgDuration.currentAverageMinutes)}
            delta={loading || avgDuration.currentAverageMinutes === null ? undefined : `${avgDuration.deltaPercent}%`}
            direction={loading ? 'flat' : avgDuration.direction}
            caption={
              avgDuration.averageStopsPerRoute === null
                ? 'No completed routes yet'
                : `${avgDuration.averageStopsPerRoute.toFixed(1)} stops per route`
            }
            icon="timer"
          />
        </div>

        <Card title="Invite an operator" subtitle="They’ll get a login in the operator group and show up below as onboarding.">
          <div className={styles.form}>
            {inviteError && (
              <div className={styles.errorBanner} role="alert" aria-live="assertive">
                {inviteError}
              </div>
            )}
            {inviteSuccess && (
              <div className={styles.successBanner} role="status" aria-live="polite">
                {inviteSuccess}
              </div>
            )}
            <div className={styles.inviteForm}>
              <Field label="Email" htmlFor="invite-driver-email" className={styles.inviteField}>
                <Input
                  id="invite-driver-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="operator@nulldevice.dev"
                  disabled={invitePending}
                  aria-label="Email for new operator"
                />
              </Field>
              <Field label="Display Name" htmlFor="invite-driver-name" className={styles.inviteField}>
                <Input
                  id="invite-driver-name"
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="Display name (optional)"
                  disabled={invitePending}
                  aria-label="Optional display name for new operator"
                />
              </Field>
              <Button
                type="button"
                iconLeft="plus"
                loading={invitePending}
                disabled={invitePending || !inviteEmail.trim()}
                onClick={() => void handleInviteDriver()}
              >
                {invitePending ? 'Sending...' : 'Send invite'}
              </Button>
            </div>
          </div>
        </Card>

        <Card title="Operators" subtitle="Pick an operator to configure their roster, vehicle and split" padded={false}>
          {loading ? (
            <div style={{ padding: 'var(--space-6)' }}>
              <LoadingSpinner message="Loading operators..." />
            </div>
          ) : (
            <DataTable columns={columns} rows={drivers} empty="No operators yet. Invite one above." />
          )}
        </Card>

        {selected && (
          <Card title={selected.name} subtitle="Operator setup">
            <div className={styles.detailLayout}>
              <div className={styles.form}>
                {saveError && <p className="nd-badge nd-badge--danger">{saveError}</p>}
                {saveWarning && (
                  <p className="nd-badge nd-badge--warning" role="status">
                    {saveWarning}
                  </p>
                )}
                <div className={styles.formRow}>
                  <Badge tone={statusTone(selected.status)} dot>
                    {statusLabel(selected.status)}
                  </Badge>
                  <span className={styles.formHint}>
                    {routesThisMonthByDriver.get(selected.id) || 0} routes this month · {selected.assignedCustomerIds.length}{' '}
                    customer(s) assigned
                  </span>
                </div>
                <div className={styles.formGrid}>
                  <Field label="Mobile" htmlFor="driver-phone">
                    <Input
                      id="driver-phone"
                      value={selected.phone}
                      onChange={(e) => updateSelected({ phone: e.target.value })}
                    />
                  </Field>
                  <Field label="Email" htmlFor="driver-email">
                    <Input id="driver-email" value={selected.email} disabled />
                  </Field>
                </div>
                <Field label="Vehicle and rego" htmlFor="driver-vehicle">
                  <Input
                    id="driver-vehicle"
                    value={selected.vehicleAndRego}
                    onChange={(e) => updateSelected({ vehicleAndRego: e.target.value })}
                  />
                </Field>
                {resendMessage && (
                  <p className={styles.formHint} role="status" aria-live="polite">
                    {resendMessage}
                  </p>
                )}
                <div className={styles.form}>
                  <span className={styles.sectionHeading}>Texts about Routes and payouts</span>
                  <div className={styles.formRow}>
                    <Badge tone={TEXT_CONSENT_TONE[selected.textConsent]} dot>
                      {TEXT_CONSENT_LABEL[selected.textConsent]}
                    </Badge>
                    {selected.textConsent === 'unset' && <span className={styles.formHint}>Counts as no until they answer.</span>}
                  </div>
                  {consentError && <p className="nd-badge nd-badge--danger">{consentError}</p>}
                  {(() => {
                    const toggle = textConsentToggle(selected.textConsent, australianMobile(selected.savedPhone) !== null);
                    if (!toggle.needsAgreement) {
                      return (
                        <div>
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            loading={consentPending}
                            disabled={consentPending}
                            onClick={() => void handleTextConsent(toggle.next)}
                          >
                            Turn texts off
                          </Button>
                        </div>
                      );
                    }
                    if (toggle.disabledReason) return <span className={styles.formHint}>{toggle.disabledReason}</span>;
                    if (!confirmingOn) {
                      return (
                        <div>
                          <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmingOn(true)}>
                            Turn texts on
                          </Button>
                        </div>
                      );
                    }
                    return (
                      <>
                        <Checkbox
                          checked={agreed}
                          onChange={(e) => setAgreed(e.target.checked)}
                          label="The Operator agreed to this, directly"
                        />
                        <div className={styles.formActions}>
                          <Button
                            type="button"
                            size="sm"
                            loading={consentPending}
                            disabled={!agreed || consentPending}
                            onClick={() => void handleTextConsent(toggle.next)}
                          >
                            Record yes
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={consentPending}
                            onClick={() => {
                              setConfirmingOn(false);
                              setAgreed(false);
                            }}
                          >
                            Cancel
                          </Button>
                        </div>
                      </>
                    );
                  })()}
                </div>
                <div className={styles.formActions}>
                  <Button type="button" loading={saving} disabled={saving} onClick={() => void handleSaveDriver()}>
                    Save operator
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={saving || selected.status === 'inactive'}
                    onClick={() => void handleDeactivate()}
                  >
                    Deactivate
                  </Button>
                  {selected.status === 'onboarding' && (
                    <Button
                      type="button"
                      variant="secondary"
                      iconLeft="send"
                      loading={resendPending}
                      disabled={resendPending}
                      onClick={() => void handleResendInvite()}
                    >
                      Resend invite
                    </Button>
                  )}
                </div>
              </div>

              <div className={styles.detailSide}>
                <div className={styles.form}>
                  <span className={styles.sectionHeading}>Pay split</span>
                  <div className={styles.callout}>
                    Not yet applied to payouts. Payout calculations still use the customer&apos;s rate-card split for
                    every operator on that customer&apos;s routes. Captured here ahead of per-operator overrides.
                  </div>
                  <div className={styles.formGrid}>
                    <Field label="Operator split" hint="Percentage of each billed line" htmlFor="driver-split">
                      <Input
                        id="driver-split"
                        type="number"
                        min={0}
                        max={100}
                        value={selected.driverSplitPercent}
                        onChange={(e) =>
                          updateSelected({ driverSplitPercent: e.target.value === '' ? '' : Number(e.target.value) })
                        }
                      />
                    </Field>
                    <Field label="Pay cycle" htmlFor="driver-pay-cycle">
                      <Select
                        id="driver-pay-cycle"
                        value={selected.payCycle}
                        onChange={(e) => updateSelected({ payCycle: e.target.value as BillingCycle })}
                      >
                        {PAY_CYCLES.map((cycle) => (
                          <option key={cycle} value={cycle}>
                            {cycle[0].toUpperCase() + cycle.slice(1)}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  </div>
                  <Switch
                    checked={selected.paySplitOnCompletedStopsOnly}
                    onChange={(e) => updateSelected({ paySplitOnCompletedStopsOnly: e.target.checked })}
                    label="Pay on completed stops only"
                  />
                </div>

                <div className={`${styles.form} ${styles.detailDivider}`}>
                  <div>
                    <span className={styles.sectionHeading}>Customers covered</span>
                    <p className={styles.formHint}>Routes for these accounts come to this operator first</p>
                  </div>
                  {selected.assignedCustomerIds.length > 0 ? (
                    <div className={styles.customerList}>
                      {selected.assignedCustomerIds.map((customerId) => (
                        <div key={customerId} className={styles.customerRow}>
                          <span className={styles.customerName}>{customerName(customerId)}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={saving}
                            onClick={() => void handleRemoveCustomer(customerId)}
                          >
                            Remove
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className={styles.formHint}>No accounts yet. Assign one to start rostering this operator.</span>
                  )}
                  {unassignedCustomers.length > 0 && (
                    <div className={styles.assignRow}>
                      <Select
                        value={assignCustomerId}
                        onChange={(e) => setAssignCustomerId(e.target.value)}
                        aria-label="Customer to assign"
                      >
                        <option value="">Select a customer…</option>
                        {unassignedCustomers.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        iconLeft="plus"
                        disabled={!assignCustomerId || saving}
                        onClick={() => void handleAssignCustomer()}
                      >
                        Assign customer
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </Card>
        )}
      </div>
    </OperatorRoute>
  );
}
