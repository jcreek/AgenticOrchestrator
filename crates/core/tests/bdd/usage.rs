use cucumber::{gherkin::Step, then, when};
use orchestrator_core::cli::Output;
use orchestrator_core::terminal::Environment;
use orchestrator_core::usage::{self, AgentUsage, UsageWindow};

use crate::CoreWorld;
use crate::agents::agent;

#[when(regex = r"^(Claude Code|Codex|Hermes) reports its usage as$")]
fn reports(world: &mut CoreWorld, step: &Step, name: String) {
    let stdout = step.docstring.as_deref().expect("the report").trim().to_owned();
    world.usage = Some(usage::parse(agent(&name), &Output { success: true, stdout, stderr: String::new() }));
}

#[when(regex = r"^usage is requested for (Claude Code|Codex|Hermes), which is not on PATH$")]
fn requested(world: &mut CoreWorld, name: String) {
    let env = Environment::from([("PATH".into(), world.dir.path().into())]);
    world.usage = Some(usage::query(agent(&name), &env, &[], &world.state_path()));
}

fn windows(world: &CoreWorld) -> &[UsageWindow] {
    match &world.usage {
        Some(AgentUsage::Available { windows, .. }) => windows,
        other => panic!("no usage to show: {other:?}"),
    }
}

#[then(regex = r#"^the usage shows "([^"]+)" at (\d+)%$"#)]
fn shows(world: &mut CoreWorld, label: String, percent: f64) {
    let shown = windows(world);
    let found = shown.iter().find(|window| window.label == label);
    assert_eq!(found.map(|window| window.used_percent), Some(percent), "shown: {shown:?}");
}

#[then(regex = r"^the usage shows (\d+) limits?$")]
fn shows_count(world: &mut CoreWorld, count: usize) {
    assert_eq!(windows(world).len(), count);
}

#[then("the usage is unavailable")]
fn is_unavailable(world: &mut CoreWorld) {
    assert!(matches!(world.usage, Some(AgentUsage::Unavailable { .. })), "{:?}", world.usage);
}

#[then(expr = "the usage is \"not installed\"")]
fn not_installed(world: &mut CoreWorld) {
    assert_eq!(world.usage, Some(AgentUsage::NotInstalled));
}
