import { Then, When } from "@cucumber/cucumber";
import { click, find } from "../support/ui.mjs";
import { until } from "../support/wait.mjs";

const BUTTON = "document.querySelector('.usage-button')";
/** The first refresh runs every agent's CLI. */
const USAGE_WAIT_MS = 30_000;

async function expectText(world, what, expression, text) {
  await until(`${what} to show "${text}"`, async () => {
    const shown = await find(world, `${expression}?.innerText.replace(/\\s+/g, ' ') ?? null`);
    if (shown?.includes(text)) return true;
    throw new Error(`it reads ${JSON.stringify(shown)}`);
  }, USAGE_WAIT_MS);
}

Then("the status bar shows the usage {string}", async function (text) {
  await expectText(this, "the usage button", BUTTON, text);
});

When("I open the usage details", async function () {
  await click(this, BUTTON, "the usage button");
});

Then("the usage details show {string}", async function (text) {
  await expectText(this, "the usage details", "$.dialog()", text);
});
