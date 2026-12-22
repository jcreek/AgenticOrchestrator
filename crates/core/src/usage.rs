//! How much of each agent's plan limits is used, as reported by the agent's own command line.
//! The app never reads an agent's credentials or calls its provider.

use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent::Agent;
use crate::cli::{self, Output, Query};
use crate::terminal::{Environment, resolve_program};

const TIMEOUT: Duration = Duration::from_secs(20);

/// The folder beside the state file that agents are asked in. Claude Code obeys the settings of the
/// folder it runs in, which can name commands to run, so it must be one that only this app writes to.
const CHECK_FOLDER: &str = "usage-check";

/// Safe mode and no tools keep hooks, plugins and MCP servers from starting for a local command.
/// Safe mode still reads a project's settings, so the sources are limited to the user's own.
const CLAUDE_ARGS: &[&str] = &[
    "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--safe-mode",
    "--setting-sources", "user", "--tools", "",
];
/// Without plugins, whose downloads can outlive a short query.
const CODEX_ARGS: &[&str] = &["-c", "features.plugins=false", "app-server"];
const HERMES_ARGS: &[&str] = &["usage", "--json"];

/// Extra arguments that can point a session at another account or provider than the default.
const CLAUDE_SETUP_OPTIONS: &[&str] = &["--settings", "--setting-sources", "--bare"];
const CODEX_SETUP_OPTIONS: &[&str] = &["--profile", "-p", "--config", "-c", "--oss"];

const CODEX_REQUEST_ID: u64 = 1;
const CODEX_INPUT: &str = concat!(
    r#"{"id":0,"method":"initialize","params":{"clientInfo":{"name":"agentic_orchestrator","version":"1"}}}"#,
    "\n",
    r#"{"method":"initialized"}"#,
    "\n",
    r#"{"id":1,"method":"account/rateLimits/read"}"#,
    "\n",
);

