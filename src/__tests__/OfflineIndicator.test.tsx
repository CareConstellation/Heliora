import { act, render, screen } from '@testing-library/react';
import OfflineIndicator from '@/components/layout/OfflineIndicator';
import { countUnsyncedClinicalOutbox } from '@/lib/clinicalOutbox';
import { emitAppEvent } from '@/lib/appEvents';
import { useWalletStore } from '@/store/useWalletStore';

jest.mock('@/lib/clinicalOutbox', () => ({
  countUnsyncedClinicalOutbox: jest.fn(),
}));

const mockCount = countUnsyncedClinicalOutbox as jest.MockedFunction<
  typeof countUnsyncedClinicalOutbox
>;

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

/** Lets the mocked async count resolve and React commit the result. */
async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

describe('OfflineIndicator (#355)', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    jest.useFakeTimers();
    mockCount.mockReset();
    mockCount.mockResolvedValue(0);
    useWalletStore.setState({ publicKey: 'GDOCTOR', role: 'DOCTOR' });
  });

  afterEach(() => {
    jest.useRealTimers();
    setOnline(originalOnLine);
  });

  it('renders an empty polite live region while online', async () => {
    setOnline(true);
    render(<OfflineIndicator />);
    await flush();
    const region = screen.getByRole('status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
  });

  it('shows the yellow offline banner with the pending sync count', async () => {
    setOnline(false);
    mockCount.mockResolvedValue(3);
    render(<OfflineIndicator />);
    await flush();

    expect(screen.getByText(/you're offline/i)).toBeInTheDocument();
    expect(screen.getByTestId('offline-pending-count')).toHaveTextContent('3');
    expect(screen.getByText(/changes waiting to sync/i)).toBeInTheDocument();
    expect(mockCount).toHaveBeenCalledWith('GDOCTOR');
  });

  it('uses singular wording and a reassurance message when nothing is queued', async () => {
    setOnline(false);
    mockCount.mockResolvedValue(1);
    const { unmount } = render(<OfflineIndicator />);
    await flush();
    expect(screen.getByText(/^change waiting to sync/i)).toBeInTheDocument();
    unmount();

    mockCount.mockResolvedValue(0);
    render(<OfflineIndicator />);
    await flush();
    expect(screen.queryByTestId('offline-pending-count')).not.toBeInTheDocument();
    expect(screen.getByText(/encrypted on this device/i)).toBeInTheDocument();
  });

  it('reacts to offline events and refreshes the count when the outbox changes', async () => {
    setOnline(true);
    render(<OfflineIndicator />);
    await flush();
    expect(screen.queryByText(/you're offline/i)).not.toBeInTheDocument();

    mockCount.mockResolvedValue(1);
    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    await flush();
    expect(screen.getByTestId('offline-pending-count')).toHaveTextContent('1');

    mockCount.mockResolvedValue(2);
    act(() => emitAppEvent('clinical-outbox:changed', {}));
    await flush();
    expect(screen.getByTestId('offline-pending-count')).toHaveTextContent('2');
  });

  it('shows a green sync confirmation on reconnect, then fades out', async () => {
    setOnline(false);
    mockCount.mockResolvedValue(2);
    render(<OfflineIndicator confirmationMs={4000} fadeMs={500} />);
    await flush();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await flush();
    const confirmation = screen.getByTestId('online-confirmation');
    expect(confirmation).toHaveTextContent(/back online/i);
    expect(confirmation).toHaveTextContent(/syncing 2 changes/i);
    expect(confirmation).toHaveClass('bg-emerald-700', 'opacity-100');
    expect(screen.queryByText(/you're offline/i)).not.toBeInTheDocument();

    // The replay drains the queue while the confirmation is visible.
    mockCount.mockResolvedValue(0);
    act(() => emitAppEvent('clinical-outbox:changed', {}));
    await flush();
    expect(confirmation).toHaveTextContent(/all changes synced/i);

    act(() => {
      jest.advanceTimersByTime(4000);
    });
    expect(screen.getByTestId('online-confirmation')).toHaveAttribute('data-phase', 'fading');
    expect(screen.getByTestId('online-confirmation')).toHaveClass('opacity-0');

    act(() => {
      jest.advanceTimersByTime(500);
    });
    expect(screen.queryByTestId('online-confirmation')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('cancels the fade if the connection drops again', async () => {
    setOnline(false);
    render(<OfflineIndicator confirmationMs={4000} fadeMs={500} />);
    await flush();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    act(() => {
      jest.advanceTimersByTime(1000);
      window.dispatchEvent(new Event('offline'));
    });
    await flush();
    act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.getByText(/you're offline/i)).toBeInTheDocument();
  });

  it('shows no count without a connected wallet', async () => {
    setOnline(false);
    useWalletStore.setState({ publicKey: null });
    render(<OfflineIndicator />);
    await flush();
    expect(mockCount).not.toHaveBeenCalled();
    expect(screen.getByText(/you're offline/i)).toBeInTheDocument();
  });

  it('falls back to zero when local storage is unavailable', async () => {
    setOnline(false);
    mockCount.mockRejectedValue(new Error('IndexedDB is unavailable.'));
    render(<OfflineIndicator />);
    await flush();
    expect(screen.queryByTestId('offline-pending-count')).not.toBeInTheDocument();
  });
});
