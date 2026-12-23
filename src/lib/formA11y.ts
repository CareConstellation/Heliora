/**
 * Form error accessibility helpers (#421).
 *
 * The pattern every validated form follows:
 *
 * 1. An invalid control gets `aria-invalid="true"`.
 * 2. Its error message has a stable id (`errorIdFor(fieldId)`) and is linked
 *    from the control with `aria-describedby`, alongside any hint text.
 * 3. When a submit attempt fails, focus moves to the first invalid control in
 *    document order, so screen readers announce its label, its invalid state
 *    and the linked error message in one go.
 *
 * Error messages are deliberately *not* `role="alert"`: moving focus already
 * announces the first one, and several simultaneous alerts would talk over
 * each other.
 */

/** Id of the error message element for a field. */
export function errorIdFor(fieldId: string): string {
  return `${fieldId}-error`;
}

/** Joins the ids of every description that applies, skipping absent ones. */
export function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
  const present = ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
  return present.length > 0 ? present.join(' ') : undefined;
}

/**
 * ARIA props for a validated control. Pass `hintId` for help text that should
 * be read even while the field is valid.
 */
export function fieldA11yProps(
  fieldId: string,
  error: string | null | undefined,
  hintId?: string,
): { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string } {
  const invalid = !!error;
  const description = describedBy(hintId, invalid && errorIdFor(fieldId));
  return {
    id: fieldId,
    'aria-invalid': invalid,
    ...(description ? { 'aria-describedby': description } : {}),
  };
}

const INVALID_SELECTOR = '[aria-invalid="true"]';

/**
 * Focuses the first `aria-invalid="true"` element inside `root` (document
 * order) and scrolls it into view. Non-focusable invalid containers (e.g. a
 * radio group) should carry `tabIndex={-1}` so they can receive focus.
 * @returns The focused element, or `null` when nothing is invalid.
 */
export function focusFirstInvalidField(root: ParentNode | null | undefined): HTMLElement | null {
  if (!root) return null;
  const target = root.querySelector<HTMLElement>(INVALID_SELECTOR);
  if (!target) return null;
  target.focus({ preventScroll: true });
  if (typeof target.scrollIntoView === 'function') {
    const reduceMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  }
  return target;
}
