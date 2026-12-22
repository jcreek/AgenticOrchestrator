use orchestrator_core::agent::Agent;
use orchestrator_core::environment::environment;
use orchestrator_core::state;
use orchestrator_core::usage::{self, AgentUsage};
use tauri::AppHandle;

use crate::error::AppResult;
use crate::state::{CtxExt, blocking};

/// How much of the agent's plan limits is used. Runs the agent's CLI, so it can take several seconds.
#[tauri::command]
#[specta::specta]
pub async fn agent_usage(app: AppHandle, agent: Agent) -> AppResult<AgentUsage> {
    blocking(move || {
        let settings = app.state_ctx().state()?.settings;
        Ok(usage::query(agent, environment(), settings.extra_args(agent), &state::default_state_path()?))
    })
    .await
}
