//! Runs a command-line tool for a short query, never leaving its processes behind.

use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Child, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
use std::thread;
use std::time::{Duration, Instant};

use crate::git;
use crate::terminal::{Environment, ProcessTree, resolve_program};

const EXIT_CHECK: Duration = Duration::from_millis(25);
/// How long to wait for the rest of the output once the tool has ended.
const DRAIN: Duration = Duration::from_secs(1);
/// How long a tool that answered on an open stdin gets to end by itself once stdin closes.
const CLOSE_GRACE: Duration = Duration::from_millis(500);

pub struct Query<'a> {
    pub program: &'a str,
    pub args: &'a [&'a str],
    pub env: &'a Environment,
    /// The folder to run in; the app's own when `None`.
    pub folder: Option<&'a Path>,
    /// Written to stdin, which then stays open until the query ends. Without it stdin is empty.
    pub input: Option<&'a str>,
    pub timeout: Duration,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Output {
    /// The tool exited with code 0, or gave the line it was asked for.
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Runs the query until the tool exits or prints a line that `is_answer` accepts. `None` when it
/// cannot be started or runs out of time. Everything the tool started is ended before this returns.
pub fn run(query: &Query<'_>, is_answer: impl Fn(&str) -> bool) -> Option<Output> {
    let mut command = git::hidden_command(resolve_program(query.program, query.env));
    command.args(query.args).env_clear().envs(query.env);
    if let Some(folder) = query.folder {
        command.current_dir(folder);
    }
    if query.input.is_some() {
        command.stdin(Stdio::piped());
    }
    let deadline = Instant::now() + query.timeout;
    let (mut child, tree) = ProcessTree::spawn(&mut command).ok()?;
    let stdout = lines(child.stdout.take()?);
    let stderr = lines(child.stderr.take()?);
    let mut stdin = child.stdin.take();
    if let (Some(stdin), Some(input)) = (stdin.as_mut(), query.input) {
        // A tool that has already ended is reported by its exit code below.
        let _ = stdin.write_all(input.as_bytes()).and_then(|()| stdin.flush());
    }

    let mut output = Output::default();
    let finished = loop {
        match stdout.recv_timeout(EXIT_CHECK) {
            Ok(line) => {
                output.stdout.push_str(&line);
                if is_answer(&line) {
                    output.success = true;
                    drop(stdin.take());
                    wait_until(&mut child, Instant::now() + CLOSE_GRACE);
                    break true;
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => thread::sleep(EXIT_CHECK),
        }
        match child.try_wait() {
            Ok(Some(exit)) => {
                output.success = exit.success();
                break true;
            }
            Ok(None) if Instant::now() < deadline => {}
            _ => break false,
        }
    };
    // Ending the tree first closes pipes that a descendant still holds open.
    drop(tree);
    let _ = child.wait();
    if !finished {
        return None;
    }
    drain(&stdout, &mut output.stdout);
    drain(&stderr, &mut output.stderr);
    Some(output)
}

fn wait_until(child: &mut Child, deadline: Instant) {
    while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
        thread::sleep(EXIT_CHECK);
    }
}

/// Reads a pipe on its own thread, so a full one cannot block the tool. Lines keep their endings.
fn lines(pipe: impl Read + Send + 'static) -> Receiver<String> {
    let (sender, receiver) = channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(pipe);
        let mut line = Vec::new();
        while let Ok(1..) = reader.read_until(b'\n', &mut line) {
            if sender.send(String::from_utf8_lossy(&line).into_owned()).is_err() {
                return;
            }
            line.clear();
        }
    });
    receiver
}

