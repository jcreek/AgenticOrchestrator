use cucumber::{given, then, when};
use orchestrator_core::review::{ReviewNote, ReviewSide, check_can_send, review_prompt};

use crate::CoreWorld;

#[given(expr = "a review note on {word} lines {int} to {int} of {string} quoting {string} that says {string}")]
fn a_note(world: &mut CoreWorld, side: String, start_line: u32, end_line: u32, path: String, code: String, comment: String) {
    let side = if side == "old" { ReviewSide::Old } else { ReviewSide::New };
    world.review_notes.push(ReviewNote { path, side, start_line, end_line, code, comment });
}

#[when("the notes are made into a prompt")]
fn made_into_a_prompt(world: &mut CoreWorld) {
    world.prompt = Some(review_prompt(&world.review_notes).expect("a prompt"));
}

#[then(expr = "the prompt mentions {string} before {string}")]
fn mentions_in_order(world: &mut CoreWorld, first: String, second: String) {
    let prompt = world.prompt.as_deref().expect("a prompt was made earlier");
    let at = |text: &str| prompt.find(text).unwrap_or_else(|| panic!("{text:?} is not in {prompt:?}"));
    assert!(at(&first) < at(&second), "{first:?} comes after {second:?}");
}

#[then("sending review notes is allowed")]
fn sending_allowed(world: &mut CoreWorld) {
    assert_eq!(check_can_send(world.status, None), Ok(()));
}

#[then(expr = "sending review notes is refused as {string}")]
fn sending_refused(world: &mut CoreWorld, reason: String) {
    let error = check_can_send(world.status, None).expect_err("sending is refused").to_string();
    assert!(error.contains(&reason), "refused as {error:?}");
}
