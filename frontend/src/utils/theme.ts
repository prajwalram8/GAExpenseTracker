import { type CSSProperties, useEffect, useState } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'pledge-theme';
export const THEME_COLOR_LIGHT = '#F6F8F7';
export const THEME_COLOR_DARK = '#0A1210';

export function getStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') {
      return raw;
    }
  } catch {
    // Ignore restricted/private-browsing storage errors.
  }
  return 'system';
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  return pref === 'system' ? getSystemTheme() : pref;
}

function updateThemeColorMeta(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined' || !document.head) return;
  const color = resolved === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
  let meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.setAttribute('name', 'theme-color');
    document.head.appendChild(meta);
  }
  meta.setAttribute('content', color);
}

export function applyThemePreference(
  pref: ThemePreference,
  options?: { persist?: boolean },
): ResolvedTheme {
  const resolved = resolveTheme(pref);
  if (options?.persist !== false && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, pref);
    } catch {
      // Ignore storage failures so theme still applies for the active session.
    }
  }
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.setAttribute('data-theme-pref', pref);
    root.style.colorScheme = resolved;
    updateThemeColorMeta(resolved);
  }
  return resolved;
}

export function categoryColorStyle(
  colorHex: string | null | undefined,
  extra?: CSSProperties,
): CSSProperties {
  const trimmed = colorHex?.trim();
  return {
    ...extra,
    '--cat': trimmed || 'var(--accent-primary)',
  } as CSSProperties;
}

export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    getStoredThemePreference(),
  );
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getStoredThemePreference()),
  );

  useEffect(() => {
    applyThemePreference(preference, { persist: false });

    if (
      preference !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setResolvedTheme(applyThemePreference('system', { persist: false }));
    };

    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    return undefined;
  }, [preference]);

  function setPreference(next: ThemePreference) {
    setPreferenceState(next);
    setResolvedTheme(applyThemePreference(next, { persist: true }));
  }

  return { preference, resolvedTheme, setPreference };
}
