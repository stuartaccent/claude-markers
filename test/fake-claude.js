#!/usr/bin/env node
// Stands in for `claude`. The instruction picks the behaviour.
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  const ask = input.split("Instruction for <<<REPLACE_THIS>>>:\n")[1].split("\n")[0].trim();
  const reply = (result, is_error = false) => console.log(JSON.stringify({ result, is_error }));
  if (ask === "fail") { reply("Not logged in", true); process.exit(1); }
  if (ask === "refuse") return reply("CLAUDE_ERROR: no idea");
  if (ask === "fenced") return reply("```go\nif x {\n\treturn\n}\n```");
  if (ask === "sees first") return reply(input.includes("made by one") ? "saw it" : "did not see it");
  if (ask.startsWith("slow")) return setTimeout(() => reply("slow result"), 500);
  const header = ["<th>Name</th>", "<th>Name</th>\n<th>Active</th>"];
  const edits = (...pairs) => reply("@@MARKER\n" + pairs.map(([a, b]) => `@@FIND\n${a}\n@@REPLACE\n${b}\n`).join("") + "@@END");
  if (ask === "elsewhere") return edits(header, ["\tName string", "\tName string\n\tActive bool"]);
  if (ask === "wrong then right") return edits(input.includes("could not be applied") ? header : ["nope", "x"]);
  if (ask === "missing") return edits(header, ["nope", "x"]);
  if (ask === "ambiguous") return edits(header, ["<td>x</td>", "y"]);
  if (ask === "overlap") return edits(header, ["<th>Name</th>", "y"]);
  if (ask === "cutoff") return reply("@@MARKER\n@@FIND\n<th>Name</th>\n@@REPLACE\n<th>");
  if (ask === "marker") return edits(["{{ claude: marker }}\n<th>Name</th>", "y"]);
  const tools = process.argv[process.argv.indexOf("--tools") + 1];
  if (ask === "tools") return reply(tools ? `${tools} in ${require("node:path").basename(process.cwd())}` : "no tools");
  if (ask.startsWith("other ")) return reply(`@@MARKER\n@@FILE ${ask.slice(6)}\n@@FIND\n\tName string\n@@REPLACE\n\tName string\n\tActive bool\n@@END`);
  if (ask === "sees unsaved") return reply(/Unsaved version of db\/models\.go[^]*Active bool/.test(input) ? "saw Active" : "did not");
  if (ask === "around") return edits(["keep", "keep it"]);
  reply("made by " + ask);
});
