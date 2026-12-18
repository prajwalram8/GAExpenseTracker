import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  THEME_STORAGE_KEY,
  applyThemePreference,
  categoryColorStyle,
  getStoredThemePreference,
  useTheme,
} from '../theme';

type MatchMediaListener = (ev: MediaQueryListEvent) => void;

function mockMatchMedia(initialDark: boolean) {
  let dark = initialDark;
  const listeners = new Set<MatchMediaListener>();

  const mql = {
    get matches() {
      return dark;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: vi.fn((_type: string, cb: MatchMediaListener) => {
      listeners.add(cb);
    }),
    removeEventListener: vi.fn((_type: string, cb: MatchMediaListener) => {
      listeners.delete(cb);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn(() => mql),
  });

  return {
    emit(nextDark: boolean) {
      dark = nextDark;
      const event = { matches: nextDark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const cb of [...listeners]) {
        cb(event);
      }
    },
  };
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.removeAttribute('data-theme-pref');
  document.documentElement.style.colorScheme = '';
  document.head.innerHTML = '<meta name="theme-color" content="#F6F8F7" />';
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('theme utilities and system matching', () => {
  it('resolves system default to light or dark and updates color-scheme and theme-color meta', () => {
    mockMatchMedia(false);
    expect(applyThemePreference('system', { persist: false })).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      THEME_COLOR_LIGHT,
    );

    mockMatchMedia(true);
    expect(applyThemePreference('system', { persist: false })).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute('content')).toBe(
      THEME_COLOR_DARK,
    );
  });

  it('persists explicit light and dark selection in localStorage', () => {
    mockMatchMedia(false);
    applyThemePreference('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(getStoredThemePreference()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    applyThemePreference('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(getStoredThemePreference()).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('follows live matchMedia changes in system mode but ignores them when overridden', () => {
    const media = mockMatchMedia(false);
    const { result } = renderHook(() => useTheme());
    expect(result.current.preference).toBe('system');
    expect(result.current.resolvedTheme).toBe('light');

    act(() => {
      media.emit(true);
    });
    expect(result.current.resolvedTheme).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    act(() => {
      result.current.setPreference('light');
    });
    expect(result.current.preference).toBe('light');
    expect(result.current.resolvedTheme).toBe('light');

    act(() => {
      media.emit(false);
    });
    act(() => {
      media.emit(true);
    });
    expect(result.current.resolvedTheme).toBe('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('tolerates localStorage exceptions gracefully', () => {
    mockMatchMedia(true);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Storage denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage denied');
    });

    expect(getStoredThemePreference()).toBe('system');
    expect(applyThemePreference('dark')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });

  it('exposes --cat CSS custom property on categoryColorStyle', () => {
    const style = categoryColorStyle('#1e293b', { width: '40%' }) as Record<string, unknown>;
    expect(style['--cat']).toBe('#1e293b');
    expect(style.width).toBe('40%');
  });
});
