import test from "node:test";
import assert from "node:assert/strict";
import { scanMarkdownImages } from "../mods/file-editor/markdown-images.mjs";

test("the Markdown preview extracts Mermaid diagrams while preserving surrounding Markdown", () => {
  const blocks = scanMarkdownImages("Before\n\n```mermaid\ngraph TD\n  A-->B\n```\n\nAfter");
  assert.equal(blocks[0].type, "text");
  assert.equal(blocks[0].text, "Before\n\n");
  assert.deepEqual(blocks[1], {
    type: "mermaid", start: 8, end: 41, source: "graph TD\n  A-->B\n",
  });
  assert.equal(blocks[2].text, "After");
});

test("the Markdown preview ignores Mermaid-looking text inside other code fences", () => {
  assert.equal(scanMarkdownImages("```js\n```mermaid\ngraph TD\n```\n```"), null);
});

test("the Markdown preview keeps an unclosed Mermaid fence in the native Markdown view", () => {
  assert.equal(scanMarkdownImages("```mermaid\ngraph TD"), null);
});

test("the Markdown preview recognizes Mermaid fences when inline image rendering is disabled", () => {
  const blocks = scanMarkdownImages("![chart](chart.png)\n\n~~~mermaid\nflowchart LR\n  A-->B\n~~~", false);
  assert.deepEqual(blocks.map(block => block.type), ["text", "mermaid"]);
  assert.match(blocks[0].text, /!\[chart\]\(chart\.png\)/);
});
