import { Given, Then, When } from "@cucumber/cucumber";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { write } from "../support/repos.mjs";
import { click, find } from "../support/ui.mjs";
import { until } from "../support/wait.mjs";

const json = JSON.stringify;
const PAGE = "$.session().querySelector('.ide-markdown')";
const DOT = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const HOSTILE = `# Guide

![remote](https://example.invalid/track.png) <img src="x" onerror="window.ranFromPage = true">

<script>window.ranFromPage = true</script><style>.app { display: none }</style>
<form action="https://example.invalid"><button>Go</button></form><div style="position: fixed" onclick="1">styled</div>
`;

Given("a small image {string} is added to {string}", function (file, name) {
  writeFileSync(join(this.place(name), file), Buffer.from(DOT, "base64"));
});

Given("a hostile Markdown file {string} is added to {string}", function (file, name) {
  write(this.place(name), file, HOSTILE);
});

When("I select the change {string}", async function (path) {
  await click(this, `$.session().querySelector('li[data-path=' + ${json(json(path))} + '] .ide-row-main')`, `"${path}" in the changes`);
});

Then("the image is shown at {string}", async function (size) {
  await until("the image", () => find(this, `$.session().querySelector('.ide-image')?.innerText.trim() === ${json(size)}`));
});

Then("the page shows the heading {string}", async function (text) {
  await until(`the heading "${text}"`, () => find(this, `${PAGE}?.querySelector('h1')?.innerText === ${json(text)}`));
});

Then("the page has no scripts, styles, forms or remote images", async function () {
  await until("both images to be refused", () => find(this, `${PAGE}.querySelectorAll('.ide-markdown-noimage').length === 2`));
  assert.equal(await find(this, `${PAGE}.querySelectorAll('img, script, style, form, button, [style], [onclick], [onerror]').length`), 0);
  assert.equal(await find(this, "window.ranFromPage === undefined"), true);
});
