// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  applyTheme,
  readTheme,
  saveTheme,
  shownTheme,
  THEME_KEY,
} from '../src/theme';
import html from '../index.html?raw';

const root = document.documentElement;

afterEach(() => {
  root.removeAttribute('data-theme');
  localStorage.clear();
  vi.restoreAllMocks();
});

it('defaults to light when nothing is stored', () => {
  expect(readTheme()).toBe('light');
});

it('reads a stored dark choice', () => {
  localStorage.setItem(THEME_KEY, 'dark');
  expect(readTheme()).toBe('dark');
});

it('falls back to light for any other stored value', () => {
  localStorage.setItem(THEME_KEY, 'sepia');
  expect(readTheme()).toBe('light');
});

it('falls back to light when storage throws', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  expect(readTheme()).toBe('light');
});

it('marks the root only for dark', () => {
  expect(shownTheme()).toBe('light');
  applyTheme('dark');
  expect(root.getAttribute('data-theme')).toBe('dark');
  expect(shownTheme()).toBe('dark');
  applyTheme('light');
  expect(root.hasAttribute('data-theme')).toBe(false);
  expect(shownTheme()).toBe('light');
});

it('applies and persists a choice', () => {
  saveTheme('dark');
  expect(root.getAttribute('data-theme')).toBe('dark');
  expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  saveTheme('light');
  expect(root.hasAttribute('data-theme')).toBe(false);
  expect(localStorage.getItem(THEME_KEY)).toBe('light');
});

// The pre-paint script in index.html must agree with this module.
const prePaint = () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  expect(script).toBeDefined();
  new Function(script!)();
};

it('applies a stored dark choice before the app loads', () => {
  localStorage.setItem(THEME_KEY, 'dark');
  prePaint();
  expect(root.getAttribute('data-theme')).toBe('dark');
});

it('leaves the root light before the app loads without a dark choice', () => {
  localStorage.setItem(THEME_KEY, 'sepia');
  prePaint();
  expect(root.hasAttribute('data-theme')).toBe(false);
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  prePaint();
  expect(root.hasAttribute('data-theme')).toBe(false);
});

it('still applies a choice when storage cannot be written', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('quota');
  });
  saveTheme('dark');
  expect(root.getAttribute('data-theme')).toBe('dark');
});
