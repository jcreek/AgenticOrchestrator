//! Turns files dropped on a terminal into text for its prompt.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quoting {
    /// POSIX shells, and agents on macOS and Linux.
    Posix,
    PowerShell,
    /// `cmd.exe`, and agents on Windows.
    DoubleQuotes,
}

impl Quoting {
    /// How to quote for the shell called `program`, or for an agent when there is none.
    pub fn for_program(shell: Option<&str>) -> Self {
        let name = shell.unwrap_or_default().rsplit(['/', '\\']).next().unwrap_or_default().to_ascii_lowercase();
        match name.strip_suffix(".exe").unwrap_or(&name) {
            "pwsh" | "powershell" => Self::PowerShell,
            // Shells that come with Git for Windows and MSYS.
            "bash" | "zsh" | "sh" | "fish" => Self::Posix,
            _ if cfg!(windows) => Self::DoubleQuotes,
            _ => Self::Posix,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("a dropped file's name has characters that are not safe to type into a terminal")]
pub struct UnsafeName;

/// The paths quoted and separated by spaces, with a space after the last so typing can go on.
pub fn dropped_text(paths: &[String], quoting: Quoting) -> Result<String, UnsafeName> {
    let mut text = String::new();
    for path in paths {
        // A line break in a file name would press Enter.
        if path.chars().any(char::is_control) || (quoting == Quoting::DoubleQuotes && path.contains(['"', '%'])) {
            return Err(UnsafeName);
        }
        text.push_str(&quoted(path, quoting));
        text.push(' ');
    }
    Ok(text)
}

fn quoted(path: &str, quoting: Quoting) -> String {
    let plain = |c: char| c.is_alphanumeric() || matches!(c, '/' | '.' | '_' | '-' | ':') || (c == '\\' && quoting != Quoting::Posix);
    if !path.is_empty() && path.chars().all(plain) {
        return path.to_owned();
    }
    match quoting {
        Quoting::Posix => format!("'{}'", path.replace('\'', r"'\''")),
        // PowerShell also takes typographic quotes as single quotes; doubling any of them escapes it.
        Quoting::PowerShell => {
            let escaped: String = path
                .chars()
                .flat_map(|c| std::iter::repeat_n(c, if matches!(c, '\'' | '\u{2018}'..='\u{201b}') { 2 } else { 1 }))
                .collect();
            format!("'{escaped}'")
        }
        Quoting::DoubleQuotes => format!("\"{path}\""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(path: &str, quoting: Quoting) -> String {
        dropped_text(&[path.into()], quoting).unwrap()
    }

    #[test]
    fn plain_paths_are_left_alone_and_separated() {
        let paths = ["/tmp/a.png".to_owned(), "/tmp/été_2.txt".to_owned()];
        assert_eq!(dropped_text(&paths, Quoting::Posix).unwrap(), "/tmp/a.png /tmp/été_2.txt ");
        assert_eq!(text(r"C:\a\b.png", Quoting::DoubleQuotes), r"C:\a\b.png ");
    }

    #[test]
    fn anything_a_shell_could_act_on_is_quoted() {
        assert_eq!(text("/tmp/$(rm x) it's.png", Quoting::Posix), r"'/tmp/$(rm x) it'\''s.png' ");
        assert_eq!(text(r"/tmp/a\b", Quoting::Posix), r"'/tmp/a\b' ");
        assert_eq!(text("/tmp/-a;b", Quoting::Posix), "'/tmp/-a;b' ");
        assert_eq!(text(r"C:\it's $env:x.png", Quoting::PowerShell), r"'C:\it''s $env:x.png' ");
        assert_eq!(text("C:\\it\u{2019}s.png", Quoting::PowerShell), "'C:\\it\u{2019}\u{2019}s.png' ");
        assert_eq!(text(r"C:\my files\a&b.png", Quoting::DoubleQuotes), "\"C:\\my files\\a&b.png\" ");
    }

    #[test]
    fn names_that_quoting_cannot_make_safe_are_refused() {
        for (path, quoting) in [
            ("/tmp/a\nrm x", Quoting::Posix),
            ("/tmp/a\x1b[201~", Quoting::Posix),
            (r"C:\%PATH%.png", Quoting::DoubleQuotes),
        ] {
            assert_eq!(dropped_text(&[path.into()], quoting), Err(UnsafeName), "{path:?}");
        }
    }

    #[test]
    fn quoting_follows_the_shell() {
        assert_eq!(Quoting::for_program(Some(r"C:\Program Files\PowerShell\7\pwsh.exe")), Quoting::PowerShell);
        assert_eq!(Quoting::for_program(Some("PowerShell.EXE")), Quoting::PowerShell);
        assert_eq!(Quoting::for_program(Some("/bin/zsh")), Quoting::Posix);
        assert_eq!(Quoting::for_program(Some(r"C:\Git\bin\bash.exe")), Quoting::Posix);
        let native = if cfg!(windows) { Quoting::DoubleQuotes } else { Quoting::Posix };
        assert_eq!(Quoting::for_program(None), native);
    }
}
