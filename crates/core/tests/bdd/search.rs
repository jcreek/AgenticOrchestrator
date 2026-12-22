use cucumber::{given, then, when};
use orchestrator_core::search::list_files;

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
