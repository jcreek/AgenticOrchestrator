export type PreviewKind = "markdown" | "svg" | "image";

const KINDS: Record<string, PreviewKind> = {
  md: "markdown",
  markdown: "markdown",
  svg: "svg",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
};

/** How a file can be previewed. An `image` has no text to edit or compare. */
export function previewKind(path: string): PreviewKind | null {
  return KINDS[/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? ""] ?? null;
}

export function svgUrl(text: string): string {
  // Half of a character pair, which an edit can leave behind, cannot be encoded.
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text.replace(/[\uD800-\uDFFF]/gu, "\uFFFD"))}`;
}

export type LinkTarget = { type: "web"; url: string } | { type: "file"; path: string } | { type: "heading"; slug: string };

function decoded(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** Where a link or image in the Markdown file at `from` leads, or null for anywhere the app does not go. */
export function linkTarget(from: string, href: string): LinkTarget | null {
  if (href.startsWith("#")) {
    const slug = decoded(href.slice(1));
    return slug ? { type: "heading", slug } : null;
  }
  if (/^https?:\/\//i.test(href)) return { type: "web", url: href };
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("//")) return null;
  const path = decoded(href.replace(/[?#].*$/, ""));
  if (!path || path.includes("\\")) return null;
  const parts = path.startsWith("/") ? [] : from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "..") {
      if (parts.pop() === undefined) return null;
    } else if (part && part !== ".") parts.push(part);
  }
  return parts.length > 0 ? { type: "file", path: parts.join("/") } : null;
}

/** The name GitHub gives a heading, which links within a document use. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}
