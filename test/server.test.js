"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawn } = require("node:child_process");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function toOffset(text, p) {
  return text.split("\n").slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
}

// A minimal editor: applies edits and reports them back, as Zed does.
async function editor(t, text, { bin = path.join(__dirname, "fake-claude.js"), languageId = "go", options, root, file = "/tmp/example.go" } = {}) {
  const uri = pathToFileURL(file).href;
  const child = spawn(process.execPath, [path.join(__dirname, "../server/server.js")], {
    env: { ...process.env, CLAUDE_MARKERS_BIN: bin }, stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => child.kill());
  const ed = { text, messages: [], diagnostics: [], progress: [], edits: 0, others: {} };
  const waiting = new Map();
  let id = 1, version = 1, buf = Buffer.alloc(0);
  const send = (m) => {
    const b = JSON.stringify({ jsonrpc: "2.0", ...m });
    child.stdin.write(`Content-Length: ${Buffer.byteLength(b)}\r\n\r\n${b}`);
  };
  ed.notify = (method, params) => send({ method, params });
  ed.request = (method, params) => new Promise((r) => { waiting.set(id, r); send({ id: id++, method, params }); });
  ed.change = (range, newText) => {
    ed.text = ed.text.slice(0, toOffset(ed.text, range.start)) + newText + ed.text.slice(toOffset(ed.text, range.end));
    ed.notify("textDocument/didChange", { textDocument: { uri, version: ++version }, contentChanges: [{ range, text: newText }] });
  };
  child.stdout.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf("\r\n\r\n");
      if (h < 0) return;
      const n = Number(/\d+/.exec(buf.toString("ascii", 0, h))[0]);
      if (buf.length < h + 4 + n) return;
      const m = JSON.parse(buf.toString("utf8", h + 4, h + 4 + n));
      buf = buf.subarray(h + 4 + n);
      if (!m.method) { waiting.get(m.id)(m.result); continue; }
      if (m.method === "window/showMessage") ed.messages.push(m.params.message);
      if (m.method === "$/progress") ed.progress.push(m.params);
      if (m.method === "textDocument/publishDiagnostics") ed.diagnostics = m.params.diagnostics;
      if (m.method === "workspace/applyEdit") {
        const edits = m.params.edit.changes[uri].toReversed(); // bottom up, so ranges stay valid
        for (const [other, list] of Object.entries(m.params.edit.changes)) if (other !== uri) ed.others[other] = list;
        ed.edits++;
        send({ id: m.id, result: { applied: true } });
        setTimeout(() => edits.forEach((e) => ed.change(e.range, e.newText)), 10);
      } else if (m.id !== undefined) send({ id: m.id, result: null });
    }
  });
  ed.actions = (line, character = 0) => ed.request("textDocument/codeAction", {
    textDocument: { uri }, range: { start: { line, character }, end: { line, character } }, context: { diagnostics: [] },
  });
  ed.run = async (line, title, character = 12) => {
    const a = (await ed.actions(line, character)).find((x) => x.title.startsWith(title));
    assert.ok(a, `no "${title}" action on line ${line}`);
    await ed.request("workspace/executeCommand", a.command);
  };
  ed.until = async (check, ms = 5000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (check()) return;
    assert.fail(`timed out. Text:\n${ed.text}\nMessages: ${ed.messages}`);
  };
  await ed.request("initialize", { capabilities: { window: { workDoneProgress: true } }, initializationOptions: options,
    workspaceFolders: root && [{ uri: pathToFileURL(root).href, name: "project" }] });
  ed.notify("initialized", {});
  ed.notify("textDocument/didOpen", { textDocument: { uri, languageId, version, text } });
  return ed;
}

test("replaces one marker, keeps indentation, strips fences", async (t) => {
  const ed = await editor(t, "func a() {\n\t{{ claude: fenced }}\n}\n");
  await ed.run(1, "Run with Claude");
  await ed.until(() => !ed.text.includes("claude:"));
  assert.equal(ed.text, "func a() {\n\tif x {\n\t\treturn\n\t}\n}\n");
  await ed.until(() => !ed.diagnostics.length && ed.progress.at(-1)?.value.kind === "end");
});

