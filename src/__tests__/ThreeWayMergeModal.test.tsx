import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ThreeWayMergeModal from '@/components/records/ThreeWayMergeModal';
import type { RecordSections } from '@/lib/threeWayMerge';

const base: RecordSections = {
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 10mg',
  notes: 'BP 150/95.',
};
const offline: RecordSections = {
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 20mg',
  notes: 'BP 150/95. Home reading 148/92.',
};
const server: RecordSections = {
  diagnosis: 'Hypertension',
  prescription: 'Lisinopril 10mg',
  notes: 'BP 150/95. Labs ordered.',
};

function renderModal(overrides: Partial<React.ComponentProps<typeof ThreeWayMergeModal>> = {}) {
  const onResolve = jest.fn().mockResolvedValue(undefined);
  const onCancel = jest.fn();
  render(
    <ThreeWayMergeModal
      base={base}
      offline={offline}
      server={server}
      onResolve={onResolve}
      onCancel={onCancel}
      {...overrides}
    />,
  );
  return { onResolve, onCancel };
}

describe('ThreeWayMergeModal (#353)', () => {
  it('shows Offline Edits, Server Version and Merged Result for every section', () => {
    renderModal();
    const dialog = screen.getByRole('dialog', { name: /resolve offline edit conflict/i });
    // One column header row plus a per-section caption (shown on narrow screens).
    for (const column of ['Offline Edits', 'Server Version', 'Merged Result']) {
      expect(within(dialog).getAllByText(column)).toHaveLength(4);
    }
    for (const section of ['diagnosis', 'prescription', 'notes']) {
      expect(screen.getByTestId(`merge-section-${section}`)).toBeInTheDocument();
    }

    expect(screen.getByTestId('offline-notes')).toHaveTextContent('Home reading 148/92.');
    expect(screen.getByTestId('server-notes')).toHaveTextContent('Labs ordered.');
    // Offline-only prescription change is merged automatically.
    expect(screen.getByTestId('merged-prescription')).toHaveTextContent('Lisinopril 20mg');
    expect(
      within(screen.getByTestId('merge-section-prescription')).getByText('Changed offline'),
    ).toBeInTheDocument();
  });

  it('blocks saving until each conflicting section has a choice', async () => {
    const { onResolve } = renderModal();
    const save = screen.getByRole('button', { name: /save merged record/i });
    expect(save).toBeDisabled();
    expect(screen.getByText(/1 of 1 conflicting section still need a choice/i)).toBeInTheDocument();
    expect(screen.getByTestId('merged-notes')).toHaveTextContent(/choose a version/i);

    const notesGroup = screen.getByRole('radiogroup', { name: /version to keep for notes/i });
    fireEvent.click(within(notesGroup).getByLabelText('Combine both'));

    expect(screen.getByTestId('merged-notes')).toHaveTextContent(
      'BP 150/95. Labs ordered. BP 150/95. Home reading 148/92.',
    );
    expect(save).not.toBeDisabled();
    fireEvent.click(save);

    await waitFor(() =>
      expect(onResolve).toHaveBeenCalledWith({
        diagnosis: 'Hypertension',
        prescription: 'Lisinopril 20mg',
        notes: 'BP 150/95. Labs ordered.\n\nBP 150/95. Home reading 148/92.',
      }),
    );
  });

  it('lets the clinician override an automatic section choice', async () => {
    const { onResolve } = renderModal();
    const rxGroup = screen.getByRole('radiogroup', { name: /version to keep for prescription/i });
    fireEvent.click(within(rxGroup).getByLabelText('Use server version'));
    const notesGroup = screen.getByRole('radiogroup', { name: /version to keep for notes/i });
    fireEvent.click(within(notesGroup).getByLabelText('Use offline edits'));
    fireEvent.click(screen.getByRole('button', { name: /save merged record/i }));

    await waitFor(() =>
      expect(onResolve).toHaveBeenCalledWith({ ...offline, prescription: 'Lisinopril 10mg' }),
    );
  });

  it('does not offer to combine diagnoses', () => {
    renderModal({ base: null });
    const dxGroup = screen.getByRole('radiogroup', { name: /version to keep for diagnosis/i });
    expect(within(dxGroup).queryByLabelText('Combine both')).not.toBeInTheDocument();
  });

  it('surfaces save errors and keeps the dialog open', async () => {
    const { onResolve } = renderModal({
      onResolve: jest.fn().mockRejectedValue(new Error('Storage unavailable')),
    });
    void onResolve;
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: /notes/i })).getByLabelText(
        'Use server version',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: /save merged record/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage unavailable');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('closes with Escape or "Decide later"', () => {
    const { onCancel } = renderModal();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /decide later/i }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });
});
