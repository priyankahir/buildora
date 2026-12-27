'use client';

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Radix returns focus only to a <DialogTrigger>. Our dialogs are opened from state, so
 * without this focus would fall to <body> when they close. Pass the dialog's `open`
 * flag and where focus should go back to: the first element still on the page wins
 * (e.g. the button that opened the dialog, else a heading if that button is gone).
 * Refs are stable objects, so the effect runs only when `open` changes.
 */
export function useFocusReturn(
  open: boolean,
  target: RefObject<HTMLElement | null>,
  fallback?: RefObject<HTMLElement | null>,
) {
  const wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed) return;
    // After the closing render has settled (the dialog may still be animating out).
    const timer = setTimeout(() => {
      const element = [target.current, fallback?.current].find((el) => el?.isConnected);
      element?.focus();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [open, target, fallback]);
}
