import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import RecordDetailDrawer from '@/components/records/RecordDetailDrawer';
import { createMemoryKeyProvider, createRecordVersionStore } from '@/lib/encryptedLocalStore';
import { useWalletStore } from '@/store/useWalletStore';
import type { MedicalRecord } from '@/types';

jest.mock('@/components/records/RecordIpfsStatus', () => ({
  __esModule: true,
  default: () => <div data-testid="mock-ipfs-status" />,
}));
jest.mock('@/components/records/DicomViewer', () => ({
  __esModule: true,
  default: () => <div data-testid="mock-dicom-viewer" />,
}));

const mockResolve = jest.fn();
let mockConflicts: unknown[] = [];
jest.mock('@/hooks/useClinicalOutboxConflicts', () => ({
  useClinicalOutboxConflicts: () => ({
    conflicts: mockConflicts,
    refresh: jest.fn(),
    resolve: mockResolve,
  }),
}));

const record: MedicalRecord = {
  id: 'rec-42',
  date: '2026-12-01',
  doctorName: 'Dr. Okafor',
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 10mg',
  notes: 'Labs ordered.',
  patientAddress: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
};

const conflictedItem = {
  id: 'outbox-1',
  status: 'conflict',
  createdAt: Date.parse('2026-12-20T09:00:00Z'),
  payload: {
    patientAddress: record.patientAddress,
    diagnosis: 'Hypertension',
    prescription: 'Lisinopril 20mg',
    notes: 'Home BP 148/92.',
  },
  conflict: {
    server: {
      id: 'rec-42',
      diagnosis: 'Hypertension',
      prescription: 'Lisinopril 10mg',
      notes: 'Labs ordered.',
      version: 'v7',
    },
    base: null,
    detectedAt: Date.now(),
  },
};

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

function renderDrawer() {
  const storage = memoryStorage();
  const versionStore = createRecordVersionStore({
    namespace: 'conflict-test',
    keyProvider: createMemoryKeyProvider(),
    storage: () => storage,
  });
  return render(
    <RecordDetailDrawer record={record} onClose={jest.fn()} versionStore={versionStore} />,
  );
}

describe('RecordDetailDrawer offline conflict resolution (#353)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useWalletStore.setState({ publicKey: 'GDOCTOR', role: 'DOCTOR' });
  });

  it('shows no banner when this record has no conflicting offline edit', () => {
    mockConflicts = [
      {
        ...conflictedItem,
        conflict: {
          ...conflictedItem.conflict,
          server: { ...conflictedItem.conflict.server, id: 'other' },
        },
      },
    ];
    renderDrawer();
    expect(screen.queryByTestId('record-offline-conflict-banner')).not.toBeInTheDocument();
  });

  it('opens the three-way merge for a conflicting edit and saves the merged result', async () => {
    mockConflicts = [conflictedItem];
    mockResolve.mockResolvedValue('requeued');
    renderDrawer();

    const banner = screen.getByTestId('record-offline-conflict-banner');
    expect(banner).toHaveTextContent(/conflicts with a newer server version/i);
    fireEvent.click(within(banner).getByRole('button', { name: /review edit/i }));

    const dialog = await screen.findByRole('dialog', { name: /resolve offline edit conflict/i });
    // No common ancestor: both differing sections need a choice.
    fireEvent.click(
      within(within(dialog).getByRole('radiogroup', { name: /prescription/i })).getByLabelText(
        'Use offline edits',
      ),
    );
    fireEvent.click(
      within(within(dialog).getByRole('radiogroup', { name: /notes/i })).getByLabelText(
        'Combine both',
      ),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: /save merged record/i }));

    await waitFor(() =>
      expect(mockResolve).toHaveBeenCalledWith('outbox-1', {
        diagnosis: 'Hypertension',
        prescription: 'Lisinopril 20mg',
        notes: 'Labs ordered.\n\nHome BP 148/92.',
      }),
    );
    expect(await screen.findByText(/merged record queued/i)).toBeInTheDocument();
    expect(
      screen.queryByRole('dialog', { name: /resolve offline edit conflict/i }),
    ).not.toBeInTheDocument();
  });

  it('Escape closes only the merge dialog, not the drawer underneath', async () => {
    mockConflicts = [conflictedItem];
    const onClose = jest.fn();
    const storage = memoryStorage();
    render(
      <RecordDetailDrawer
        record={record}
        onClose={onClose}
        versionStore={createRecordVersionStore({
          namespace: 'conflict-esc',
          keyProvider: createMemoryKeyProvider(),
          storage: () => storage,
        })}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /review edit/i }));
    await screen.findByRole('dialog', { name: /resolve offline edit conflict/i });

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: /resolve offline edit conflict/i }),
      ).not.toBeInTheDocument(),
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
