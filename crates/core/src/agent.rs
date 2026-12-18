//! The coding agents a session can run, and the command line each one is started with.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Prefix of the session title the app gives a Hermes session, so it can resume that exact session.
const HERMES_TITLE_PREFIX: &str = "agentic-orchestrator-";

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Agent {
    #[default]
    Claude,
    Codex,
    Hermes,
}

/// How an agent is started. `New` and `Resume` carry the id the app assigned to the session;
/// `Continue` picks up the agent's latest session in the working folder, and `Pick` opens the
/// agent's own picker of the sessions in the working folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AgentLaunch {
    New(Uuid),
    Resume(Uuid),
    Continue,
    Pick,
}

impl Agent {
    pub const ALL: [Agent; 3] = [Agent::Claude, Agent::Codex, Agent::Hermes];

    /// The program looked up on PATH.
    pub fn program(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
            Agent::Hermes => "hermes",
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Agent::Claude => "Claude Code",
            Agent::Codex => "Codex",
            Agent::Hermes => "Hermes",
        }
    }

    /// Whether the agent's own CLI reports session status (`claude agents --json`); the others
    /// are followed by their terminal output instead.
    pub fn reports_status(self) -> bool {
        self == Agent::Claude
    }

    /// Whether the app can name a session up front and later resume exactly that session.
    pub fn resumes_by_id(self) -> bool {
        matches!(self, Agent::Claude | Agent::Hermes)
    }

    /// Whether the agent can continue its latest session in the working folder. Hermes cannot:
    /// its `--continue` is not scoped to the folder, so it could pick up another project's session.
    pub fn can_continue(self) -> bool {
        self == Agent::Codex
    }

    /// Whether the agent has its own picker limited to the working folder's sessions. Hermes's
    /// picker lists every project's sessions, so it is not offered.
    pub fn can_pick(self) -> bool {
        self == Agent::Codex
    }

    /// The arguments that start this agent, in order, or `None` for a launch it does not support.
    /// A blank `prompt` is ignored.
    pub fn args(self, launch: AgentLaunch, extra_args: &[String], prompt: Option<&str>) -> Option<Vec<String>> {
        let prompt = prompt.filter(|prompt| !prompt.trim().is_empty());
        let mut args: Vec<String> = Vec::new();
        match (self, launch) {
            (Agent::Claude, AgentLaunch::New(id)) => args.extend(["--session-id".into(), id.to_string()]),
            (Agent::Claude, AgentLaunch::Resume(id)) => args.extend(["--resume".into(), id.to_string()]),
            (Agent::Codex, AgentLaunch::New(_)) => {}
            // Root options are merged into `resume`, so the extra arguments go before it as for a new session.
            (Agent::Codex, AgentLaunch::Continue) => {
                args.extend_from_slice(extra_args);
                args.extend(["resume".into(), "--last".into()]);
                return Some(args);
            }
            // Without `--last`, `resume` lists the sessions started in the working folder.
            (Agent::Codex, AgentLaunch::Pick) => {
                args.extend_from_slice(extra_args);
                args.push("resume".into());
                return Some(args);
            }
            (Agent::Hermes, AgentLaunch::New(id)) => {
                args.extend(["chat".into(), "--continue".into(), hermes_title(id), "--create-if-missing".into()]);
            }
            // The session was created without a recorded folder; stay in the tab's folder regardless.
            (Agent::Hermes, AgentLaunch::Resume(id)) => {
                args.extend(["chat".into(), "--continue".into(), hermes_title(id), "--no-restore-cwd".into()]);
            }
            _ => return None,
        }
        args.extend_from_slice(extra_args);
        if let (AgentLaunch::New(_), Some(prompt)) = (launch, prompt) {
            match self {
                // `--` keeps a prompt that starts with a dash from being read as an option.
                Agent::Claude | Agent::Codex => args.extend(["--".into(), prompt.to_owned()]),
                // On a terminal, `--query` seeds the interactive session with its first turn.
                Agent::Hermes => args.push(format!("--query={prompt}")),
            }
        }
        Some(args)
    }
}

