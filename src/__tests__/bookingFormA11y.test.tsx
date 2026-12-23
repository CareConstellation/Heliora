import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import AppointmentsPage from '@/app/appointments/page';
import BookingConfirmation from '@/components/appointments/BookingConfirmation';
import { submitAppointmentIdempotently } from '@/services/appointmentMutations';
import { useWalletStore } from '@/store/useWalletStore';
import type { Appointment } from '@/types';

const doctor = {
  id: 'doc-1',
  name: 'Ada Okafor',
  specialty: 'Cardiology',
  address: 'GDOCTORADDRESS',
};
const slot = { id: 'slot-1', datetime: '2027-01-05T10:00:00.000Z', available: true };
const appointment: Appointment = {
  id: 'appt-1',
  doctorId: doctor.id,
  doctorName: doctor.name,
  patientAddress: 'GPATIENT',
  datetime: slot.datetime,
  type: 'in-person',
  status: 'confirmed',
  fee: 10,
};

let mockFederationError: string | null = null;

jest.mock('@/components/auth/ProtectedRoute', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('@/components/appointments/DoctorSearch', () => ({
  __esModule: true,
  default: ({ onSelect }: { onSelect: (d: unknown) => void }) => (
    <button type="button" onClick={() => onSelect(doctor)}>
      Pick doctor
    </button>
  ),
}));
jest.mock('@/components/appointments/SlotPicker', () => ({
  __esModule: true,
  default: ({ onSelect }: { onSelect: (s: unknown) => void }) => (
    <button type="button" onClick={() => onSelect(slot)}>
      Pick slot
    </button>
  ),
}));
jest.mock('@/components/appointments/IntakeQuestionnaire', () => ({
  __esModule: true,
  default: ({ onComplete }: { onComplete: (p: unknown) => void }) => (
    <button
      type="button"
      onClick={() =>
        onComplete({
          encryptedData: 'x',
          iv: 'y',
          providerKeyId: 'k',
          timestamp: '2026-12-22T00:00:00Z',
        })
      }
    >
      Complete intake
    </button>
  ),
}));
jest.mock('@/components/appointments/UpcomingAppointments', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/appointments/EligibilityProofs', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/appointments/PathPaymentSelector', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/appointments/FeeInvoice', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('@/components/appointments/CancellationPolicy', () => ({
  CancellationPolicyMatrix: () => null,
}));
jest.mock('@/components/appointments/AnchorQuote', () => ({
  __esModule: true,
  default: () => <button type="button">Request quote</button>,
  isQuoteActive: (quote: unknown) => !!quote,
}));
jest.mock('@/components/contacts/FederationHint', () => ({
  __esModule: true,
  default: () => null,
  useFederatedResolution: () => ({ loading: false, resolution: null, error: mockFederationError }),
}));
jest.mock('@/services/api.service', () => ({
  fetchSubsidyTier: jest.fn().mockRejectedValue(new Error('none')),
}));
jest.mock('@/services/appointmentMutations', () => ({
  DuplicateAppointmentSubmissionError: class extends Error {},
  isSlotTakenError: () => false,
  submitAppointmentIdempotently: jest.fn(),
}));
jest.mock('@/lib/stellar', () => ({
  STELLAR_CONFIG: { network: 'testnet', horizonUrl: 'https://horizon-testnet.stellar.org' },
  createFederationMemo: () => null,
  findTransactionByIdempotencyMemo: jest.fn(),
  resolveWalletAddress: async (value: string) => ({ publicKey: value }),
}));
jest.mock('@/lib/video', () => ({ withVideoRoom: (appt: unknown) => appt }));

const mockSubmit = submitAppointmentIdempotently as jest.Mock;

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AppointmentsPage />
    </QueryClientProvider>,
  );
}

function goToBookAndPay() {
  fireEvent.click(screen.getByRole('button', { name: 'Pick doctor' }));
  fireEvent.click(screen.getByRole('button', { name: 'Pick slot' }));
  fireEvent.click(screen.getByRole('button', { name: /continue to intake/i }));
  fireEvent.click(screen.getByRole('button', { name: 'Complete intake' }));
}

const confirm = () => fireEvent.click(screen.getByRole('button', { name: /confirm & pay/i }));

describe('Booking form error accessibility (#421)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFederationError = null;
    useWalletStore.setState({ publicKey: 'GPATIENT', role: 'PATIENT' });
    mockSubmit.mockResolvedValue({ appointment });
  });

  it('marks a missing provider address invalid, links the error and focuses it', async () => {
    renderPage();
    goToBookAndPay();
    const provider = screen.getByLabelText(/provider stellar address/i);
    expect(provider).toHaveAttribute('aria-invalid', 'false');

    fireEvent.change(provider, { target: { value: '' } });
    confirm();

    await waitFor(() => expect(provider).toHaveFocus());
    expect(provider).toHaveAttribute('aria-invalid', 'true');
    expect(provider).toHaveAttribute('aria-describedby', 'provider-address-error');
    expect(provider).toHaveAccessibleDescription(/enter the provider's stellar address/i);
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('reports an unresolvable federation address on the field itself', async () => {
    mockFederationError = 'No such user at heliora.io';
    renderPage();
    goToBookAndPay();
    fireEvent.change(screen.getByLabelText(/provider stellar address/i), {
      target: { value: 'ghost*heliora.io' },
    });
    confirm();

    const provider = screen.getByLabelText(/provider stellar address/i);
    await waitFor(() => expect(provider).toHaveFocus());
    expect(provider).toHaveAccessibleDescription(
      /could not be resolved: No such user at heliora\.io/,
    );
  });

  it('marks the payment method group invalid when an anchor quote is missing', async () => {
    renderPage();
    goToBookAndPay();
    fireEvent.click(screen.getByLabelText('Other currency'));
    confirm();

    const group = screen.getByRole('radiogroup', { name: /payment method/i });
    await waitFor(() => expect(group).toHaveFocus());
    expect(group).toHaveAttribute('aria-invalid', 'true');
    expect(group).toHaveAccessibleDescription(/request a current exchange-rate quote/i);
    // Only the invalid controls are flagged.
    expect(screen.getByLabelText(/provider stellar address/i)).toHaveAttribute(
      'aria-invalid',
      'false',
    );
  });

  it('books a valid form and moves focus to the confirmation heading', async () => {
    renderPage();
    goToBookAndPay();
    confirm();

    const heading = await screen.findByRole('heading', { name: /booking confirmed/i });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('BookingConfirmation', () => {
  it('is a labelled region that receives focus on mount', () => {
    render(<BookingConfirmation appointment={appointment} onDone={jest.fn()} />);
    expect(screen.getByRole('region', { name: /booking confirmed/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /booking confirmed/i })).toHaveFocus();
  });
});
