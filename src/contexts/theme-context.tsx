import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { useColorScheme } from "../hooks/use-color-scheme";
import * as SystemUI from "expo-system-ui";
import { StatusBar } from "expo-status-bar";
import {
  AppTheme,
  DARK_THEME,
  LIGHT_THEME,
  ResolvedScheme,
  ThemePreference,
} from "../constants/motoguard-theme";

const STORAGE_KEY = "motoguard_theme_preference";

type ThemeContextValue = {
  preference: ThemePreference;
  scheme: ResolvedScheme;
  isDark: boolean;
  theme: AppTheme;
  ready: boolean;
  setPreference: (next: ThemePreference) => Promise<void>;
};

const ThemeContext = createContext<ThemeContextValue>({
  preference: "system",
  scheme: "light",
  isDark: false,
  theme: LIGHT_THEME,
  ready: false,
  setPreference: async () => {},
});

function isThemePreference(value: string | null): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

async function readSavedPreference(): Promise<ThemePreference | null> {
  try {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      const val = window.localStorage.getItem(STORAGE_KEY);
      return isThemePreference(val) ? val : null;
    }
    const val = await AsyncStorage.getItem(STORAGE_KEY);
    return isThemePreference(val) ? val : null;
  } catch {
    return null;
  }
}

async function writeSavedPreference(value: ThemePreference): Promise<void> {
  try {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, value);
      return;
    }
    await AsyncStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Abaikan kegagalan penyimpanan lokal tanpa memblokir UI.
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>("system");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    readSavedPreference().then((saved) => {
      if (!active) return;
      if (saved) setPreferenceState(saved);
      setReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  const scheme: ResolvedScheme =
    preference === "system"
      ? systemScheme === "dark"
        ? "dark"
        : "light"
      : preference;

  const isDark = scheme === "dark";
  const theme = isDark ? DARK_THEME : LIGHT_THEME;

  useEffect(() => {
    if (Platform.OS === "web") return;
    SystemUI.setBackgroundColorAsync(theme.background).catch(() => {});
  }, [theme.background]);

  const setPreference = useCallback(async (next: ThemePreference) => {
    setPreferenceState(next);
    await writeSavedPreference(next);
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      scheme,
      isDark,
      theme,
      ready,
      setPreference,
    }),
    [preference, scheme, isDark, theme, ready, setPreference]
  );

  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={isDark ? "light" : "dark"} />
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
