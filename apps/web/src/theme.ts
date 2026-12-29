// The color theme: light unless this browser stored an explicit dark choice.
// The pre-paint script in index.html repeats `readTheme` and `applyTheme` with
// the same key and values, so a dark choice is on the root before first paint.
export type Theme = 'light' | 'dark';
export const THEME_KEY = 'gab-theme';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

// Dark is the only marked state; styles.css keys the dark tokens and the
// native color scheme off `data-theme="dark"`.
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'dark') root.setAttribute('data-theme', 'dark');
  else root.removeAttribute('data-theme');
}

// The theme on screen right now, which the switch reflects.
export function shownTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'dark'
    ? 'dark'
    : 'light';
}

// Applies the choice now and keeps it for the next visit when storage allows.
export function saveTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage blocked or full: the choice lasts for this page only.
  }
}
