use cucumber::{given, then, when};
use orchestrator_core::search::{TextQuery, list_files, search_text};

use crate::{CoreWorld, write};

#[given(expr = "{string} has an ignored file {string}")]
fn ignored_file(world: &mut CoreWorld, name: String, file: String) {
    write(&world.repo(&name), &file, "needle\n");
}

#[when(expr = "I list the files in {string}")]
fn list(world: &mut CoreWorld, name: String) {
    world.found = list_files(&world.repo(&name)).paths;
}

#[then(regex = r"^the files are (.+)$")]
fn files_are(world: &mut CoreWorld, names: String) {
    let expected: Vec<&str> = names.split('"').skip(1).step_by(2).collect();
    assert_eq!(world.found, expected);
}

#[when(regex = r#"^I search "([^"]*)" for (text|exact case|the pattern) "([^"]*)"$"#)]
fn search(world: &mut CoreWorld, name: String, kind: String, text: String) {
    let query = TextQuery { text, match_case: kind == "exact case", regex: kind == "the pattern" };
    let results = search_text(&world.repo(&name), &query, || false).expect("search");
    world.found = results.matches.iter().map(|found| format!("{}:{}", found.path, found.line)).collect();
}

#[then(expr = "the search finds {string}")]
fn search_finds(world: &mut CoreWorld, lines: String) {
    assert_eq!(world.found.join(", "), lines);
}
