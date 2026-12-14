import { createContext, useContext } from "react";
import type { Settings_Serialize } from "../bindings";

export interface SettingsAccess {
  settings: Settings_Serialize;
  /** The terminal font to use: the one set, else an installed Nerd Font, else empty for the built-in fonts. */
  terminalFont: string;
  update: (changes: Partial<Settings_Serialize>) => void;
}

export const FONT_SIZES = [10, 11, 12, 13, 14, 16, 18, 20, 24];
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 32;
const LINE_HEIGHT_RATIO = 1.5;

export function clampFontSize(size: number): number {
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(size) || MIN_FONT_SIZE));
}

export function editorFontOptions(size: number): { fontSize: number; lineHeight: number } {
  const fontSize = clampFontSize(size);
  return { fontSize, lineHeight: Math.round(fontSize * LINE_HEIGHT_RATIO) };
}

export const SettingsContext = createContext<SettingsAccess | null>(null);

export function useSettings(): SettingsAccess {
  const access = useContext(SettingsContext);
  if (!access) throw new Error("useSettings needs a SettingsContext provider");
  return access;
}
