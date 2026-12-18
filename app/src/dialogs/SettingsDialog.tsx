import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { Agent, DiffLayout, FontWeight, LayoutMode, Settings_Serialize, Theme, Update, WhereToRun } from "../bindings";
import { AGENT_NAME, AGENTS } from "../state/agents";
import { clampFontSize, FONT_SIZES } from "../state/settings";
import { Dialog } from "./Dialog";

interface Props {
  settings: Settings_Serialize;
  nerdFont: string | null;
  update: Update | null;
  onSave: (changes: Partial<Settings_Serialize>) => void;
  onClose: () => void;
}

const ZOOM_PERCENTS = [100, 110, 125, 150, 175, 200];

function FontSizeField({ id, label, value, onChange }: { id: string; label: string; value: number; onChange: (size: number) => void }) {
  const sizes = [...new Set([...FONT_SIZES, value])].sort((a, b) => a - b);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="select" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {sizes.map((size) => (
          <option key={size} value={size}>
            {size}px
          </option>
        ))}
      </select>
    </div>
  );
}

export function SettingsDialog({ settings, nerdFont, update, onSave, onClose }: Props) {
  const [zoomPercent, setZoomPercent] = useState(settings.zoomPercent);
  const [theme, setTheme] = useState(settings.theme);
  const [terminalFont, setTerminalFont] = useState(settings.terminalFont);
  const [terminalFontSize, setTerminalFontSize] = useState(clampFontSize(settings.terminalFontSize));
  const [terminalFontWeight, setTerminalFontWeight] = useState(settings.terminalFontWeight);
  const [editorFontSize, setEditorFontSize] = useState(clampFontSize(settings.editorFontSize));
  const [defaultLayout, setDefaultLayout] = useState(settings.defaultLayout);
  const [defaultWhere, setDefaultWhere] = useState(settings.defaultWhere);
  const [defaultAgent, setDefaultAgent] = useState(settings.defaultAgent);
  const [diffLayout, setDiffLayout] = useState(settings.diffLayout);
  const [version, setVersion] = useState("");

  useEffect(() => {
    getVersion().then(setVersion, () => undefined);
  }, []);

  const save = () => {
    onSave({ zoomPercent, theme, terminalFont: terminalFont.trim(), terminalFontSize, terminalFontWeight, editorFontSize, defaultLayout, defaultWhere, defaultAgent, diffLayout });
    onClose();
  };

  const zoomOptions = [...new Set([...ZOOM_PERCENTS, zoomPercent])].sort((a, b) => a - b);
  const footer = (
    <>
      <span className="dialog-footer-note">
        {version && `Version ${version}`}
        {update && (
          <>
            {" · "}
            <button type="button" className="link-button" onClick={() => void openUrl(update.url)}>
              {update.version} available
            </button>
          </>
        )}
      </span>
      <button type="button" className="btn" onClick={onClose}>
        Cancel <span className="kbd">Esc</span>
      </button>
      <button type="button" className="btn btn-primary" onClick={save}>
        Save
      </button>
    </>
  );

  return (
    <Dialog title="Settings" onCancel={onClose} footer={footer}>
      <div className="field">
        <label htmlFor="st-zoom">UI scale</label>
        <select id="st-zoom" className="select" value={zoomPercent} onChange={(event) => setZoomPercent(Number(event.target.value))} data-autofocus>
          {zoomOptions.map((percent) => (
            <option key={percent} value={percent}>
              {percent}%
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="st-theme">Theme</label>
        <select id="st-theme" className="select" value={theme} onChange={(event) => setTheme(event.target.value as Theme)}>
          <option value="system">Match the system</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="black">Black</option>
        </select>
      </div>
      <FontSizeField id="st-terminal-size" label="Terminal text size" value={terminalFontSize} onChange={setTerminalFontSize} />
      <div className="field">
        <label htmlFor="st-terminal-weight">Terminal text weight</label>
        <select
          id="st-terminal-weight"
          className="select"
          value={terminalFontWeight}
          onChange={(event) => setTerminalFontWeight(event.target.value as FontWeight)}
        >
          <option value="normal">Normal</option>
          <option value="medium">Medium</option>
          <option value="semiBold">Semi-bold</option>
        </select>
      </div>
      <FontSizeField id="st-editor-size" label="Editor text size" value={editorFontSize} onChange={setEditorFontSize} />
      <div className="field">
        <label htmlFor="st-font">
          Terminal font <span className="field-optional">optional</span>
        </label>
        <input
          id="st-font"
          className="input"
          value={terminalFont}
          placeholder={nerdFont ? `Automatic: ${nerdFont}` : "No Nerd Font found; enter an installed font"}
          spellCheck={false}
          onChange={(event) => setTerminalFont(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="st-layout">Layout for new tabs</label>
        <select id="st-layout" className="select" value={defaultLayout} onChange={(event) => setDefaultLayout(event.target.value as LayoutMode)}>
          <option value="terminal">Terminal</option>
          <option value="both">Both</option>
          <option value="ide">IDE</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="st-where">New sessions start in</label>
        <select id="st-where" className="select" value={defaultWhere} onChange={(event) => setDefaultWhere(event.target.value as WhereToRun)}>
          <option value="worktree">A new worktree</option>
          <option value="folder">The repo folder</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="st-agent">Agent for new sessions</label>
        <select id="st-agent" className="select" value={defaultAgent} onChange={(event) => setDefaultAgent(event.target.value as Agent)}>
          {AGENTS.map((agent) => (
            <option key={agent} value={agent}>
              {AGENT_NAME[agent]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="st-diff">Diff view</label>
        <select id="st-diff" className="select" value={diffLayout} onChange={(event) => setDiffLayout(event.target.value as DiffLayout)}>
          <option value="sideBySide">Side by side</option>
          <option value="inline">Inline</option>
        </select>
      </div>
    </Dialog>
  );
}
