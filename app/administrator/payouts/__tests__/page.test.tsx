import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import AdministratorPayoutsPage from '../page';
import { listOperatorPayouts } from '@/lib/queries/ListOperatorPayouts';
import { createOperatorPayout, PayoutAlreadyRaisedError } from '@/lib/queries/CreateOperatorPayout';
import { updateOperatorPayout } from '@/lib/queries/UpdateOperatorPayout';
import { computeDriverSplit } from '@/lib/driverSplit';
import { callApi } from '@/lib/apiClient';
import { listAllCustomers, getCustomer } from '@/lib/customers';

jest.mock('@/app/components/OperatorRoute', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/lib/apiClient', () => ({
  callApi: jest.fn(),
}));

jest.mock('@/lib/customers', () => ({
  listAllCustomers: jest.fn(),
  getCustomer: jest.fn(),
}));

jest.mock('@/lib/queries/ListOperatorPayouts', () => ({
  listOperatorPayouts: jest.fn(),
}));

jest.mock('@/lib/queries/CreateOperatorPayout', () => ({
  ...jest.requireActual('@/lib/queries/CreateOperatorPayout'),
  createOperatorPayout: jest.fn(),
}));

jest.mock('@/lib/queries/UpdateOperatorPayout', () => ({
  updateOperatorPayout: jest.fn(),
}));

jest.mock('@/lib/driverSplit', () => ({
  computeDriverSplit: jest.fn(),
}));

