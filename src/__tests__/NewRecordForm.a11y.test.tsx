import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import NewRecordForm from '@/components/doctor/NewRecordForm';
import { createRecord, fetchRecords } from '@/services/api.service';
import { useWalletStore } from '@/store/useWalletStore';

jest.mock('@/services/api.service', () => ({
  createRecord: jest.fn(),
  fetchRecords: jest.fn(),
}));

jest.mock('@/lib/clinicalOutbox', () => ({
  enqueueClinicalRecord: jest.fn(),
  listClinicalOutbox: jest.fn().mockResolvedValue([]),
  removeClinicalOutboxItem: jest.fn(),
  resolveClinicalOutboxConflict: jest.fn(),
  replayClinicalOutbox: jest.fn().mockResolvedValue({
    syncedCount: 0,
    failedCount: 0,
    remainingCount: 0,
    conflictCount: 0,
    autoResolvedCount: 0,
  }),
}));

const mockCreateRecord = createRecord as jest.MockedFunction<typeof createRecord>;

function renderForm(props: Partial<React.ComponentProps<typeof NewRecordForm>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <NewRecordForm patientAddress="GPATIENT" onSuccess={jest.fn()} {...props} />
    </QueryClientProvider>,
  );
  return queryClient;
}

const diagnosisInput = () =>
  screen.getByPlaceholderText('e.g. Acute Bacterial Sinusitis, Hypertension');
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Submit Record' }));

describe('NewRecordForm error accessibility (#421)', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    useWalletStore.setState({ publicKey: 'GDOCTOR', role: 'DOCTOR' });
    (fetchRecords as jest.Mock).mockResolvedValue([]);
    mockCreateRecord.mockResolvedValue({
      id: 'rec-1',
      date: '2026-12-22',
      doctorName: 'Dr. A',
      diagnosis: 'x',
      patientAddress: 'GPATIENT',
    });
  });

  afterAll(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnLine });
  });

  it('labels the diagnosis input and does not mark anything invalid before a submit attempt', () => {
    renderForm();
    const input = screen.getByLabelText(/^Diagnosis/, { selector: 'input:not([role="combobox"])' });
    expect(input).toBe(diagnosisInput());
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  it('marks the empty diagnosis invalid, links its error and focuses it on a failed submit', async () => {
    renderForm();
    submit();

    const input = diagnosisInput();
    await waitFor(() => expect(input).toHaveFocus());
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'record-diagnosis-error');
    expect(input).toHaveAccessibleDescription('Enter a diagnosis or choose a diagnosis code.');
    expect(mockCreateRecord).not.toHaveBeenCalled();

    // Fixing the field clears the error immediately.
    fireEvent.change(input, { target: { value: 'Hypertension' } });
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(
      screen.queryByText('Enter a diagnosis or choose a diagnosis code.'),
    ).not.toBeInTheDocument();
  });

  it('focuses the first invalid field in document order when several are invalid', async () => {
    renderForm();
    fireEvent.change(screen.getByLabelText('Patient age (years)'), { target: { value: '200' } });
    submit();

    await waitFor(() => expect(diagnosisInput()).toHaveFocus());
    const age = screen.getByLabelText('Patient age (years)');
    expect(age).toHaveAttribute('aria-invalid', 'true');
    expect(age).toHaveAccessibleDescription('Enter an age between 0 and 130 years.');

    fireEvent.change(diagnosisInput(), { target: { value: 'Asthma' } });
    submit();
    await waitFor(() => expect(age).toHaveFocus());
    expect(mockCreateRecord).not.toHaveBeenCalled();
  });

  it('blocks an invalid pharmacy address instead of silently skipping the claim token', async () => {
    renderForm({ patientAge: 40 });
    fireEvent.change(diagnosisInput(), { target: { value: 'Sinusitis' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Amoxicillin 500mg TID/i), {
      target: { value: 'Ibuprofen 400mg' },
    });
    const pharmacy = screen.getByLabelText('Pharmacy Stellar address for claim token');
    fireEvent.change(pharmacy, { target: { value: 'not-a-key' } });
    // Before submitting, the amber hint describes the field but it is not invalid.
    expect(pharmacy).toHaveAttribute('aria-invalid', 'false');
    expect(pharmacy).toHaveAccessibleDescription(/to issue an on-chain claim token/i);

    submit();
    await waitFor(() => expect(pharmacy).toHaveFocus());
    expect(pharmacy).toHaveAttribute('aria-invalid', 'true');
    expect(pharmacy).toHaveAttribute('aria-describedby', 'record-pharmacy-address-error');
    expect(mockCreateRecord).not.toHaveBeenCalled();

    fireEvent.change(pharmacy, { target: { value: '' } });
    submit();
    await waitFor(() => expect(mockCreateRecord).toHaveBeenCalled());
  });

  it('submits a valid record without any invalid markers', async () => {
    renderForm({ patientAge: 40 });
    fireEvent.change(diagnosisInput(), { target: { value: 'Hypertension' } });
    submit();
    await waitFor(() =>
      expect(mockCreateRecord).toHaveBeenCalledWith(
        expect.objectContaining({ diagnosis: 'Hypertension' }),
      ),
    );
    expect(document.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('announces submission failures', async () => {
    mockCreateRecord.mockRejectedValue(new Error('500'));
    renderForm({ patientAge: 40 });
    fireEvent.change(diagnosisInput(), { target: { value: 'Hypertension' } });
    submit();
    expect(await screen.findByRole('alert')).toHaveTextContent(/failed to submit record/i);
  });
});
