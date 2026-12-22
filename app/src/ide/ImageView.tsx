import { useCallback, useEffect, useRef, useState } from "react";
import { type AppError, commands } from "../bindings";
import { describeError, toAppError } from "./errors";
import { usePoll } from "./hooks";
import { type Action, Message } from "./parts";

const VERSION_POLL_MS = 2000;

/** An image, fitted to the pane, with its size. */
export function ImagePreview({ path, source, actions }: { path: string; source: string; actions?: Action[] }) {
  const [size, setSize] = useState<{ source: string; text: string | null } | null>(null);
  const loaded = size?.source === source ? size : null;
  if (loaded && loaded.text === null) return <Message alert title="Image could not be shown" detail="The file is damaged or is not the type its name says." actions={actions} />;
  return (
    <div className="ide-preview ide-image">
      <img
        src={source}
        alt={path}
        onLoad={({ currentTarget: image }) => setSize({ source, text: `${image.naturalWidth} × ${image.naturalHeight}` })}
        onError={() => setSize({ source, text: null })}
      />
      <span className="ide-muted">{loaded?.text}</span>
    </div>
  );
}

/** Shows an image file and follows changes to it on disk. */
export function ImageView({ workspaceId, path, visible, onOpenInVscode }: {
  workspaceId: string;
  path: string;
  visible: boolean;
  onOpenInVscode: () => void;
}) {
  const [source, setSource] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const version = useRef<string | null | undefined>(undefined);
  const live = useRef(true);

  const load = useCallback(async () => {
    try {
      const image = await commands.readImage(workspaceId, path);
      if (!live.current) return;
      version.current = image.version;
      setSource(image.dataUrl);
      setError(null);
    } catch (caught) {
      if (live.current) setError(toAppError(caught));
    }
  }, [workspaceId, path]);

  useEffect(() => {
    live.current = true;
    void load();
    return () => {
      live.current = false;
    };
  }, [load]);

  const pollVersion = useCallback(async () => {
    const current = await commands.fileVersion(workspaceId, path);
    if (current === version.current) return;
    version.current = current;
    await load();
  }, [workspaceId, path, load]);
  usePoll(pollVersion, VERSION_POLL_MS, visible);

  const actions = [{ label: "Open in VS Code", onClick: onOpenInVscode }];
  if (error) return <Message alert {...describeError(error)} actions={error.kind === "notFound" ? [] : actions} />;
  if (!source) return <Message title="Loading image…" />;
  return <ImagePreview path={path} source={source} actions={actions} />;
}