fn drain(lines: &Receiver<String>, text: &mut String) {
    let deadline = Instant::now() + DRAIN;
    while let Ok(line) = lines.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        text.push_str(&line);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn tool(folder: &Path, body: &str) -> Environment {
        let script = folder.join("tool");
        std::fs::write(&script, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        let mut paths = vec![folder.to_path_buf()];
        paths.extend(["/usr/bin".into(), "/bin".into()]);
        let path = std::env::join_paths(paths).unwrap();
        Environment::from([("PATH".into(), path), ("AO_TEST_CHILD".into(), folder.join("child").into())])
    }

    fn query(env: &Environment, input: Option<&str>, timeout: Duration, answer: &str) -> Option<Output> {
        let query = Query { program: "tool", args: &[], env, folder: None, input, timeout };
        run(&query, |line| !answer.is_empty() && line.contains(answer))
    }

    #[test]
    fn output_and_exit_code_are_returned() {
        let folder = tempfile::tempdir().unwrap();
        let env = tool(folder.path(), "echo one; printf two; echo why >&2; exit 3");
        let output = query(&env, None, Duration::from_secs(5), "").unwrap();
        assert_eq!(output, Output { success: false, stdout: "one\ntwo".into(), stderr: "why\n".into() });
    }

    #[test]
    fn stdin_stays_open_until_the_answer_arrives() {
        let folder = tempfile::tempdir().unwrap();
        // Ends without answering if stdin closes after the first line.
        let env = tool(folder.path(), "read line; echo notice; (sleep 0.2; echo \"answer $line\") & read more; exit 1");
        let started = Instant::now();
        let output = query(&env, Some("hello\n"), Duration::from_secs(5), "answer").unwrap();
        assert!(output.success);
        assert_eq!(output.stdout, "notice\nanswer hello\n");
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn a_missing_tool_is_none() {
        let env = Environment::from([("PATH".into(), "/nonexistent".into())]);
        assert_eq!(query(&env, None, Duration::from_secs(1), ""), None);
    }

    #[test]
    fn a_timeout_kills_descendants() {
        let folder = tempfile::tempdir().unwrap();
        let env = tool(folder.path(), "sleep 120 &\necho $! > \"$AO_TEST_CHILD\"\nwait");
        let started = Instant::now();
        assert_eq!(query(&env, None, Duration::from_secs(1), ""), None);
        assert!(started.elapsed() < Duration::from_secs(4));
        let pid = std::fs::read_to_string(folder.path().join("child")).unwrap().trim().parse::<u32>().unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while crate::processes::list().iter().any(|row| row["pid"] == pid && row["running"] == true) {
            assert!(Instant::now() < deadline, "query descendant survived");
            thread::sleep(Duration::from_millis(20));
        }
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::process::Command;

    /// npm layout: `claude.cmd` beside an extensionless sh script, and the real work in a grandchild.
    #[test]
    fn a_timed_out_query_leaves_no_process_behind() {
        let folder = tempfile::tempdir().expect("tempdir");
        let orphan = format!("ao-orphan-{}.exe", std::process::id());
        std::fs::copy(r"C:\Windows\System32\PING.EXE", folder.path().join(&orphan)).expect("copy ping");
        std::fs::write(folder.path().join("claude"), "#!/bin/sh\nexit 1\n").expect("sh");
        std::fs::write(folder.path().join("claude.cmd"), format!("@echo off\r\n\"%~dp0{orphan}\" -n 30 127.0.0.1\r\n"))
            .expect("cmd");
        let mut env = crate::environment::environment().clone();
        let key = env.keys().find(|name| name.eq_ignore_ascii_case("PATH")).cloned().unwrap_or_else(|| "PATH".into());
        let mut path = folder.path().as_os_str().to_owned();
        path.push(";");
        path.push(env.get(&key).cloned().unwrap_or_default());
        env.insert(key, path);

        let started = Instant::now();
        let query = Query {
            program: "claude",
            args: &["agents", "--json"],
            env: &env,
            folder: None,
            input: None,
            timeout: Duration::from_secs(5),
        };
        assert_eq!(run(&query, |_| false), None);
        let took = started.elapsed();
        thread::sleep(Duration::from_millis(500));
        let listing = Command::new(r"C:\Windows\System32\tasklist.exe")
            .args(["/FI", &format!("IMAGENAME eq {orphan}"), "/NH"])
            .output()
            .expect("tasklist");
        let survivors = String::from_utf8_lossy(&listing.stdout).contains(&orphan);
        let _ = Command::new(r"C:\Windows\System32\taskkill.exe").args(["/F", "/IM", &orphan]).output();
        assert!(took < Duration::from_secs(7), "query took {took:?}");
        assert!(!survivors, "{orphan} kept running (and holding the stdout pipe) after the query timed out");
    }
}