test("replaces the whole comment around a marker", async (t) => {
  for (const [languageId, line] of [["go", "\t// {{ claude: x }}"], ["templ", "\t// {{ claude: x }}"], ["templ", "\t<!-- {{ claude: x }} -->"], ["css", "\t/* {{ claude: x }} */"], ["html", "\t<!-- {{ claude: x }} -->"], ["python", "\t# {{ claude: x }}"]]) {
    const ed = await editor(t, `a\n${line}\nb`, { languageId });
    await ed.run(1, "Run with Claude");
    await ed.until(() => ed.text === "a\n\tmade by x\nb");
  }
});

test("run all goes in order and later markers see earlier results", async (t) => {
  const ed = await editor(t, "é😀 {{ claude: one }}\n{{ claude: sees first }}\n{{ claude: three }}\n");
  await ed.run(0, "Run all 3");
  await ed.until(() => !ed.text.includes("claude:"));
  assert.equal(ed.text, "é😀 made by one\nsaw it\nmade by three\n");
});

test("follows the marker when the user types above it", async (t) => {
  const ed = await editor(t, "a\n{{ claude: slow }}\nb");
  await ed.run(1, "Run with Claude");
  await sleep(150);
  ed.change({ start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, "new\nlines\n");
  await ed.until(() => ed.text === "new\nlines\na\nslow result\nb");
});

test("leaves the file alone if the marker is edited or deleted mid-run", async (t) => {
  const ed = await editor(t, "{{ claude: slow }}\nb");
  await ed.run(0, "Run with Claude");
  await sleep(150);
  ed.change({ start: { line: 0, character: 0 }, end: { line: 0, character: 18 } }, "");
  await ed.until(() => ed.messages.length);
  assert.equal(ed.text, "\nb");
  assert.equal(ed.edits, 0);
});

test("cancel stops a running marker", async (t) => {
  const ed = await editor(t, "{{ claude: slow }}");
  await ed.run(0, "Run with Claude");
  await sleep(150);
  await ed.run(0, "Cancel Claude");
  await sleep(700);
  assert.equal(ed.text, "{{ claude: slow }}");
  assert.deepEqual(ed.messages, []);
  assert.equal((await ed.actions(0, 12))[0].title, "Run with Claude");
});

test("errors are shown and the marker stays", async (t) => {
  for (const [ask, bin, expected] of [["fail", undefined, /Not logged in/], ["refuse", undefined, /no idea/], ["x", "/nope/claude", /couldn't find/]]) {
    const ed = await editor(t, `{{ claude: ${ask} }}`, { bin });
    await ed.run(0, "Run with Claude");
    await ed.until(() => ed.messages.length);
    assert.match(ed.messages[0], expected);
    assert.equal(ed.text, `{{ claude: ${ask} }}`);
  }
});

test("times out", async (t) => {
  const ed = await editor(t, "{{ claude: slow }}", { options: { timeoutSeconds: 0.2 } });
  await ed.run(0, "Run with Claude");
  await ed.until(() => /no answer/.test(ed.messages[0]));
});

test("ignores ordinary template tags", async (t) => {
  const ed = await editor(t, "{{ if .User }}{{ end }}\n{{ claude: }}");
  assert.deepEqual(await ed.actions(0, 3), []);
  assert.deepEqual(await ed.actions(1, 3), []);
});

const table = "type U struct {\n\tName string\n}\n\n{{ claude: ASK }}\n<th>Name</th>\n<td>x</td>\n<td>x</td>\n";

test("edits elsewhere in the file and removes the marker's line", async (t) => {
  const ed = await editor(t, table.replace("ASK", "elsewhere"));
  await ed.run(4, "Run with Claude");
  await ed.until(() => ed.messages.length);
  assert.equal(ed.text, "type U struct {\n\tName string\n\tActive bool\n}\n\n<th>Name</th>\n<th>Active</th>\n<td>x</td>\n<td>x</td>\n");
  assert.equal(ed.edits, 1);
  assert.match(ed.messages[0], /near lines 2, 6/);
});

test("retries once when a change can't be placed", async (t) => {
  const ed = await editor(t, table.replace("ASK", "wrong then right"));
  await ed.run(4, "Run with Claude");
  await ed.until(() => ed.text.includes("<th>Active</th>"));
});

test("changes nothing when a change is missing, ambiguous, overlapping or cut off", async (t) => {
  for (const [ask, why] of [["missing", /isn't in the file/], ["ambiguous", /more than once/], ["overlap", /overlap/], ["cutoff", /cut off/], ["marker", /includes the marker/]]) {
    const text = table.replace("ASK", ask);
    const ed = await editor(t, text);
    await ed.run(4, "Run with Claude");
    await ed.until(() => ed.messages.length);
    assert.match(ed.messages[0], why);
    assert.equal(ed.text, text);
    assert.equal(ed.edits, 0);
  }
});

test("a queued marker survives edits made around it", async (t) => {
  const ed = await editor(t, "{{ claude: around }}\nkeep\n{{ claude: two }}\nend\n");
  await ed.run(0, "Run all 2");
  await ed.until(() => !ed.text.includes("claude:"));
  assert.equal(ed.text, "keep it\nmade by two\nend\n");
});

function project(t, files) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "markers-"));
  t.after(() => fs.rmSync(root, { recursive: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return { root, uri: (name) => pathToFileURL(path.join(root, name)).href };
}
const model = "package db\n\ntype U struct {\n\tName string\n}\n";

test("changes another file in the same request, without writing to disk", async (t) => {
  const p = project(t, { "db/models.go": model });
  const ed = await editor(t, "{{ claude: other db/models.go }}\n", { root: p.root, file: path.join(p.root, "a.go") });
  await ed.run(0, "Run with Claude");
  await ed.until(() => ed.messages.length);
  assert.equal(ed.edits, 1);
  assert.deepEqual(ed.others[p.uri("db/models.go")], [{ range: { start: { line: 3, character: 12 }, end: { line: 3, character: 12 } }, newText: "\n\tActive bool" }]);
  assert.match(ed.messages[0], /db\/models\.go \(not saved yet\)/);
  assert.equal(fs.readFileSync(path.join(p.root, "db/models.go"), "utf8"), model);
});

test("uses unsaved text of other files for prompts and positions", async (t) => {
  const p = project(t, { "db/models.go": model });
  const ed = await editor(t, "{{ claude: other db/models.go }}\n", { root: p.root, file: path.join(p.root, "a.go") });
  ed.notify("textDocument/didOpen", { textDocument: { uri: p.uri("db/models.go"), languageId: "go", version: 1, text: "// unsaved line\n" + model } });
  await ed.run(0, "Run with Claude");
  await ed.until(() => ed.messages.length);
  assert.equal(ed.others[p.uri("db/models.go")][0].range.start.line, 4);
});

test("a later marker sees an earlier marker's unsaved change to another file", async (t) => {
  const p = project(t, { "db/models.go": model });
  const ed = await editor(t, "{{ claude: other db/models.go }}\n{{ claude: sees unsaved }}\n", { root: p.root, file: path.join(p.root, "a.go") });
  await ed.run(0, "Run all 2");
  await ed.until(() => !ed.text.includes("claude:"));
  assert.equal(ed.text, "saw Active\n");
});

test("refuses files outside the project, hidden, generated, missing or of other types", async (t) => {
  const p = project(t, { "gen.go": "// Code generated by sqlc. DO NOT EDIT.\n" + model, ".git/x.go": model, "go.mod": "\tName string\n", "a.go": "" });
  const outside = project(t, { "x.go": model });
  fs.symlinkSync(path.join(outside.root, "x.go"), path.join(p.root, "link.go"));
  for (const [name, why] of [["../x.go", /outside the project/], [path.join(outside.root, "x.go"), /outside the project/], ["link.go", /links outside/], [".git/x.go", /hidden/], ["gen.go", /generated/], ["new.go", /doesn't exist/], ["go.mod", /file type/]]) {
    const ed = await editor(t, `{{ claude: other ${name} }}\n`, { root: p.root, file: path.join(p.root, "a.go") });
    await ed.run(0, "Run with Claude");
    await ed.until(() => ed.messages.length);
    assert.match(ed.messages[0], why);
    assert.equal(ed.edits, 0);
  }
});

test("only offers project access inside a project", async (t) => {
  const p = project(t, { "a.go": "" });
  for (const [root, file, expected] of [[p.root, path.join(p.root, "a.go"), "Read,Grep,Glob in " + path.basename(p.root)], [os.homedir(), path.join(os.homedir(), "a.go"), "no tools"], [undefined, "/tmp/a.go", "no tools"]]) {
    const ed = await editor(t, "{{ claude: tools }}", { root, file });
    await ed.run(0, "Run with Claude");
    await ed.until(() => !ed.text.includes("claude:"));
    assert.equal(ed.text, expected);
  }
});

module.exports = { editor };
