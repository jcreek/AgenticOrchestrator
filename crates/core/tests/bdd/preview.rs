use cucumber::{then, when};
use orchestrator_core::files::read_image;

use crate::CoreWorld;

#[when(expr = "I open {string} in {string} as an image")]
fn open_image(world: &mut CoreWorld, file: String, name: String) {
    world.found = read_image(&world.repo(&name), &file).map(|image| image.data_url).into_iter().collect();
}

#[then("the image is shown")]
fn image_shown(world: &mut CoreWorld) {
    assert!(world.found[0].starts_with("data:image/png;base64,"), "{:?}", world.found);
}

#[then("the image is not shown")]
fn image_not_shown(world: &mut CoreWorld) {
    assert!(world.found.is_empty(), "{:?}", world.found);
}
