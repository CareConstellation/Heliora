'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { focusFirstInvalidField } from '@/lib/formA11y';

/**
 * Moves focus to the first invalid field after a failed submit (#421).
 *
 * Validation errors usually render on the *next* commit (after
 * `setSubmitAttempted(true)`), so focusing synchronously in the submit handler
 * would find nothing marked invalid yet. Call `requestFocus()` instead; the
 * focus happens in an effect once the invalid markup is in the DOM.
 */
export function useFocusFirstInvalid<T extends HTMLElement>(): {
  ref: RefObject<T | null>;
  requestFocus: () => void;
} {
  const ref = useRef<T | null>(null);
  const [request, setRequest] = useState(0);

  useEffect(() => {
    if (request === 0) return;
    focusFirstInvalidField(ref.current);
  }, [request]);

  const requestFocus = useCallback(() => setRequest((n) => n + 1), []);
  return { ref, requestFocus };
}
