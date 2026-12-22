//! Turns review notes on a diff into one prompt for the session's agent.

use serde::{Deserialize, Serialize};

use crate::program_status::ProgramStatus;
use crate::status::SessionStatus;

/// Which version of the file a note's lines belong to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum ReviewSide {
    /// Before the change: lines that may no longer exist.
    Old,
    New,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReviewNote {
    pub path: String,
    pub side: ReviewSide,
    pub start_line: u32,
    pub end_line: u32,
    /// The lines the note is about, as they were when it was written.
    pub code: String,
    pub comment: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ReviewError {
    #[error("there are no notes to send")]
    NoNotes,
    #[error("a note has no comment")]
    EmptyComment,
    #[error("the agent is not running; start it, then send the notes")]
    NotRunning,
    #[error("the agent is still starting; check its terminal, then send the notes")]
    Starting,
    #[error("the agent is waiting for your answer; answer it in the terminal, then send the notes")]
    WaitingForUser,
}

/// Whether text may be pasted into the agent's terminal. An open prompt could take it as an answer.
/// `reported` is the agent's own latest report, which can be newer than `status`.
pub fn check_can_send(status: Option<SessionStatus>, reported: Option<ProgramStatus>) -> Result<(), ReviewError> {
    if matches!(reported, Some(ProgramStatus::NeedsPermission | ProgramStatus::NeedsInput)) {
        return Err(ReviewError::WaitingForUser);
    }
    match status {
        None | Some(SessionStatus::Exited) => Err(ReviewError::NotRunning),
        Some(SessionStatus::Starting) => Err(ReviewError::Starting),
        // Without a report of its own, the last status is all there is to go on.
        Some(SessionStatus::NeedsPermission | SessionStatus::NeedsInput) if reported.is_none() => {
            Err(ReviewError::WaitingForUser)
        }
        Some(_) => Ok(()),
    }
}

/// One prompt holding every note, in the order given.
pub fn review_prompt(notes: &[ReviewNote]) -> Result<String, ReviewError> {
    if notes.is_empty() {
        return Err(ReviewError::NoNotes);
    }
    let mut prompt = String::from("Please address these review notes on your changes.\n");
    for (index, note) in notes.iter().enumerate() {
        let comment = note.comment.trim();
        if comment.is_empty() {
            return Err(ReviewError::EmptyComment);
        }
        let lines = if note.start_line == note.end_line {
            format!("line {}", note.start_line)
        } else {
            format!("lines {}-{}", note.start_line, note.end_line)
        };
        let version = match note.side {
            ReviewSide::Old => " of the version before the change",
            ReviewSide::New => "",
        };
        let path = note.path.replace(['\n', '\r'], " ");
        let fence = fence_for(&note.code);
        let code = note.code.trim_end_matches(['\n', '\r']);
        prompt.push_str(&format!("\n{}. {path}, {lines}{version}:\n{fence}\n{code}\n{fence}\n{comment}\n", index + 1));
    }
    Ok(prompt)
}

/// A Markdown fence longer than any run of backticks in `code`, so the code cannot close it.
fn fence_for(code: &str) -> String {
    let longest = code.split(|character| character != '`').map(str::len).max().unwrap_or_default();
    "`".repeat(longest.max(2) + 1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(side: ReviewSide, lines: (u32, u32), code: &str, comment: &str) -> ReviewNote {
        ReviewNote {
            path: "src/a.rs".into(),
            side,
            start_line: lines.0,
            end_line: lines.1,
            code: code.into(),
            comment: comment.into(),
        }
    }

    #[test]
    fn notes_become_one_numbered_prompt() {
        let notes = [
            note(ReviewSide::New, (3, 4), "let a = 1;\nlet b = 2;\n", " Use one line \n"),
            note(ReviewSide::Old, (9, 9), "check();", "Why was this removed?"),
        ];
        assert_eq!(
            review_prompt(&notes).unwrap(),
            "Please address these review notes on your changes.\n\
             \n1. src/a.rs, lines 3-4:\n```\nlet a = 1;\nlet b = 2;\n```\nUse one line\n\
             \n2. src/a.rs, line 9 of the version before the change:\n```\ncheck();\n```\nWhy was this removed?\n"
        );
    }

    #[test]
    fn quoted_code_cannot_close_its_fence() {
        let prompt = review_prompt(&[note(ReviewSide::New, (1, 1), "a ```` b", "x")]).unwrap();
        assert!(prompt.contains("\n`````\na ```` b\n`````\n"), "{prompt}");
    }

    #[test]
    fn nothing_to_say_is_refused() {
        assert_eq!(review_prompt(&[]), Err(ReviewError::NoNotes));
        assert_eq!(review_prompt(&[note(ReviewSide::New, (1, 1), "a", " \n")]), Err(ReviewError::EmptyComment));
    }

    #[test]
    fn notes_are_sent_only_to_an_agent_that_is_not_waiting_for_an_answer() {
        use SessionStatus::{DoneUnseen, Exited, Idle, NeedsInput, NeedsPermission, Starting, Working};
        for status in [Working, DoneUnseen, Idle] {
            assert_eq!(check_can_send(Some(status), None), Ok(()));
        }
        for status in [NeedsPermission, NeedsInput] {
            assert_eq!(check_can_send(Some(status), None), Err(ReviewError::WaitingForUser));
        }
        assert_eq!(check_can_send(Some(Starting), None), Err(ReviewError::Starting));
        assert_eq!(check_can_send(Some(Exited), None), Err(ReviewError::NotRunning));
        assert_eq!(check_can_send(None, None), Err(ReviewError::NotRunning));
    }

    #[test]
    fn the_agents_own_report_is_newer_than_the_last_status() {
        let asked = Some(ProgramStatus::NeedsPermission);
        assert_eq!(check_can_send(Some(SessionStatus::Working), asked), Err(ReviewError::WaitingForUser));
        let answered = Some(ProgramStatus::Working);
        assert_eq!(check_can_send(Some(SessionStatus::NeedsPermission), answered), Ok(()));
    }
}