/// Below Claude Code's limits comes a breakdown of what used them, which is not a limit.
const CLAUDE_BREAKDOWN: &str = "What's contributing";
/// How Hermes starts the line that says why it has nothing to report.
const HERMES_REASON: &str = "No account usage available";
const MAX_REASON_CHARS: usize = 200;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum AgentUsage {
    NotInstalled,
    Available {
        plan: Option<String>,
        /// The provider the limits belong to, for agents that can use several.
        provider: Option<String>,
        windows: Vec<UsageWindow>,
        /// Limits that are not a percentage, such as remaining credits, in the agent's words.
        notes: Vec<String>,
    },
    Unavailable {
        reason: String,
        /// Asking used a model turn, so it must not be repeated unless the user asks.
        costly: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    pub label: String,
    // Always finite, since it comes from JSON or is checked; the i32 override only makes specta export `number`.
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub used_percent: f64,
    pub resets: Option<Reset>,
    /// Using it up stops the agent, rather than only one of its models.
    pub account_wide: bool,
}

/// When a window starts again, in the form the agent gives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(tag = "kind", content = "value", rename_all = "camelCase")]
pub enum Reset {
    /// Epoch seconds.
    // Epoch seconds fit a JS number exactly; the u32 override only makes specta export `number`.
    Epoch(#[cfg_attr(feature = "specta", specta(type = u32))] u64),
    /// An ISO 8601 time.
    Iso(String),
    /// The agent's own wording, to be shown as it is.
    Text(String),
}

/// Asks the agent for its plan limits. Takes a second or so, and up to [`TIMEOUT`].
/// `extra_args` are the user's arguments for the agent's sessions; `state_path` is the app's state file.
pub fn query(agent: Agent, env: &Environment, extra_args: &[String], state_path: &Path) -> AgentUsage {
    if !Path::new(&resolve_program(agent.program(), env)).is_absolute() {
        return AgentUsage::NotInstalled;
    }
    // Never another folder instead: see `CHECK_FOLDER`.
    let Ok(folder) = check_folder(state_path) else {
        return unavailable("The app could not create the folder it checks usage in.");
    };
    let args = arguments(agent, extra_args);
    let query = Query {
        program: agent.program(),
        args: &args.iter().map(String::as_str).collect::<Vec<_>>(),
        env,
        folder: Some(&folder),
        input: (agent == Agent::Codex).then_some(CODEX_INPUT),
        timeout: TIMEOUT,
    };
    let usage = match cli::run(&query, |line| agent == Agent::Codex && codex_reply(line).is_some()) {
        Some(output) => parse(agent, &output),
        None => unavailable(format!("{} did not answer.", agent.display_name())),
    };
    with_setup_note(agent, extra_args, usage)
}

fn check_folder(state_path: &Path) -> io::Result<PathBuf> {
    let folder = state_path.parent().ok_or(io::ErrorKind::NotFound)?.join(CHECK_FOLDER);
    std::fs::create_dir_all(&folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(folder)
}

fn arguments(agent: Agent, extra_args: &[String]) -> Vec<String> {
    let owned = |args: &[&str]| args.iter().map(|&arg| arg.to_owned()).collect::<Vec<_>>();
    match agent {
        Agent::Claude => owned(CLAUDE_ARGS),
        Agent::Codex => owned(CODEX_ARGS),
        // Only these are copied: the extra arguments can also hold an API key.
        Agent::Hermes => {
            let mut args = Vec::new();
            args.extend(option_value(extra_args, &["--profile", "-p"]).map(|name| format!("--profile={name}")));
            args.extend(owned(HERMES_ARGS));
            args.extend(option_value(extra_args, &["--provider"]).map(|name| format!("--provider={name}")));
            args
        }
    }
}

/// The last value given for an option, as `--name value` or `--name=value`.
fn option_value<'a>(args: &'a [String], names: &[&str]) -> Option<&'a str> {
    let mut found = None;
    let mut rest = args.iter().map(String::as_str);
    while let Some(arg) = rest.next() {
        let value = if names.contains(&arg) {
            rest.next()
        } else {
            arg.split_once('=').filter(|(name, _)| name.starts_with("--") && names.contains(name)).map(|(_, value)| value)
        };
        found = value.filter(|value| !value.is_empty() && !value.starts_with('-')).or(found);
    }
    found
}

/// Says so when sessions may use another account than the one that was asked about.
fn with_setup_note(agent: Agent, extra_args: &[String], mut usage: AgentUsage) -> AgentUsage {
    let options = match agent {
        Agent::Claude => CLAUDE_SETUP_OPTIONS,
        Agent::Codex => CODEX_SETUP_OPTIONS,
        Agent::Hermes => return usage,
    };
    let changes_setup = extra_args.iter().any(|arg| options.contains(&arg.split('=').next().unwrap_or(arg)));
    if let AgentUsage::Available { notes, .. } = &mut usage
        && changes_setup
    {
        let name = agent.display_name();
        notes.push(format!("For {name}'s default setup. The extra arguments in Settings are not applied."));
    }
    usage
}

/// Reads what the agent printed. Anything unexpected is `Unavailable`, never a guessed figure.
pub fn parse(agent: Agent, output: &Output) -> AgentUsage {
    match agent {
        Agent::Claude => parse_claude(output),
        Agent::Codex => parse_codex(output),
        Agent::Hermes => parse_hermes(output),
    }
}

fn unavailable(reason: impl Into<String>) -> AgentUsage {
    AgentUsage::Unavailable { reason: reason.into(), costly: false }
}

fn unreadable(agent: Agent) -> AgentUsage {
    unavailable(format!("{} could not report its usage.", agent.display_name()))
}

#[derive(Deserialize)]
struct ClaudeResult {
    #[serde(default)]
    is_error: bool,
    #[serde(default)]
    num_turns: u64,
    #[serde(default)]
    result: String,
}

fn parse_claude(output: &Output) -> AgentUsage {
    let reply = serde_json::from_str::<ClaudeResult>(output.stdout.trim()).ok();
    // The model answered, so this version does not run `/usage` as a local command.
    if reply.as_ref().is_some_and(|reply| reply.num_turns > 0) {
        return AgentUsage::Unavailable {
            reason: "This version of Claude Code uses a model turn to report usage, so automatic checks have \
                     stopped. Update Claude Code, then restart the app."
                .to_owned(),
            costly: true,
        };
    }
    let Some(reply) = reply.filter(|reply| output.success && !reply.is_error) else {
        return unreadable(Agent::Claude);
    };
    let windows: Vec<UsageWindow> = reply
        .result
        .lines()
        .take_while(|line| !line.starts_with(CLAUDE_BREAKDOWN))
        .filter_map(claude_window)
        .collect();
    if windows.is_empty() {
        return unavailable("Claude Code reported no plan limits.");
    }
    AgentUsage::Available { plan: None, provider: None, windows, notes: Vec::new() }
}

/// Reads `Current session: 9% used · 3m of 5h · resets Dec 22 at 11pm (Europe/London)`.
fn claude_window(line: &str) -> Option<UsageWindow> {
    let (label, rest) = line.trim().split_once(": ")?;
    let mut parts = rest.split(" · ").map(str::trim);
    let used_percent = parts.next()?.strip_suffix("% used")?.parse().ok().filter(|used: &f64| used.is_finite())?;
    let resets = parts.find_map(|part| part.strip_prefix("resets ")).map(|time| Reset::Text(time.to_owned()));
    label.starts_with("Current ").then(|| {
        let label = window_label(label);
        UsageWindow { account_wide: !names_a_model(&label), label, used_percent, resets }
    })
}

/// Whether a Claude limit covers one model family, as `Week (Opus)` or `Opus week` does.
fn names_a_model(label: &str) -> bool {
    let label = label.to_lowercase();
    let other_scope = label.contains('(') && !label.contains("(all models)");
    other_scope || ["opus", "sonnet", "haiku", "fable"].iter().any(|family| label.contains(family))
}

/// `Current week (all models)` as `Week (all models)`.
fn window_label(label: &str) -> String {
    let short = label.strip_prefix("Current ").unwrap_or(label);
    let mut chars = short.chars();
    chars.next().map_or_else(String::new, |first| first.to_uppercase().chain(chars).collect())
}

/// What Codex's main limit is called when the reply does not say.
const CODEX_MAIN_LIMIT: &str = "codex";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexLimits {
    limit_id: Option<String>,
    limit_name: Option<String>,
    primary: Option<CodexWindow>,
    secondary: Option<CodexWindow>,
    individual_limit: Option<CodexCap>,
    credits: Option<CodexCredits>,
    plan_type: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexCap {
    /// An amount, or `unlimited`, for which the percentage means nothing.
    limit: String,
    remaining_percent: f64,
    resets_at: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexCredits {
    has_credits: bool,
    unlimited: bool,
    balance: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexWindow {
    used_percent: f64,
    window_duration_mins: Option<u64>,
    resets_at: Option<u64>,
}

/// The reply to the limits request, when `line` is that and not a notification or another reply.
fn codex_reply(line: &str) -> Option<Value> {
    let message: Value = serde_json::from_str(line).ok()?;
    (message["id"] == CODEX_REQUEST_ID && message.get("method").is_none()).then_some(message)
}

fn parse_codex(output: &Output) -> AgentUsage {
    let Some(mut reply) = output.stdout.lines().find_map(codex_reply) else {
        return unreadable(Agent::Codex);
    };
    if let Some(error) = reply.get("error") {
        return codex_error(error["message"].as_str().unwrap_or_default());
    }
    let result = &mut reply["result"];
    let Ok(main) = serde_json::from_value::<CodexLimits>(result["rateLimits"].take()) else {
        return unreadable(Agent::Codex);
    };
    let main_id = main.limit_id.as_deref().unwrap_or(CODEX_MAIN_LIMIT);
    let mut windows = codex_windows(main.primary.as_ref(), main.secondary.as_ref(), None);
    if let Some(cap) = main.individual_limit.filter(|cap| cap.limit != "unlimited") {
        windows.push(UsageWindow {
            label: "Spending cap".to_owned(),
            used_percent: 100.0 - cap.remaining_percent,
            resets: codex_reset(cap.resets_at),
            account_wide: true,
        });
    }
    // The main limit is listed here again, beside any for single models or features.
    for (id, bucket) in result["rateLimitsByLimitId"].as_object().into_iter().flatten() {
        if id != main_id && let Ok(limits) = CodexLimits::deserialize(bucket) {
            let name = limits.limit_name.as_deref().unwrap_or(id);
            windows.extend(codex_windows(limits.primary.as_ref(), limits.secondary.as_ref(), Some(name)));
        }
    }
    let notes: Vec<String> = main.credits.as_ref().and_then(credits_note).into_iter().collect();
    if windows.is_empty() && notes.is_empty() {
        return unavailable("Codex reported no plan limits.");
    }
    let plan = main.plan_type.filter(|plan| plan != "unknown");
    AgentUsage::Available { plan, provider: None, windows, notes }
}

/// The wording can change between versions, so only a recognised error gets specific advice.
fn codex_error(message: &str) -> AgentUsage {
    if message.contains("authentication required") {
        unavailable("Sign in to Codex with a ChatGPT plan to see its limits.")
    } else if message.contains("error sending request") {
        unavailable("Codex could not reach its usage service.")
    } else {
        unreadable(Agent::Codex)
    }
}

/// The windows of one Codex limit; `name` is set for a limit other than the main one.
fn codex_windows(primary: Option<&CodexWindow>, secondary: Option<&CodexWindow>, name: Option<&str>) -> Vec<UsageWindow> {
    [(primary, "Main limit"), (secondary, "Second limit")]
        .into_iter()
        .filter_map(|(window, unnamed)| {
            let window = window?;
            let length = window.window_duration_mins.map_or_else(|| unnamed.to_owned(), duration_label);
            Some(UsageWindow {
                label: name.map_or_else(|| length.clone(), |name| format!("{name}: {length}")),
                used_percent: window.used_percent,
                resets: codex_reset(window.resets_at),
                account_wide: name.is_none(),
            })
        })
        .collect()
}

fn codex_reset(epoch: Option<u64>) -> Option<Reset> {
    epoch.filter(|&at| at > 0).map(Reset::Epoch)
}

fn credits_note(credits: &CodexCredits) -> Option<String> {
    if credits.unlimited {
        return Some("Unlimited credits".to_owned());
    }
    credits.balance.as_ref().filter(|_| credits.has_credits).map(|balance| format!("Credits left: {balance}"))
}

fn duration_label(minutes: u64) -> String {
    const HOUR: u64 = 60;
    const DAY: u64 = 24 * HOUR;
    let (count, unit) = match minutes {
        10_080 => return "Week".to_owned(),
        _ if minutes > 0 && minutes.is_multiple_of(DAY) => (minutes / DAY, "day"),
        _ if minutes > 0 && minutes.is_multiple_of(HOUR) => (minutes / HOUR, "hour"),
        _ => (minutes, "minute"),
    };
    format!("{count} {unit}{}", if count == 1 { "" } else { "s" })
}

#[derive(Deserialize)]
struct HermesUsage {
    provider: Option<String>,
    plan: Option<String>,
    #[serde(default)]
    windows: Vec<HermesWindow>,
    #[serde(default)]
    details: Vec<String>,
    unavailable_reason: Option<String>,
}

#[derive(Deserialize)]
struct HermesWindow {
    label: String,
    used_percent: Option<f64>,
    resets_at: Option<String>,
}

fn parse_hermes(output: &Output) -> AgentUsage {
    if !output.success {
        let reason = output.stderr.lines().map(str::trim).find(|line| line.starts_with(HERMES_REASON));
        return reason.map_or_else(|| unreadable(Agent::Hermes), |reason| unavailable(shortened(reason)));
    }
    let Ok(usage) = serde_json::from_str::<HermesUsage>(output.stdout.trim()) else {
        return unreadable(Agent::Hermes);
    };
    let windows: Vec<UsageWindow> = usage
        .windows
        .into_iter()
        .filter_map(|window| {
            let label = window_label(&window.label);
            Some(UsageWindow {
                account_wide: !names_a_model(&label),
                label,
                used_percent: window.used_percent?,
                resets: window.resets_at.map(Reset::Iso),
            })
        })
        .collect();
    if windows.is_empty() && usage.details.is_empty() {
        let reason = usage.unavailable_reason.map(|reason| shortened(&reason));
        return unavailable(reason.unwrap_or_else(|| "Hermes reported no plan limits.".to_owned()));
    }
    AgentUsage::Available { plan: usage.plan, provider: usage.provider, windows, notes: usage.details }
}

fn shortened(text: &str) -> String {
    text.chars().take(MAX_REASON_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn printed(stdout: &str) -> Output {
        Output { success: true, stdout: stdout.into(), stderr: String::new() }
    }

    fn claude(result: &str) -> AgentUsage {
        parse(Agent::Claude, &printed(&serde_json::json!({ "is_error": false, "result": result }).to_string()))
    }

    fn window(label: &str, used_percent: f64, resets: Option<Reset>) -> UsageWindow {
        UsageWindow { label: label.into(), used_percent, resets, account_wide: true }
    }

    fn windows(usage: AgentUsage) -> Vec<UsageWindow> {
        match usage {
            AgentUsage::Available { windows, .. } => windows,
            other => panic!("not available: {other:?}"),
        }
    }

    fn reason(usage: AgentUsage) -> String {
        match usage {
            AgentUsage::Unavailable { reason, .. } => reason,
            other => panic!("not unavailable: {other:?}"),
        }
    }

    // Captured from Claude Code 2.1.355.
    const CLAUDE: &str = "You are currently using your subscription to power your Claude Code usage\n\n\
        Current session: 1% used · 3m of 5h · resets Dec 22 at 11pm (Europe/London)\n\
        Current week (all models): 99% used · day 5 of 7 · resets Dec 25 at 3am (Europe/London)\n\n\
        What's contributing to your usage?\nLast 24h · 9 requests · 1 session\n  24%  Check subagents\n\
        Current guess: 50% used";

    #[test]
    fn claude_limits_are_read_and_the_breakdown_is_not() {
        let text = |time: &str| Some(Reset::Text(time.into()));
        assert_eq!(windows(claude(CLAUDE)), [
            window("Session", 1.0, text("Dec 22 at 11pm (Europe/London)")),
            window("Week (all models)", 99.0, text("Dec 25 at 3am (Europe/London)")),
        ]);
        assert_eq!(windows(claude("Current session: 2.5% used")), [window("Session", 2.5, None)]);
    }

    #[test]
    fn claude_without_limits_or_with_an_error_is_unavailable() {
        assert_eq!(reason(claude("Total cost: $0.00")), "Claude Code reported no plan limits.");
        assert!(reason(claude("Current session: lots used")).contains("no plan limits"));
        for output in [printed("not json"), printed(r#"{"is_error":true,"result":"Current session: 1% used"}"#)] {
            assert_eq!(reason(parse(Agent::Claude, &output)), "Claude Code could not report its usage.");
        }
    }

    // Shape captured from codex-cli 0.179.0.
    const CODEX: &str = r#"{"id":0,"result":{"userAgent":"x"}}
{"method":"configWarning","params":{}}
{"id":1,"method":"some/serverRequest","params":{}}
{"id":1,"result":{"rateLimits":{"limitId":"codex","primary":{"usedPercent":47,"windowDurationMins":300,"resetsAt":1797975887},"secondary":{"usedPercent":26,"windowDurationMins":10080,"resetsAt":1798359506},"planType":"plus"}}}
"#;

    #[test]
    fn codex_limits_are_found_among_other_messages() {
        assert_eq!(parse(Agent::Codex, &printed(CODEX)), AgentUsage::Available {
            plan: Some("plus".into()),
            provider: None,
            windows: vec![
                window("5 hours", 47.0, Some(Reset::Epoch(1_797_975_887))),
                window("Week", 26.0, Some(Reset::Epoch(1_798_359_506))),
            ],
            notes: vec![],
        });
        assert_eq!(CODEX.lines().filter(|line| codex_reply(line).is_some()).count(), 1);
    }

    #[test]
    fn codex_without_limits_is_unavailable() {
        let reply = |text: &str| reason(parse(Agent::Codex, &printed(text)));
        let error = |message: &str| reply(&serde_json::json!({ "id": 1, "error": { "code": -32603, "message": message } }).to_string());
        assert!(error("codex account authentication required to read rate limits").contains("Sign in to Codex"));
        let offline = error("failed to fetch codex rate limits: error sending request for url (https://chatgpt.com/x)");
        assert_eq!(offline, "Codex could not reach its usage service.");
        for other in ["failed to fetch codex rate limits: GET https://chatgpt.com/x failed: 503", "anything new"] {
            assert_eq!(error(other), "Codex could not report its usage.");
        }
        assert_eq!(reply(r#"{"id":1,"result":{"rateLimits":{"primary":null}}}"#), "Codex reported no plan limits.");
        assert_eq!(reply(r#"{"id":1,"result":{}}"#), "Codex could not report its usage.");
        assert_eq!(reply(""), "Codex could not report its usage.");
    }

    fn labels(usage: AgentUsage) -> Vec<(String, f64)> {
        windows(usage).into_iter().map(|window| (window.label, window.used_percent)).collect()
    }

    #[test]
    fn every_codex_limit_is_read_once_with_the_main_one_first() {
        let main = r#"{"limitId":"codex","primary":{"usedPercent":34,"windowDurationMins":300}}"#;
        let extra = r#"{"limitId":"a_model","limitName":"A Model","primary":{"usedPercent":100,"windowDurationMins":300}}"#;
        let reply = format!(
            r#"{{"id":1,"result":{{"rateLimits":{main},"rateLimitsByLimitId":{{"a_model":{extra},"codex":{main},"odd":7}}}}}}"#
        );
        let found = labels(parse(Agent::Codex, &printed(&reply)));
        assert_eq!(found, [("5 hours".into(), 34.0), ("A Model: 5 hours".into(), 100.0)]);
    }

    #[test]
    fn a_codex_spending_cap_and_credits_are_reported() {
        let reply = |cap: &str| printed(&format!(
            r#"{{"id":1,"result":{{"rateLimits":{{"primary":null,"individualLimit":{cap},"credits":{{"hasCredits":true,"unlimited":false,"balance":"12.5"}}}}}}}}"#
        ));
        let usage = parse(Agent::Codex, &reply(r#"{"limit":"50","used":"45","remainingPercent":10,"resetsAt":1798359506}"#));
        let AgentUsage::Available { ref notes, .. } = usage else { panic!("{usage:?}") };
        assert_eq!(notes, &["Credits left: 12.5"]);
        assert_eq!(labels(usage), [("Spending cap".into(), 90.0)]);
        let unlimited = parse(Agent::Codex, &reply(r#"{"limit":"unlimited","used":"45","remainingPercent":100,"resetsAt":0}"#));
        assert_eq!(labels(unlimited), []);
    }

    #[test]
    fn window_lengths_are_named() {
        let named = [300, 10_080, 1440, 43_200, 60, 90].map(duration_label);
        assert_eq!(named, ["5 hours", "Week", "1 day", "30 days", "1 hour", "90 minutes"]);
    }

    #[test]
    fn hermes_limits_are_read_and_windows_without_a_figure_are_skipped() {
        let usage = parse(Agent::Hermes, &printed(
            r#"{"provider":"anthropic","plan":null,"windows":[
                {"label":"Current session","used_percent":2.0,"resets_at":"2026-12-22T23:00:00+00:00","detail":null},
                {"label":"Opus week","used_percent":null,"resets_at":null,"detail":null}],
                "details":["Credits: $4.20"],"unavailable_reason":null}"#,
        ));
        assert_eq!(usage, AgentUsage::Available {
            plan: None,
            provider: Some("anthropic".into()),
            windows: vec![window("Session", 2.0, Some(Reset::Iso("2026-12-22T23:00:00+00:00".into())))],
            notes: vec!["Credits: $4.20".into()],
        });
    }

    #[test]
    fn hermes_says_why_it_has_nothing_to_report_but_other_errors_are_not_repeated() {
        let failed = |stderr: &str| {
            let output = Output { success: false, stdout: String::new(), stderr: stderr.into() };
            reason(parse(Agent::Hermes, &output))
        };
        let why = "No account usage available for provider 'auto': the provider has no usage endpoint.";
        assert_eq!(failed(&format!("warning: x\n{why}\n")), why);
        assert_eq!(failed("Traceback: secret"), "Hermes could not report its usage.");
        let limited = printed(r#"{"windows":[],"unavailable_reason":"rate-limited"}"#);
        assert_eq!(reason(parse(Agent::Hermes, &limited)), "rate-limited");
    }

    #[test]
    fn an_agent_missing_from_the_path_is_not_installed() {
        let folder = tempfile::tempdir().unwrap();
        let env = Environment::from([("PATH".into(), folder.path().into())]);
        for agent in Agent::ALL {
            assert_eq!(query(agent, &env, &[], &folder.path().join("state.json")), AgentUsage::NotInstalled);
        }
    }

    #[cfg(unix)]
    #[test]
    fn codex_is_asked_over_an_open_stdin() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let script = folder.path().join("codex");
        let body = r#"#!/bin/sh
[ "$*" = "-c features.plugins=false app-server" ] || exit 2
while read -r line; do case "$line" in *rateLimits/read*)
echo '{"id":1,"result":{"rateLimits":{"primary":{"usedPercent":5,"windowDurationMins":300}}}}';; esac; done
"#;
        std::fs::write(&script, body).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        let env = Environment::from([("PATH".into(), folder.path().into())]);
        assert_eq!(windows(query(Agent::Codex, &env, &[], &folder.path().join("state.json"))), [window("5 hours", 5.0, None)]);
    }

    #[cfg(unix)]
    #[test]
    fn agents_are_asked_in_a_private_folder_and_nowhere_else() {
        use std::os::unix::fs::PermissionsExt;
        let folder = tempfile::tempdir().unwrap();
        let script = folder.path().join("claude");
        let body = "#!/bin/sh\nprintf '{\"result\":\"Current session: 1%% used · resets %s\"}' \"$(pwd -P)\"\n";
        std::fs::write(&script, body).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        let env = Environment::from([("PATH".into(), std::env::join_paths([folder.path(), Path::new("/bin")]).unwrap())]);

        let state_path = folder.path().join("state").join("state.json");
        let shown = windows(query(Agent::Claude, &env, &[], &state_path));
        let expected = folder.path().canonicalize().unwrap().join("state").join(CHECK_FOLDER);
        assert_eq!(shown[0].resets, Some(Reset::Text(expected.to_string_lossy().into_owned())));
        assert_eq!(expected.metadata().unwrap().permissions().mode() & 0o777, 0o700);

        let blocked = folder.path().join("file");
        std::fs::write(&blocked, "").unwrap();
        let refused = reason(query(Agent::Claude, &env, &[], &blocked.join("state.json")));
        assert_eq!(refused, "The app could not create the folder it checks usage in.");
    }

    #[test]
    fn claude_reads_only_the_users_own_settings() {
        let args = arguments(Agent::Claude, &[]);
        assert!(args.windows(2).any(|pair| pair == ["--setting-sources", "user"]), "{args:?}");
    }

    #[test]
    fn a_reply_that_used_a_model_turn_is_costly_even_if_it_looks_right() {
        for is_error in [false, true] {
            let reply = serde_json::json!({ "is_error": is_error, "num_turns": 1, "result": "Current session: 5% used" });
            let usage = parse(Agent::Claude, &printed(&reply.to_string()));
            assert!(matches!(usage, AgentUsage::Unavailable { costly: true, .. }), "{usage:?}");
        }
        let free = r#"{"num_turns":0,"result":"Current session: 5% used"}"#;
        assert_eq!(windows(parse(Agent::Claude, &printed(free))).len(), 1);
    }

    #[test]
    fn limits_of_a_single_model_are_not_account_wide() {
        let shown = windows(claude("Current week (all models): 1% used\nCurrent week (Opus): 2% used\nCurrent session: 3% used"));
        assert_eq!(shown.iter().map(|window| window.account_wide).collect::<Vec<_>>(), [true, false, true]);
        let reply = r#"{"id":1,"result":{"rateLimits":{"primary":{"usedPercent":1}},"rateLimitsByLimitId":{"m":{"primary":{"usedPercent":2}}}}}"#;
        let shown = windows(parse(Agent::Codex, &printed(reply)));
        assert_eq!(shown.iter().map(|window| window.account_wide).collect::<Vec<_>>(), [true, false]);
        assert!(names_a_model("Opus week") && !names_a_model("Week"));
    }

    #[test]
    fn hermes_is_asked_about_the_provider_and_profile_its_sessions_use_and_gets_no_secrets() {
        let args = |extra: &[&str]| {
            let extra: Vec<String> = extra.iter().map(|&arg| arg.into()).collect();
            arguments(Agent::Hermes, &extra).join(" ")
        };
        assert_eq!(args(&[]), "usage --json");
        assert_eq!(args(&["--api-key", "secret", "--provider", "openai-codex", "-m", "x"]), "usage --json --provider=openai-codex");
        assert_eq!(args(&["-p", "work", "--provider=a", "--provider=b"]), "--profile=work usage --json --provider=b");
        assert_eq!(args(&["--provider", "--yolo"]), "usage --json");
        assert_eq!(args(&["--provider"]), "usage --json");
    }

    #[test]
    fn figures_say_when_extra_arguments_may_use_another_account() {
        let notes = |agent, extra: &str| match with_setup_note(agent, &[extra.into()], claude("Current session: 1% used")) {
            AgentUsage::Available { notes, .. } => notes,
            other => panic!("{other:?}"),
        };
        assert!(notes(Agent::Codex, "--profile=work")[0].starts_with("For Codex's default setup."));
        assert!(notes(Agent::Claude, "--settings")[0].starts_with("For Claude Code's default setup."));
        assert!(notes(Agent::Claude, "--model").is_empty() && notes(Agent::Hermes, "--provider").is_empty());
    }
}
