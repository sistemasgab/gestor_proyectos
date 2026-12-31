import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';

type Opener = {
  opener: HTMLElement;
  // Takes focus back when the opener left the page meanwhile.
  fallback?: HTMLElement | null;
};

// Opens a native modal dialog on mount, moves focus to the first element that
// matches `initialFocus`, and gives focus back on unmount.
function useModal(
  { opener, fallback }: Opener,
  close: () => void,
  initialFocus: string,
) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.querySelector<HTMLElement>(initialFocus)?.focus();
    return () => {
      node.close();
      // The browser restores focus only while the dialog is still in the page.
      (opener.isConnected ? opener : fallback)?.focus();
    };
  }, [opener, fallback, initialFocus]);
  return {
    ref,
    onCancel: (e: SyntheticEvent) => {
      e.preventDefault();
      close();
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      close();
    },
  };
}

// A centered modal on the native dialog. It renders on the body because its
// opener may sit in the sidebar, which narrow viewports hide.
export function Dialog({
  title,
  close,
  children,
  ...opener
}: Opener & {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  // Without fields to fill in, focus starts on a control that asks for it, or
  // on "Cancelar".
  const modal = useModal(opener, close, 'input, select, [data-initial-focus]');
  const id = useId();
  return createPortal(
    <dialog {...modal} className="modal" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
      <button
        type="button"
        className="secondary"
        data-initial-focus
        onClick={close}
      >
        Cancelar
      </button>
    </dialog>,
    document.body,
  );
}

const GAP = 4;
const EDGE = 8;
const MIN_HEIGHT = 192;
// Below the opener, or above it when only that side has room.
function place(node: HTMLElement, opener: HTMLElement) {
  const anchor = opener.getBoundingClientRect();
  node.style.maxHeight = '';
  const below = window.innerHeight - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const up = node.offsetHeight > below && above > below;
  node.style.maxHeight = Math.max(up ? above : below, MIN_HEIGHT) + 'px';
  node.style.top = up ? 'auto' : anchor.bottom + GAP + 'px';
  node.style.bottom = up
    ? window.innerHeight - anchor.top + GAP + 'px'
    : 'auto';
  const right = window.innerWidth - node.offsetWidth - EDGE;
  node.style.left = Math.max(EDGE, Math.min(anchor.left, right)) + 'px';
}

// A small panel next to its opener. It is a modal dialog too: the top layer
// keeps scrolling containers from clipping it, and focus stays inside.
export function Popover({
  label,
  close,
  children,
  ...opener
}: Opener & {
  label: string;
  close: () => void;
  children: ReactNode;
}) {
  const modal = useModal(opener, close, 'input, button:not(:disabled)');
  const { ref } = modal;
  const anchor = opener.opener;
  // After the effect above has opened it, so it can be measured.
  useEffect(() => {
    const update = () => place(ref.current!, anchor);
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update);
    };
  }, [ref, anchor]);
  return createPortal(
    <dialog
      {...modal}
      className="popover"
      aria-label={label}
      // The content fills the dialog, so only the backdrop hits it directly.
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="popover-body">{children}</div>
    </dialog>,
    document.body,
  );
}
