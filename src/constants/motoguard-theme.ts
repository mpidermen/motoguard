export type ThemePreference = "light" | "dark" | "system";
export type ResolvedScheme = "light" | "dark";

export type AppTheme = {
  scheme: ResolvedScheme;
  isDark: boolean;
  background: string;
  surface: string;
  surfaceAlt: string;
  surfaceElevated: string;
  heroBg: string;
  heroSurface: string;
  heroBorder: string;
  heroText: string;
  heroTextMuted: string;
  border: string;
  borderSubtle: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  primaryBorder: string;
  primaryText: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  warningText: string;
  danger: string;
  dangerSoft: string;
  info: string;
  infoSoft: string;
  inputBg: string;
  inputBorder: string;
  placeholder: string;
  backdrop: string;
  tabBarBg: string;
  tabBarBorder: string;
  switchTrackOff: string;
  switchThumb: string;
  mapPlaceholder: string;
  mapOverlayBg: string;
};

export const LIGHT_THEME: AppTheme = {
  scheme: "light",
  isDark: false,
  background: "#F3F6FB",
  surface: "#FFFFFF",
  surfaceAlt: "#F7F9FC",
  surfaceElevated: "#FFFFFF",
  heroBg: "#0F1F3D",
  heroSurface: "#1B3158",
  heroBorder: "#2A4574",
  heroText: "#FFFFFF",
  heroTextMuted: "#B8C7E0",
  border: "#E4EAF3",
  borderSubtle: "#EEF2F8",
  text: "#0F1F3D",
  textSecondary: "#475569",
  textMuted: "#7D8A9E",
  primary: "#2B6BE6",
  primarySoft: "#EAF1FF",
  primaryBorder: "#C9DCFF",
  primaryText: "#2563EB",
  success: "#159962",
  successSoft: "#E8F8F0",
  warning: "#C97A12",
  warningSoft: "#FFF4E0",
  warningText: "#9A520B",
  danger: "#DC3E42",
  dangerSoft: "#FDECEC",
  info: "#2B6BE6",
  infoSoft: "#EAF1FF",
  inputBg: "#F8FAFC",
  inputBorder: "#DDE4EF",
  placeholder: "#94A3B8",
  backdrop: "rgba(15, 23, 42, 0.56)",
  tabBarBg: "#FFFFFF",
  tabBarBorder: "#E6ECF4",
  switchTrackOff: "#CBD5E1",
  switchThumb: "#FFFFFF",
  mapPlaceholder: "#E5EAF1",
  mapOverlayBg: "rgba(255, 255, 255, 0.95)",
};

export const DARK_THEME: AppTheme = {
  scheme: "dark",
  isDark: true,
  background: "#0B1220",
  surface: "#131E33",
  surfaceAlt: "#192640",
  surfaceElevated: "#1C2B47",
  heroBg: "#152542",
  heroSurface: "#1E3357",
  heroBorder: "#2C4775",
  heroText: "#F8FAFC",
  heroTextMuted: "#9FB2D0",
  border: "#22324F",
  borderSubtle: "#1B2942",
  text: "#F1F5F9",
  textSecondary: "#B6C3D8",
  textMuted: "#7B8CA6",
  primary: "#4C8BF5",
  primarySoft: "rgba(76, 139, 245, 0.16)",
  primaryBorder: "rgba(76, 139, 245, 0.35)",
  primaryText: "#74A8FF",
  success: "#34D399",
  successSoft: "rgba(52, 211, 153, 0.15)",
  warning: "#FBBF24",
  warningSoft: "rgba(251, 191, 36, 0.15)",
  warningText: "#FCD34D",
  danger: "#F87171",
  dangerSoft: "rgba(248, 113, 113, 0.16)",
  info: "#60A5FA",
  infoSoft: "rgba(96, 165, 250, 0.16)",
  inputBg: "#0E1728",
  inputBorder: "#283A5A",
  placeholder: "#64748B",
  backdrop: "rgba(2, 6, 23, 0.76)",
  tabBarBg: "#101A2D",
  tabBarBorder: "#1E2D48",
  switchTrackOff: "#334155",
  switchThumb: "#F8FAFC",
  mapPlaceholder: "#0F172A",
  mapOverlayBg: "rgba(19, 30, 51, 0.94)",
};