/// The title the app gives the Hermes session it starts with `id`.
pub fn hermes_title(id: Uuid) -> String {
    format!("{HERMES_TITLE_PREFIX}{id}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn extra() -> Vec<String> {
        vec!["--model".into(), "m".into()]
    }

    #[test]
    fn claude_starts_with_an_assigned_id_and_resumes_it() {
        let id = Uuid::new_v4();
        let new = Agent::Claude.args(AgentLaunch::New(id), &extra(), Some("fix it")).unwrap();
        assert_eq!(new, ["--session-id", &id.to_string(), "--model", "m", "--", "fix it"]);
        let resume = Agent::Claude.args(AgentLaunch::Resume(id), &[], Some("ignored")).unwrap();
        assert_eq!(resume, ["--resume", &id.to_string()]);
        assert_eq!(Agent::Claude.args(AgentLaunch::Continue, &[], None), None);
        assert_eq!(Agent::Claude.args(AgentLaunch::Pick, &[], None), None);
    }

    #[test]
    fn codex_starts_fresh_or_continues_the_latest_session_in_the_folder() {
        let id = Uuid::new_v4();
        let new = Agent::Codex.args(AgentLaunch::New(id), &extra(), Some("--help me")).unwrap();
        assert_eq!(new, ["--model", "m", "--", "--help me"]);
        let resumed = Agent::Codex.args(AgentLaunch::Continue, &extra(), Some("ignored")).unwrap();
        assert_eq!(resumed, ["--model", "m", "resume", "--last"]);
        let picked = Agent::Codex.args(AgentLaunch::Pick, &extra(), Some("ignored")).unwrap();
        assert_eq!(picked, ["--model", "m", "resume"]);
        assert_eq!(Agent::Codex.args(AgentLaunch::Resume(id), &[], None), None);
    }

    #[test]
    fn hermes_names_its_session_and_resumes_that_exact_session() {
        let id = Uuid::new_v4();
        let title = hermes_title(id);
        let new = Agent::Hermes.args(AgentLaunch::New(id), &extra(), Some("-q & \"x\"")).unwrap();
        assert_eq!(new, ["chat", "--continue", &title, "--create-if-missing", "--model", "m", "--query=-q & \"x\""]);
        let resume = Agent::Hermes.args(AgentLaunch::Resume(id), &[], None).unwrap();
        assert_eq!(resume, ["chat", "--continue", &title, "--no-restore-cwd"]);
        assert_eq!(Agent::Hermes.args(AgentLaunch::Continue, &[], None), None);
        assert_eq!(Agent::Hermes.args(AgentLaunch::Pick, &[], None), None);
    }

    #[test]
    fn blank_prompts_are_ignored() {
        let id = Uuid::new_v4();
        for agent in Agent::ALL {
            let with_blank = agent.args(AgentLaunch::New(id), &[], Some("  \n")).unwrap();
            assert_eq!(with_blank, agent.args(AgentLaunch::New(id), &[], None).unwrap(), "{agent:?}");
        }
    }

    #[test]
    fn only_claude_reports_status_and_only_codex_continues() {
        assert!(Agent::Claude.reports_status() && !Agent::Codex.reports_status() && !Agent::Hermes.reports_status());
        assert!(Agent::Codex.can_pick() && !Agent::Hermes.can_pick() && !Agent::Claude.can_pick());
        assert!(Agent::Codex.can_continue() && !Agent::Hermes.can_continue() && !Agent::Claude.can_continue());
        assert!(Agent::Claude.resumes_by_id() && Agent::Hermes.resumes_by_id() && !Agent::Codex.resumes_by_id());
    }

    #[test]
    fn old_state_without_an_agent_means_claude() {
        assert_eq!(Agent::default(), Agent::Claude);
        assert_eq!(serde_json::from_str::<Agent>("\"hermes\"").unwrap(), Agent::Hermes);
    }
}
