use std::{env, fs};
use zed_extension_api::{self as zed, settings::LspSettings, LanguageServerId, Result};

// The server ships inside the compiled extension and is written to the
// extension's work directory when it starts.
const SERVER_SOURCE: &str = include_str!("../server/server.js");
const SERVER_FILE: &str = "server.js";

struct ClaudeMarkers;

impl zed::Extension for ClaudeMarkers {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<zed::Command> {
        fs::write(SERVER_FILE, SERVER_SOURCE)
            .map_err(|error| format!("couldn't write {SERVER_FILE}: {error}"))?;
        let server_path = env::current_dir()
            .map_err(|error| error.to_string())?
            .join(SERVER_FILE);

        // Zed started from the Dock doesn't have the shell's PATH, so pass it on.
        let mut env = worktree.shell_env();
        if let Some(claude) = worktree.which("claude") {
            env.push(("CLAUDE_MARKERS_BIN".to_string(), claude));
        }

        Ok(zed::Command {
            command: zed::node_binary_path()?,
            args: vec![server_path.to_string_lossy().to_string()],
            env,
        })
    }

    fn language_server_initialization_options(
        &mut self,
        id: &LanguageServerId,
        worktree: &zed::Worktree,
    ) -> Result<Option<zed::serde_json::Value>> {
        Ok(LspSettings::for_worktree(id.as_ref(), worktree)?.initialization_options)
    }
}

zed::register_extension!(ClaudeMarkers);
