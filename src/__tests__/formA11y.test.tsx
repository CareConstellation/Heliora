import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { describedBy, errorIdFor, fieldA11yProps, focusFirstInvalidField } from '@/lib/formA11y';
import { useFocusFirstInvalid } from '@/hooks/useFocusFirstInvalid';

describe('formA11y helpers (#421)', () => {
  it('builds error ids and joins only present descriptions', () => {
    expect(errorIdFor('email')).toBe('email-error');
    expect(describedBy('hint', false, null, undefined, 'email-error')).toBe('hint email-error');
    expect(describedBy(undefined, false)).toBeUndefined();
  });

  it('marks invalid fields and links their error message', () => {
    expect(fieldA11yProps('email', 'Required', 'email-hint')).toEqual({
      id: 'email',
      'aria-invalid': true,
      'aria-describedby': 'email-hint email-error',
    });
    expect(fieldA11yProps('email', null, 'email-hint')).toEqual({
      id: 'email',
      'aria-invalid': false,
      'aria-describedby': 'email-hint',
    });
    expect(fieldA11yProps('email', undefined)).toEqual({ id: 'email', 'aria-invalid': false });
  });

  it('focuses the first invalid control in document order', () => {
    render(
      <form data-testid="form">
        <input aria-label="first" aria-invalid="false" />
        <input aria-label="second" aria-invalid="true" />
        <input aria-label="third" aria-invalid="true" />
      </form>,
    );
    const scrollIntoView = jest.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const focused = focusFirstInvalidField(screen.getByTestId('form'));
    expect(focused).toBe(screen.getByLabelText('second'));
    expect(screen.getByLabelText('second')).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'center' }));
  });

  it('returns null when nothing is invalid or there is no root', () => {
    render(
      <div data-testid="root">
        <input aria-invalid="false" />
      </div>,
    );
    expect(focusFirstInvalidField(screen.getByTestId('root'))).toBeNull();
    expect(focusFirstInvalidField(null)).toBeNull();
  });
});

function DemoForm() {
  const [attempted, setAttempted] = useState(false);
  const [name, setName] = useState('');
  const { ref, requestFocus } = useFocusFirstInvalid<HTMLFormElement>();
  const error = attempted && !name ? 'Name is required.' : null;
  return (
    <form
      ref={ref}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setAttempted(true);
        if (!name) requestFocus();
      }}
    >
      <label htmlFor="name">Name</label>
      <input
        {...fieldA11yProps('name', error)}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      {error && <p id={errorIdFor('name')}>{error}</p>}
      <button type="submit">Save</button>
    </form>
  );
}

describe('useFocusFirstInvalid', () => {
  it('focuses the field once its invalid state has rendered', () => {
    render(<DemoForm />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const input = screen.getByLabelText('Name');
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Name is required.');
  });
});
