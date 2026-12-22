import { openUrl } from "@tauri-apps/plugin-opener";
import createDOMPurify from "dompurify";
import { Marked } from "marked";
import { type MouseEvent, useEffect, useRef } from "react";
import { commands } from "../bindings";
import { headingSlug, linkTarget } from "./preview";

const marked = new Marked({ gfm: true });

// Its own instance, because hooks apply to every use of one and Monaco has DOMPurify too.
const purify = createDOMPurify(window);
purify.addHook("afterSanitizeAttributes", (node) => {
  if (node.nodeName !== "IMG") return;
  const source = node.getAttribute("src") ?? "";
  node.removeAttribute("srcset");
  if (source.startsWith("data:image/")) return;
  // Loaded below, through the app, if it is a file in the workspace.
  node.removeAttribute("src");
  node.setAttribute("data-source", source);
});

function render(text: string): DocumentFragment {
  const content = purify.sanitize(marked.parse(text, { async: false }), {
    USE_PROFILES: { html: true },
    // Nothing in a document may restyle the app, ask for input or fetch media.
    FORBID_TAGS: ["style", "form", "button", "textarea", "select", "video", "audio", "source", "track", "picture"],
    FORBID_ATTR: ["style", "class", "background"],
    SANITIZE_NAMED_PROPS: true,
    RETURN_DOM_FRAGMENT: true,
  });
  return content ?? document.createDocumentFragment();
}

function showNotLoaded(image: HTMLImageElement) {
  const note = document.createElement("span");
  note.className = "ide-markdown-noimage";
  note.textContent = `Image not shown: ${image.alt || image.dataset.source || "no address"}`;
  note.title = image.dataset.source ?? "";
  image.replaceWith(note);
}

/** Shows Markdown as a page. Its HTML is sanitised, and only images from the workspace are loaded. */
export function MarkdownPreview({ workspaceId, path, text, onOpenFile }: {
  workspaceId: string;
  path: string;
  text: string;
  onOpenFile: (path: string) => void;
}) {
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    const content = render(text);
    for (const input of content.querySelectorAll("input")) {
      if (input.type === "checkbox") input.disabled = true;
      else input.remove();
    }
    for (const image of content.querySelectorAll<HTMLImageElement>("img[data-source]")) {
      const target = linkTarget(path, image.dataset.source ?? "");
      if (target?.type !== "file") {
        showNotLoaded(image);
        continue;
      }
      commands.readImage(workspaceId, target.path).then(
        ({ dataUrl }) => {
          if (live) image.src = dataUrl;
        },
        () => {
          if (live) showNotLoaded(image);
        },
      );
    }
    page.current?.replaceChildren(content);
    return () => {
      live = false;
    };
  }, [workspaceId, path, text]);

  const onClick = (event: MouseEvent) => {
    const link = event.target instanceof Element ? event.target.closest("a, area") : null;
    if (!link) return;
    // The app's own window must never follow a link.
    event.preventDefault();
    if (event.type !== "click") return;
    const target = linkTarget(path, link.getAttribute("href") ?? "");
    if (target?.type === "web") openUrl(target.url).catch(() => undefined);
    else if (target?.type === "file") onOpenFile(target.path);
    else if (target?.type === "heading") {
      const headings = [...(page.current?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])];
      headings.find((heading) => headingSlug(heading.textContent ?? "") === target.slug)?.scrollIntoView();
    }
  };

  return (
    <div className="ide-preview" tabIndex={0} role="document" aria-label={`Preview of ${path}`} onClick={onClick} onAuxClick={onClick}>
      <div ref={page} className="ide-markdown" />
    </div>
  );
}
