import type { ITheme } from "@xterm/xterm";

export function terminalTheme(): ITheme {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    background: token("--color-terminal"),
    foreground: token("--terminal-text"),
    cursor: token("--terminal-text"),
    cursorAccent: token("--color-terminal"),
    selectionBackground: token("--color-selected"),
    black: token("--ansi-black"),
    red: token("--status-crashed"),
    green: token("--status-finished"),
    yellow: token("--status-input"),
    blue: token("--status-working"),
    magenta: token("--status-permission"),
    cyan: token("--ansi-cyan"),
    white: token("--ansi-white"),
    brightBlack: token("--color-text-muted"),
    brightRed: token("--ansi-bright-red"),
    brightGreen: token("--ansi-bright-green"),
    brightYellow: token("--ansi-bright-yellow"),
    brightBlue: token("--ansi-bright-blue"),
    brightMagenta: token("--ansi-bright-magenta"),
    brightCyan: token("--ansi-bright-cyan"),
    brightWhite: token("--ansi-bright-white"),
  };
}

export function onThemeChange(listener: () => void): () => void {
  const query = window.matchMedia("(prefers-color-scheme: light)");
  query.addEventListener("change", listener);
  const chosen = new MutationObserver(listener);
  chosen.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => {
    query.removeEventListener("change", listener);
    chosen.disconnect();
  };
}
