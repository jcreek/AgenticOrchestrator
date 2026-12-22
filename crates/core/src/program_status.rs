//! Reads the status an agent reports through its terminal with OSC 7501
//! (`ESC ] 7501 ; key=value:key=value ST`), which Codex and Hermes send by default.
//! Only the state, its reason and the record id are read; any message text is ignored.

use std::collections::BTreeMap;

const INTRODUCER: &[u8] = b"\x1b]7501;";
/// A report can carry 2 KB of text, base64-encoded; anything longer than this is not one.
const REPORT_LIMIT: usize = 4096;
/// Programs name a handful of records; more than this is ignored rather than stored.
const RECORD_LIMIT: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProgramStatus {
    Working,
    NeedsPermission,
    /// Waiting for an answer, a password or a sign-in.
    NeedsInput,
    /// Idle, done or stopped by an error: the turn is over.
    Idle,
}

/// Follows the reports in one terminal's output, which can arrive split at any byte.
#[derive(Debug, Default)]
pub struct ProgramStatusReader {
    partial: Vec<u8>,
    /// The latest status of each record. The program itself reports under the empty id;
    /// dialogs and subagents can report beside it under their own.
    records: BTreeMap<Vec<u8>, ProgramStatus>,
}

impl ProgramStatusReader {
    /// Reads the next output and returns the status it leaves the program in, or `None` if the
    /// program has reported none or cleared it.
    pub fn read(&mut self, bytes: &[u8]) -> Option<ProgramStatus> {
        let joined;
        let mut rest = if self.partial.is_empty() {
            bytes
        } else {
            let mut partial = std::mem::take(&mut self.partial);
            partial.extend_from_slice(bytes);
            joined = partial;
            &joined[..]
        };
        while let Some(at) = rest.iter().position(|byte| *byte == 0x1b) {
            rest = &rest[at..];
            match scan(rest) {
                Scan::Report { len, body } => {
                    self.apply(body);
                    rest = &rest[len..];
                }
                Scan::Incomplete => {
                    self.partial = rest.to_vec();
                    break;
                }
                Scan::Other => rest = &rest[1..],
            }
        }
        self.current()
    }

    /// A record waiting for the user wins, so a dialog beside a working program is not missed.
    fn current(&self) -> Option<ProgramStatus> {
        [ProgramStatus::NeedsPermission, ProgramStatus::NeedsInput]
            .into_iter()
            .find(|waiting| self.records.values().any(|status| status == waiting))
            .or_else(|| self.records.get(&b""[..]).copied())
    }

    fn apply(&mut self, body: &[u8]) {
        let field = |name: &[u8]| {
            body.split(|byte| *byte == b':').find_map(|pair| pair.strip_prefix(name)?.strip_prefix(b"="))
        };
        let id = field(b"id");
        let status = match field(b"state") {
            Some(b"working") => ProgramStatus::Working,
            Some(b"blocked") if field(b"kind") == Some(b"permission") => ProgramStatus::NeedsPermission,
            Some(b"blocked") => ProgramStatus::NeedsInput,
            Some(b"idle" | b"done" | b"error") => ProgramStatus::Idle,
            Some(b"clear") => {
                match id {
                    Some(id) => drop(self.records.remove(id)),
                    None => self.records.clear(),
                }
                return;
            }
            _ => return,
        };
        let id = id.unwrap_or_default();
        if self.records.contains_key(id) || self.records.len() < RECORD_LIMIT {
            self.records.insert(id.to_vec(), status);
        }
    }
}

enum Scan<'a> {
    Report { len: usize, body: &'a [u8] },
    Incomplete,
    Other,
}

