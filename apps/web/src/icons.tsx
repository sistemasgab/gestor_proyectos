import type { ReactNode } from 'react';

// Inline icons for the app: one 16px grid and one 1.75px stroke, always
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
export const TableIcon = () => (
  <Icon>
    <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5" />
    <path d="M2.25 6.5h11.5M6.25 6.5v6.75" />
  </Icon>
);
export const SearchIcon = () => (
  <Icon>
    <circle cx="7" cy="7" r="4.25" />
    <path d="m10.25 10.25 3.25 3.25" />
  </Icon>
);
export const FilterIcon = () => (
  <Icon>
    <path d="M2.5 3h11L9.25 8.1v4.4l-2.5 1V8.1Z" />
  </Icon>
);
export const PlusIcon = () => (
  <Icon>
    <path d="M8 3v10M3 8h10" />
  </Icon>
);
export const TrashIcon = () => (
  <Icon>
    <path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5" />
    <path d="M4 4.25 4.6 13a.75.75 0 0 0 .75.7h5.3a.75.75 0 0 0 .75-.7l.6-8.75" />
    <path d="M6.75 7v4M9.25 7v4" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);
export const ChevronRightIcon = () => (
  <Icon>
    <path d="m6 4 4 4-4 4" />
  </Icon>
);
export const ArchiveIcon = () => (
  <Icon>
    <rect x="2.25" y="2.75" width="11.5" height="3" rx="0.75" />
    <path d="M3.25 5.75v6.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1v-6.5" />
    <path d="M6.5 8.5h3" />
  </Icon>
);
export const CommentIcon = () => (
  <Icon>
    <path d="M8 2.5a5.5 5.5 0 0 1 0 11 5.6 5.6 0 0 1-2.6-.63L2.5 13.5l.75-2.7A5.5 5.5 0 0 1 8 2.5Z" />
  </Icon>
);
export const PaperclipIcon = () => (
  <Icon>
    <path d="M13 7.4 8.1 12.3a3 3 0 0 1-4.25-4.25l5-5a2 2 0 0 1 2.85 2.83l-5 5a1 1 0 0 1-1.42-1.41L9.8 5" />
  </Icon>
);
export const ActivityIcon = () => (
  <Icon>
    <path d="M1.75 8h2.5l2-5 3.5 10 2-5h2.5" />
  </Icon>
);
export const FileIcon = () => (
  <Icon>
    <path d="M9.25 2.25h-4.5a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1h6.5a1 1 0 0 0 1-1v-7.5Z" />
    <path d="M9.25 2.25v3h3M6 8.5h4M6 10.75h4" />
  </Icon>
);
export const DownloadIcon = () => (
  <Icon>
    <path d="M8 2.5V10M4.75 7 8 10.25 11.25 7M2.75 13.25h10.5" />
  </Icon>
);
export const PencilIcon = () => (
  <Icon>
    <path d="M10.5 2.9a1.4 1.4 0 0 1 2 2L5.25 12.15l-2.75.75.75-2.75Z" />
    <path d="m9.25 4.15 2 2" />
  </Icon>
);
export const MailIcon = () => (
  <Icon>
    <rect x="1.75" y="3.25" width="12.5" height="9.5" rx="1.5" />
    <path d="m2.25 4.75 5.75 4 5.75-4" />
  </Icon>
);
export const KeyIcon = () => (
  <Icon>
    <circle cx="5.25" cy="10.75" r="2.75" />
    <path d="m7.25 8.75 6-6M11 5l1.75 1.75M9.25 6.75l1.5 1.5" />
  </Icon>
);
export const CheckCircleIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <path d="m5.5 8.25 1.75 1.75 3.25-3.75" />
  </Icon>
);
export const ClockIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <path d="M8 4.75V8l2.25 1.5" />
  </Icon>
);
export const CopyIcon = () => (
  <Icon>
    <rect x="5.75" y="5.75" width="8" height="8" rx="1.5" />
    <path d="M10.25 5.75v-2a1.5 1.5 0 0 0-1.5-1.5h-5a1.5 1.5 0 0 0-1.5 1.5v5a1.5 1.5 0 0 0 1.5 1.5h2" />
  </Icon>
);
export const MoonIcon = () => (
  <Icon>
    <path d="M13.25 9.6A5.5 5.5 0 0 1 6.4 2.75a5.5 5.5 0 1 0 6.85 6.85Z" />
  </Icon>
);
export const BellIcon = () => (
  <Icon>
    <path d="M4 6.5a4 4 0 0 1 8 0c0 3 1.25 4.5 1.75 5H2.25C2.75 11 4 9.5 4 6.5Z" />
    <path d="M6.5 13.75a1.6 1.6 0 0 0 3 0" />
  </Icon>
);
export const ArrowLeftIcon = () => (
  <Icon>
    <path d="M13 8H3M7 4 3 8l4 4" />
  </Icon>
);
export const StatusIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="5.75" />
    <circle cx="8" cy="8" r="1" />
  </Icon>
);
export const CalendarIcon = () => (
  <Icon>
    <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
    <path d="M2.5 6.75h11M5.5 2v2.75M10.5 2v2.75" />
  </Icon>
);
export const HashIcon = () => (
  <Icon>
    <path d="M6.5 2.5 5 13.5M11 2.5l-1.5 11M3 6h10.5M2.5 10H13" />
  </Icon>
);
export const TextIcon = () => (
  <Icon>
    <path d="M3 5V3h10v2M8 3v10M6.25 13h3.5" />
  </Icon>
);
export const ListIcon = () => (
  <Icon>
    <path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.75 4h.01M2.75 8h.01M2.75 12h.01" />
  </Icon>
);
export const ArrowRightIcon = () => (
  <Icon>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Icon>
);
export const ArrowUpIcon = () => (
  <Icon>
    <path d="M8 13V3M4 7l4-4 4 4" />
  </Icon>
);
export const ArrowDownIcon = () => (
  <Icon>
    <path d="M8 3v10M4 9l4 4 4-4" />
  </Icon>
);
export const MoreIcon = () => (
  <Icon>
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" />
  </Icon>
);
