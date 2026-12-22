import type * as Monaco from "monaco-editor/editor";
import type { ReviewSide } from "../bindings";
import type { MonacoModule } from "./hooks";
import { type LineRange, linesFor } from "./reviewNotes";

export interface PickedLines extends LineRange {
  side: ReviewSide;
  code: string;
}

export interface Marker extends LineRange {
  side: ReviewSide;
}

/** Adds the "+" beside diff lines, dragging it over a range, and the C key. */
export function attachNoteGutter({ monaco }: MonacoModule, diff: Monaco.editor.IStandaloneDiffEditor, onPick: (lines: PickedLines) => void) {
  const { GUTTER_GLYPH_MARGIN } = monaco.editor.MouseTargetType;
  const sides: [ReviewSide, Monaco.editor.IStandaloneCodeEditor][] = [
    ["old", diff.getOriginalEditor()],
    ["new", diff.getModifiedEditor()],
  ];
  const markers = {} as Record<ReviewSide, Monaco.editor.IEditorDecorationsCollection>;
  const disposables: Monaco.IDisposable[] = [];

  for (const [side, editor] of sides) {
    const hover = editor.createDecorationsCollection();
    markers[side] = editor.createDecorationsCollection();
    let dragFrom: number | null = null;
    let dragTo = 0;

    const pick = ({ startLine, endLine }: LineRange) => {
      const model = editor.getModel();
      if (!model || endLine > model.getLineCount()) return;
      onPick({ side, startLine, endLine, code: model.getLinesContent().slice(startLine - 1, endLine).join("\n") });
    };
    const dragged = (): LineRange => ({ startLine: Math.min(dragFrom ?? dragTo, dragTo), endLine: Math.max(dragFrom ?? dragTo, dragTo) });

    disposables.push(
      editor.onMouseMove(({ target }) => {
        const line = target.position?.lineNumber;
        if (!line) return hover.clear();
        if (dragFrom !== null) dragTo = line;
        const { startLine, endLine } = dragFrom === null ? { startLine: line, endLine: line } : dragged();
        hover.set([
          {
            range: new monaco.Range(startLine, 1, endLine, 1),
            options: { isWholeLine: true, glyphMarginClassName: "ide-note-add", className: dragFrom === null ? undefined : "ide-note-range" },
          },
        ]);
      }),
      editor.onMouseLeave(() => {
        dragFrom = null;
        hover.clear();
      }),
      editor.onMouseDown(({ target, event }) => {
        if (target.type !== GUTTER_GLYPH_MARGIN || !target.position || !event.leftButton) return;
        dragFrom = dragTo = target.position.lineNumber;
      }),
      editor.onMouseUp(() => {
        if (dragFrom === null) return;
        const range = dragFrom === dragTo ? linesFor(dragFrom, editor.getSelection()) : dragged();
        dragFrom = null;
        pick(range);
      }),
      editor.addAction({
        id: "add-review-note",
        label: "Add review note",
        keybindings: [monaco.KeyCode.KeyC],
        keybindingContext: "editorTextFocus",
        contextMenuGroupId: "navigation",
        run: () => {
          const line = editor.getPosition()?.lineNumber;
          if (line) pick(linesFor(line, editor.getSelection()));
        },
      }),
    );
  }

  return {
    mark(list: Marker[]) {
      for (const [side] of sides) {
        markers[side].set(
          list
            .filter((marker) => marker.side === side)
            .map(({ startLine, endLine }) => ({
              range: new monaco.Range(startLine, 1, endLine, 1),
              options: { isWholeLine: true, className: "ide-note-range", linesDecorationsClassName: "ide-note-mark" },
            })),
        );
      }
    },
    dispose: () => disposables.forEach((disposable) => disposable.dispose()),
  };
}

export type NoteGutter = ReturnType<typeof attachNoteGutter>;