/// Scans for a report at the start of `sequence`, ended by BEL or `ESC \`.
fn scan(sequence: &[u8]) -> Scan<'_> {
    let shared = sequence.len().min(INTRODUCER.len());
    if sequence[..shared] != INTRODUCER[..shared] {
        return Scan::Other;
    }
    let content = &sequence[shared..];
    let end = content.iter().take(REPORT_LIMIT).position(|byte| byte.is_ascii_control());
    let Some(end) = end else {
        return if content.len() < REPORT_LIMIT { Scan::Incomplete } else { Scan::Other };
    };
    let report = |terminator: usize| Scan::Report { len: shared + end + terminator, body: &content[..end] };
    match &content[end..] {
        [0x07, ..] => report(1),
        [0x1b, b'\\', ..] => report(2),
        [0x1b] => Scan::Incomplete,
        _ => Scan::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::ProgramStatus::{Idle, NeedsInput, NeedsPermission, Working};
    use super::*;

    fn read(output: &[u8]) -> Option<ProgramStatus> {
        ProgramStatusReader::default().read(output)
    }

    #[test]
    fn each_state_is_read_with_either_terminator() {
        for (report, expected) in [
            ("state=working:app=codex", Working),
            ("state=blocked:app=codex:kind=permission", NeedsPermission),
            ("state=blocked:app=hermes:kind=question:msg=aGk=", NeedsInput),
            ("state=blocked:app=hermes:kind=auth", NeedsInput),
            ("state=blocked", NeedsInput),
            ("state=idle:app=codex", Idle),
            ("state=done:app=codex", Idle),
            ("state=error:app=codex", Idle),
        ] {
            assert_eq!(read(format!("a\x1b]7501;{report}\x1b\\b").as_bytes()), Some(expected), "{report}");
            assert_eq!(read(format!("\x1b[1m\x1b]7501;{report}\x07").as_bytes()), Some(expected), "{report}");
        }
    }

    #[test]
    fn a_report_split_at_any_byte_is_read() {
        let output = b"\x1b]0;title\x07\x1b]7501;state=blocked:app=codex:kind=permission\x1b\\text";
        for split in 0..=output.len() {
            let mut reader = ProgramStatusReader::default();
            reader.read(&output[..split]);
            assert_eq!(reader.read(&output[split..]), Some(NeedsPermission), "split at {split}");
        }
    }

    #[test]
    fn the_status_is_kept_until_the_next_report() {
        let mut reader = ProgramStatusReader::default();
        reader.read(b"\x1b]7501;state=blocked:kind=permission\x07");
        assert_eq!(reader.read(b"redraw \x1b[2K"), Some(NeedsPermission));
        assert_eq!(reader.read(b"\x1b]7501;state=working\x07"), Some(Working));
    }

    #[test]
    fn a_waiting_dialog_wins_until_it_is_cleared() {
        let mut reader = ProgramStatusReader::default();
        reader.read(b"\x1b]7501;state=working:app=codex\x07");
        let dialog = b"\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/trust\x1b\\";
        assert_eq!(reader.read(dialog), Some(NeedsPermission));
        assert_eq!(reader.read(b"\x1b]7501;state=clear:id=startup/trust\x1b\\"), Some(Working));
        assert_eq!(reader.read(b"\x1b]7501;state=clear\x1b\\"), None);
    }

    #[test]
    fn a_child_that_is_working_or_idle_does_not_speak_for_the_program() {
        assert_eq!(read(b"\x1b]7501;state=working:id=child\x07"), None);
        assert_eq!(read(b"\x1b]7501;state=working\x07\x1b]7501;state=done:id=child\x07"), Some(Working));
    }

    #[test]
    fn other_sequences_and_malformed_reports_are_ignored() {
        for output in [
            &b"\x1b]9;state=working\x07"[..],
            b"\x1b]7501;state=dancing\x07",
            b"\x1b]7501;\x07",
            b"\x1b]7501;state=working\n\x07",
            b"\x1b]7501;state=working\x1b[0m",
            b"]7501;state=working\x07",
        ] {
            assert_eq!(read(output), None, "{output:?}");
        }
    }

    #[test]
    fn an_unfinished_report_is_not_kept_forever() {
        let mut reader = ProgramStatusReader::default();
        reader.read(b"\x1b]7501;");
        reader.read(&vec![b'x'; REPORT_LIMIT]);
        assert!(reader.partial.is_empty());
        assert_eq!(reader.read(b"\x1b]7501;state=idle\x07"), Some(Idle));
    }

    #[test]
    fn the_number_of_records_is_limited() {
        let mut reader = ProgramStatusReader::default();
        for id in 0..RECORD_LIMIT * 2 {
            reader.read(format!("\x1b]7501;state=working:id={id}\x07").as_bytes());
        }
        assert_eq!(reader.records.len(), RECORD_LIMIT);
    }
}