describe('Administrator Payouts page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (listAllCustomers as jest.Mock).mockResolvedValue([
      { id: 'cust-1', name: 'Harcourts Epping' },
      { id: 'cust-2', name: 'Ray White Eastwood' },
    ]);
    (listOperatorPayouts as jest.Mock).mockResolvedValue([
      {
        id: 'payout-1',
        operatorSub: 'op-1',
        customerId: 'cust-1',
        periodStartDate: '2026-08-01',
        periodEndDate: '2026-08-20',
        amount: 120,
        status: 'pending',
      },
      {
        id: 'payout-2',
        operatorSub: 'op-2',
        customerId: 'cust-1',
        periodStartDate: '2026-07-01',
        periodEndDate: '2026-07-31',
        amount: 80,
        status: 'paid',
      },
    ]);
    (getCustomer as jest.Mock).mockResolvedValue({ id: 'cust-1', billingRatePerHour: 30, driverSplitPercent: 40, paySplitOnCompletedStopsOnly: false });
    (createOperatorPayout as jest.Mock).mockResolvedValue({ id: 'payout-new' });
    (updateOperatorPayout as jest.Mock).mockResolvedValue({ id: 'payout-1' });
    (computeDriverSplit as jest.Mock).mockResolvedValue({
      periodStartDate: '2026-08-01',
      periodEndDate: '2026-08-20',
      totalBilled: 300,
      totalStopCount: 10,
      totalDriverShare: 120,
      retained: 180,
      byOperator: [{ operatorSub: 'op-1', billedAmount: 300, stopCount: 10, driverShare: 120 }],
    });
    (callApi as jest.Mock).mockResolvedValue({ users: [{ sub: 'op-1', name: 'Aishling' }] });
  });

  it('lists existing payouts for both customers', async () => {
    render(<AdministratorPayoutsPage />);

    expect(await screen.findByText('$120.00')).toBeInTheDocument();
    expect(screen.getAllByText('Harcourts Epping').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('$80.00')).toBeInTheDocument();
    expect(screen.getAllByText('Pending').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('Paid').length).toBeGreaterThanOrEqual(1);
  });

  it('filters the payout list by status', async () => {
    const { container } = render(<AdministratorPayoutsPage />);

    await screen.findByText('$120.00');

    const filters = container.querySelector('.filters') as HTMLElement;
    fireEvent.click(within(filters).getByText('Paid'));

    expect(screen.queryByText('$120.00')).not.toBeInTheDocument();
    expect(screen.getByText('$80.00')).toBeInTheDocument();
  });

  it('previews and creates payouts for a customer period', async () => {
    const { container } = render(<AdministratorPayoutsPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /preview split/i })).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole('button', { name: /preview split/i }));

    await waitFor(() => {
      expect(computeDriverSplit).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: 'cust-1', driverSplitPercent: 40 })
      );
    });

    await waitFor(() => {
      expect(container.querySelector('.previewRowAmount')?.textContent).toBe('$120.00');
    });

    fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));

    await waitFor(() => {
      expect(createOperatorPayout).toHaveBeenCalledWith({
        operatorSub: 'op-1',
        customerId: 'cust-1',
        periodStartDate: expect.any(String),
        periodEndDate: expect.any(String),
        amount: 120,
        status: 'pending',
      });
    });
  });

  describe('duplicate Payouts', () => {
    // The fixture's first payout is op-1 / cust-1 / 2026-08-01 to 2026-08-20.
    const choosePeriod = (start: string, end: string) => {
      fireEvent.change(screen.getByLabelText('Period start'), { target: { value: start } });
      fireEvent.change(screen.getByLabelText('Period end'), { target: { value: end } });
    };
    const previewPeriod = async (start = '2026-08-01', end = '2026-08-20') => {
      render(<AdministratorPayoutsPage />);
      await waitFor(() => expect(screen.getByRole('button', { name: /preview split/i })).not.toBeDisabled());
      choosePeriod(start, end);
      fireEvent.click(screen.getByRole('button', { name: /preview split/i }));
      await waitFor(() => expect(computeDriverSplit).toHaveBeenCalled());
    };
    const twoOperators = () =>
      (computeDriverSplit as jest.Mock).mockResolvedValue({
        periodStartDate: '2026-08-01', periodEndDate: '2026-08-20', totalBilled: 500, totalStopCount: 14, totalDriverShare: 200, retained: 300,
        byOperator: [
          { operatorSub: 'op-1', billedAmount: 300, stopCount: 10, driverShare: 120 },
          { operatorSub: 'op-3', billedAmount: 200, stopCount: 4, driverShare: 80 },
        ],
      });

    it('marks an Operator who already has that Payout and leaves them out of the batch', async () => {
      twoOperators();
      await previewPeriod();
      expect(await screen.findByText(/already raised/i)).toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: /create 1 payout/i }));
      await waitFor(() => expect(createOperatorPayout).toHaveBeenCalledTimes(1));
      expect(createOperatorPayout).toHaveBeenCalledWith(expect.objectContaining({ operatorSub: 'op-3' }));
    });

    it('offers nothing to create when every Operator already has it', async () => {
      await previewPeriod();
      expect(await screen.findByText(/already raised/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /create \d+ payout/i })).not.toBeInTheDocument();
    });

    it('does not treat a different period as raised', async () => {
      await previewPeriod('2026-09-01', '2026-09-30');
      expect(await screen.findByRole('button', { name: /create 1 payout/i })).toBeInTheDocument();
      expect(screen.queryByText(/already raised/i)).not.toBeInTheDocument();
    });

    it('checks again just before writing, in case another administrator raised it since the preview', async () => {
      await previewPeriod('2026-09-01', '2026-09-30');
      const raisedSince = { id: 'p-x', operatorSub: 'op-1', customerId: 'cust-1', periodStartDate: '2026-09-01', periodEndDate: '2026-09-30', amount: 120, status: 'pending' };
      (listOperatorPayouts as jest.Mock).mockResolvedValue([raisedSince]);
      fireEvent.click(await screen.findByRole('button', { name: /create 1 payout/i }));

      expect(await screen.findByText(/already raised/i)).toBeInTheDocument();
      expect(createOperatorPayout).not.toHaveBeenCalled();
    });

    it('reports a Payout that was raised in the same moment as skipped, not as a failure', async () => {
      (createOperatorPayout as jest.Mock).mockRejectedValue(new PayoutAlreadyRaisedError());
      await previewPeriod('2026-09-01', '2026-09-30');
      fireEvent.click(await screen.findByRole('button', { name: /create 1 payout/i }));

      expect(await screen.findByText(/1 payout was already raised and skipped/i)).toBeInTheDocument();
      expect(screen.queryByText(/could not be created/i)).not.toBeInTheDocument();
    });

    it('stops with a message when it cannot check for existing Payouts', async () => {
      await previewPeriod('2026-09-01', '2026-09-30');
      (listOperatorPayouts as jest.Mock).mockRejectedValue(new Error('down'));
      fireEvent.click(await screen.findByRole('button', { name: /create 1 payout/i }));

      expect(await screen.findByText(/could not check for existing payouts/i)).toBeInTheDocument();
      expect(createOperatorPayout).not.toHaveBeenCalled();
    });
  });

  describe('Payout Notice', () => {
    const noticeCalls = () => (callApi as jest.Mock).mock.calls.filter(([path]) => path === '/api/admin/send-payout-notices');

    const preview = async () => {
      render(<AdministratorPayoutsPage />);
      await waitFor(() => expect(screen.getByRole('button', { name: /preview split/i })).not.toBeDisabled());
      fireEvent.click(screen.getByRole('button', { name: /preview split/i }));
      await screen.findByRole('button', { name: /create 1 payout/i });
    };

    it('offers to text the Operators, on by default', async () => {
      await preview();
      expect(screen.getByRole('checkbox', { name: /text operators/i })).toBeChecked();
    });

    it('texts the Operators of the Payouts it created and says how each went', async () => {
      (callApi as jest.Mock).mockResolvedValue({
        results: [{ payoutId: 'payout-new', operatorSub: 'op-1', status: 'sent', to: '0412 345 678' }],
      });
      await preview();
      fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));

      await waitFor(() => expect(callApi).toHaveBeenCalledWith('/api/admin/send-payout-notices', { payoutIds: ['payout-new'] }));
      expect(await screen.findByText(/texted 0412 345 678/i)).toBeInTheDocument();
    });

    it('sends nothing when switched off', async () => {
      await preview();
      fireEvent.click(screen.getByRole('checkbox', { name: /text operators/i }));
      fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));

      await waitFor(() => expect(createOperatorPayout).toHaveBeenCalled());
      expect(noticeCalls()).toEqual([]);
    });

    it('says why an Operator was not texted', async () => {
      (callApi as jest.Mock).mockResolvedValue({
        results: [{ payoutId: 'payout-new', operatorSub: 'op-1', status: 'skipped', reason: "Text not sent: the Operator hasn't agreed to texts" }],
      });
      await preview();
      fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));
      expect(await screen.findByText(/hasn't agreed to texts/i)).toBeInTheDocument();
    });

    it('keeps the Payouts and says so when the texts cannot be sent at all', async () => {
      (callApi as jest.Mock).mockRejectedValue(new Error('Internal server error'));
      await preview();
      const listedBefore = (listOperatorPayouts as jest.Mock).mock.calls.length;
      fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));

      expect(await screen.findByText(/payouts were created, but the texts could not be sent/i)).toBeInTheDocument();
      // The list is read again after creating, so the new Payouts show.
      expect((listOperatorPayouts as jest.Mock).mock.calls.length).toBeGreaterThan(listedBefore + 1);
    });

    it('does not text for a Payout that could not be created', async () => {
      (createOperatorPayout as jest.Mock).mockRejectedValue(new Error('nope'));
      await preview();
      fireEvent.click(screen.getByRole('button', { name: /create 1 payout/i }));

      await screen.findByText(/some payouts could not be created/i);
      expect(noticeCalls()).toEqual([]);
    });
  });

  it('marks a pending payout as paid', async () => {
    render(<AdministratorPayoutsPage />);

    await screen.findByText('$120.00');
    fireEvent.click(screen.getByRole('button', { name: /mark paid/i }));

    await waitFor(() => {
      expect(updateOperatorPayout).toHaveBeenCalledWith('payout-1', {
        status: 'paid',
        paidAt: expect.any(String),
      });
    });
  });

  it('shows the driver display name instead of a raw operator id', async () => {
    render(<AdministratorPayoutsPage />);

    expect(await screen.findByText('$120.00')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Operator' })).toBeInTheDocument();
    expect(screen.getByText('Aishling')).toBeInTheDocument();
    expect(screen.getByText('Operator op-2')).toBeInTheDocument();
  });

  it('shows an empty state when there are no payouts', async () => {
    (listOperatorPayouts as jest.Mock).mockResolvedValue([]);

    render(<AdministratorPayoutsPage />);

    expect(await screen.findByText(/no payouts yet/i)).toBeInTheDocument();
  });

  it('shows an error when payouts cannot be loaded', async () => {
    (listOperatorPayouts as jest.Mock).mockRejectedValue(new Error('read failed'));

    render(<AdministratorPayoutsPage />);

    expect(await screen.findByText('Could not load payouts.')).toBeInTheDocument();
  });
});
