import type { Meta, StoryObj } from '@storybook/react';
import { ToastProvider, emitToast } from './Toast';

const meta: Meta = {
  title: 'UI/Toast',
  component: ToastProvider,
};
export default meta;

type Story = StoryObj;

/** ToastProvider renders nothing itself; it listens for emitToast events. */
export const Default: Story = {
  render: () => (
    <ToastProvider>
      <button onClick={() => emitToast('Record shared successfully', 'success')}>
        Trigger success toast
      </button>
    </ToastProvider>
  ),
};
