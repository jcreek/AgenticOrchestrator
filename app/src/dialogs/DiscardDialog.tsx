import { Dialog } from "./Dialog";

export function DiscardDialog({ paths, onConfirm, onCancel }: { paths: string[]; onConfirm: () => void; onCancel: () => void }) {
  const footer = (
    <>
      <button type="button" className="btn" onClick={onCancel} data-autofocus>
        Cancel <span className="kbd">Esc</span>
      </button>
      <button type="button" className="btn btn-primary" onClick={onConfirm}>
        Discard changes
      </button>
    </>
  );

  return (
    <Dialog title={paths.length === 1 ? "Discard changes to 1 file?" : `Discard changes to ${paths.length} files?`} onCancel={onCancel} footer={footer}>
      <p className="choice-detail dialog-text">
        Changed files go back to the last commit and new files are deleted. This cannot be undone.
      </p>
      <ul className="output discard-list" aria-label="Files to discard">
        {paths.map((path) => (
          <li key={path}>
            <bdi>{path}</bdi>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
