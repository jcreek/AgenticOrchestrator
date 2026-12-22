import { Then, When } from "@cucumber/cucumber";
import { click, find, press, typeText, view, workspaceId } from "../support/ui.mjs";
import { until } from "../support/wait.mjs";

const json = JSON.stringify;

When("I press Ctrl+Shift+P, type {string} and press Enter", async function (text) {
  await press(this, "P", { ctrl: true, shift: true });
  await until("the palette", () => find(this, `document.activeElement?.classList.contains('palette-input') ?? false`));
  await typeText(this, text);
  await until(`a match for "${text}"`, () =>
    find(this, `document.querySelector('.palette-item[aria-selected="true"]')?.innerText.includes(${json(text)}) ?? false`),
  );
  await press(this, "Enter");
});

Then("the editor shows the file {string}", async function (path) {
  await until(`"${path}" in the editor`, () =>
    find(this, `$.session().querySelector('.ide-file-path')?.innerText.includes(${json(path)}) && !!$.session().querySelector('.pane-ide .monaco-editor .view-line')`),
  );
});

Then("the session in {string} is shown", async function (name) {
  const id = await workspaceId(this, name);
  await until(`the session in "${name}"`, () => find(this, `$.tab(${json(id)})?.getAttribute('aria-current') === 'page'`));
});

When("I search the files of {string} for {string}", async function (name, text) {
  await view(this, name);
  await click(this, "$.button('IDE', $.session())", "the IDE layout button");
  await click(this, "$.button('Search', $.session())", "the Search tab");
  await until("the search box", () => find(this, `document.activeElement?.getAttribute('aria-label') === 'Search in files'`));
  await typeText(this, text);
});

When("I select the search result in {string}", async function (path) {
  await click(this, `$.session().querySelector('section[aria-label=' + ${json(json(path))} + '] .ide-match')`, `a result in "${path}"`);
});

Then("the editor shows the line {string}", async function (text) {
  await until(`the line "${text}"`, () =>
    find(this, `[...$.editor().querySelectorAll('.view-line')].some((line) => line.innerText.replace(/\\u00a0/g, ' ') === ${json(text)})`),
  );
});
