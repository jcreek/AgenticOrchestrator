const BUILT_IN_FONTS = '"Cascadia Mono", Consolas, ui-monospace, "SF Mono", Menlo, monospace';

export const TERMINAL_FONT_WEIGHTS = { normal: "400", medium: "500", semiBold: "600" } as const;

export function terminalFontFamily(custom: string): string {
  const name = custom.replace(/"/g, "").trim();
  return name ? `"${name}", ${BUILT_IN_FONTS}` : BUILT_IN_FONTS;
}
