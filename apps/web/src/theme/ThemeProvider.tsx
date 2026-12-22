import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { applyThemeToDocument, THEME_LIST, THEMES } from './themes';
import type { ThemeId, ThemeTokens } from './tokens';

const STORAGE_KEY = 'epart-theme-id';

interface ThemeContextValue {
  theme: ThemeTokens;
  themeId: ThemeId;
  setThemeId: (id: ThemeId) => void;
  toggleTheme: () => void;
  themes: ThemeTokens[];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function loadInitialThemeId(): ThemeId {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved in THEMES) {
      return saved as ThemeId;
    }
  } catch {
    // ignore storage errors
  }
  return 'vaporwave-dark';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<ThemeId>(loadInitialThemeId);
  const theme = THEMES[themeId] ?? THEMES['vaporwave-dark'];

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      window.localStorage.setItem(STORAGE_KEY, theme.id);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      themeId: theme.id,
      setThemeId: (id) => {
        if (id in THEMES) setThemeIdState(id);
      },
      toggleTheme: () => {
        setThemeIdState((curr) => {
          const idx = THEME_LIST.findIndex((t) => t.id === curr);
          const next = THEME_LIST[(idx + 1) % THEME_LIST.length];
          return next ? next.id : 'vaporwave-dark';
        });
      },
      themes: THEME_LIST,
    }),
    [theme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used inside a ThemeProvider');
  }
  return ctx;
}
