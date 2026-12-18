# Claude Markers for Zed

Write an instruction where you want code:

```go
{{ claude: fetch the user by id, return 404 if missing }}
```

Put the cursor on it, press `cmd-.` and pick **Run with Claude**. With several
markers in a file, **Run all** does them top to bottom, so later ones see the
code written for earlier ones. While one is running, the same menu has **Cancel**.

Markers also work inside a comment, which stops other tools reporting a syntax
error. The whole comment is replaced:

```go
// {{ claude: a listUsers handler }}
```

A marker can change the rest of the file too, so it can sit anywhere and describe
a change to existing code. It also adds any imports it needs:

```templ
<!-- {{ claude: add a table column and row cell for the user's IsActive flag }} -->
```

If the change needs other files in the project, such as the struct behind a table,
Claude looks them up and changes them too. Zed opens a tab showing every change.
**Other files are left unsaved** so you can check them first, then save all.

Claude's changes are applied together. If any of them can't be placed exactly,
none are.

Languages: Go, TypeScript, TSX, JavaScript, Python, HTML, CSS,
plus SQL and [templ](https://templ.guide) if you have their Zed extensions. To add more, edit
both lists in `extension.toml`, and `EDITABLE` and `LINE_COMMENTS` in `server/server.js`.

## Install

You need [Claude Code](https://claude.com/claude-code), signed in, and Rust
installed through [rustup](https://rustup.rs). Zed uses Rust to compile the extension.

1. In Zed, run `zed: extensions` from the command palette.
2. Click **Install Dev Extension** and choose this folder.

If something goes wrong, run `zed: open log`.

## Settings

Optional, in Zed's `settings.json`. These are the defaults:

```json
{
  "lsp": {
    "claude-markers": {
      "initialization_options": { "model": "sonnet", "timeoutSeconds": 180 }
    }
  }
}
```

## Good to know

- Nothing is sent until you pick an action. Then the current file goes to Claude
  through your `claude` command, and it can read other files in the project folder.
  This counts towards your usage.
- Claude can read and search, but not run commands or write files. It can't read
  outside the project, or files like `.env` and private keys. If the project is your
  home folder, or the file isn't in a project, it only sees the current file.
- It can't create files, or change generated ones, hidden folders, `vendor` or
  `node_modules`. It doesn't read `CLAUDE.md` automatically.
- An instruction can't contain `}}`.

## Develop

`server/server.js` is the language server and `src/lib.rs` starts it. Run the
tests with `node --test test/server.test.js`. After a change, click **Rebuild**
on the extension in Zed.

## Licence

[MIT](LICENSE)
