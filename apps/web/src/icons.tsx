import type { ReactNode } from 'react';

// Inline icons for the app chrome: one 16px grid and one 1.75px stroke, always
// decorative (the control that holds them carries the accessible name).
function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}
export const HomeIcon = () => (
  <Icon>
    <path d="M2.5 7.2 8 2.5l5.5 4.7v5.3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1Z" />
    <path d="M6.5 13.5V9.75h3v3.75" />
  </Icon>
);
export const UsersIcon = () => (
  <Icon>
    <circle cx="6" cy="5.25" r="2.5" />
    <path d="M1.75 13.5a4.25 4.25 0 0 1 8.5 0" />
    <path d="M10.75 2.95a2.5 2.5 0 0 1 0 4.6" />
    <path d="M12.25 9.9a4.25 4.25 0 0 1 2 3.6" />
  </Icon>
);
export const MenuIcon = () => (
  <Icon>
    <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />
  </Icon>
);
export const ChevronDownIcon = () => (
  <Icon>
    <path d="m4 6 4 4 4-4" />
  </Icon>
);
