use std::fs;
use std::time::{Duration, Instant};

use cucumber::{given, then, when};
use orchestrator_core::agent::{Agent, AgentLaunch, hermes_title};
use orchestrator_core::state;
use orchestrator_core::program_status::ProgramStatus;
use orchestrator_core::status::activity_status;
use orchestrator_core::terminal::{self, Activity, Environment, TerminalSize};
use uuid::Uuid;

use crate::CoreWorld;

const SESSION_ID: &str = "0b8d7b2e-5c1f-4a8e-9f61-2b7f4c3d9e10";

pub fn agent(name: &str) -> Agent {
    match name {
        "Claude Code" => Agent::Claude,
        "Codex" => Agent::Codex,
        "Hermes" => Agent::Hermes,
        other => panic!("unknown agent {other:?}"),
    }
}

fn launch(world: &mut CoreWorld, agent: Agent, launch: AgentLaunch, prompt: Option<&str>) {
    let size = TerminalSize { cols: 80, rows: 24 };
    let spec = terminal::agent_spec(agent, launch, &[], prompt, world.dir.path().into(), size, Environment::new());
    world.launched = world.record(spec).map(|spec| (spec.program, spec.args));
}

#[when(regex = r"^a new (Claude Code|Codex|Hermes) session starts with the prompt (.+)$")]
fn new_session(world: &mut CoreWorld, name: String, prompt: String) {
    let id = Uuid::parse_str(SESSION_ID).expect("uuid");
    launch(world, agent(&name), AgentLaunch::New(id), Some(prompt.trim_matches('"')));
}

#[when(regex = r"^a (Codex|Hermes) session continues$")]
fn continues(world: &mut CoreWorld, name: String) {
    launch(world, agent(&name), AgentLaunch::Continue, None);
}

#[when(regex = r"^a (Codex|Hermes) session is picked$")]
fn picked(world: &mut CoreWorld, name: String) {
    launch(world, agent(&name), AgentLaunch::Pick, None);
}

#[then(expr = "the program is {string}")]
fn program_is(world: &mut CoreWorld, program: String) {
    let (found, _) = world.launched.as_ref().expect("the agent was launched");
    assert_eq!(found, &program);
}

#[then(regex = r"^its arguments are (.+)$")]
fn arguments_are(world: &mut CoreWorld, list: String) {
    let id = Uuid::parse_str(SESSION_ID).expect("uuid");
    let expected: Vec<String> = list
        .split(", ")
        .map(|item| match item {
            "the id" => SESSION_ID.to_owned(),
            "the title" => hermes_title(id),
            quoted => quoted.trim_matches('"').to_owned(),
        })
        .collect();
    let (_, found) = world.launched.as_ref().expect("the agent was launched");
    assert_eq!(found, &expected);
}

#[then("it is refused because Hermes cannot be started that way")]
fn refused_launch(world: &mut CoreWorld) {
    world.assert_refused("UnsupportedLaunch");
}

fn workspace<'a>(world: &'a mut CoreWorld, name: &str) -> &'a mut state::Workspace {
    world.state.workspaces.iter_mut().find(|w| w.name == name).expect("workspace")
}

#[then(expr = "{string} cannot resume Claude Code, Codex or Hermes")]
fn resumes_nothing(world: &mut CoreWorld, name: String) {
    let workspace = workspace(world, &name);
    assert!(Agent::ALL.iter().all(|agent| !workspace.can_resume(*agent)));
}

#[when(expr = "Codex and Hermes have run in {string}")]
fn codex_and_hermes_ran(world: &mut CoreWorld, name: String) {
    let workspace = workspace(world, &name);
    workspace.mark_continuable(Agent::Codex);
    workspace.set_session_id(Agent::Hermes, SESSION_ID.into());
}

#[then(expr = "{string} can resume Codex and Hermes but not Claude Code")]
fn resumes_codex_and_hermes(world: &mut CoreWorld, name: String) {
    let workspace = workspace(world, &name);
    assert!(workspace.can_resume(Agent::Codex) && workspace.can_resume(Agent::Hermes));
    assert!(!workspace.can_resume(Agent::Claude));
}

#[given("a saved state file from before agents could be chosen")]
fn old_state_file(world: &mut CoreWorld) {
    let path = world.state_path();
    fs::create_dir_all(path.parent().expect("parent")).expect("create state folder");
    let text = r#"{"workspaces":[{"id":"w1","name":"alpha","path":"/repos/alpha","claudeSessionId":"s1"},{"id":"w2","name":"beta","path":"/repos/beta"}],"settings":{"extraClaudeArgs":["--model","opus"]}}"#;
    fs::write(&path, text).expect("write state");
}

#[then("every tab runs Claude Code")]
fn every_tab_claude(world: &mut CoreWorld) {
    assert_eq!(world.state.workspaces.len(), 2);
    assert!(world.state.workspaces.iter().all(|w| w.agent == Agent::Claude));
    assert_eq!(world.state.settings.default_agent, Agent::Claude);
    assert!(world.state.workspaces[0].can_resume(Agent::Claude));
}

#[when(regex = r"^its terminal shows (.+) while its tab is (in view|not in view)$")]
fn terminal_shows(world: &mut CoreWorld, output: String, view: String) {
    let base = Instant::now();
    let at = |millis: u64| Some(base + Duration::from_millis(millis));
    let ran = |from: u64, to: u64| Activity { output_run_start: at(from), last_output: at(to), ..Activity::default() };
    let reports = |status| Activity { reported: Some(status), ..ran(0, 2000) };
    let (activity, now) = match output.as_str() {
        "a short startup banner" => (ran(0, 200), 300),
        "output for two seconds" => (ran(0, 2000), 2100),
        "nothing for four seconds" => (ran(0, 2000), 6100),
        "output just after a keystroke" => (Activity { last_input: at(1900), ..ran(0, 2000) }, 2100),
        "output just after a resize" => (Activity { last_resize: at(1900), ..ran(0, 2000) }, 2100),
        "a report that it is working, then a quiet minute" => (reports(ProgramStatus::Working), 62_000),
        "a report that it needs permission" => (reports(ProgramStatus::NeedsPermission), 62_000),
        "a report that it has a question" => (reports(ProgramStatus::NeedsInput), 62_000),
        "a report that its turn is over" => (reports(ProgramStatus::Idle), 2100),
        "a short startup banner, then four quiet seconds" => (ran(0, 200), 4300),
        other => panic!("unknown output {other:?}"),
    };
    let previous = world.status.expect("the session's status was set earlier");
    let now = base + Duration::from_millis(now);
    world.status = Some(activity_status(previous, &activity, now, true, view == "in view"));
}
