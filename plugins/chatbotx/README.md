# ChatbotX plugin for Claude Code

Generated directory. Do not edit `skills/` here: edit the top-level `skills/` folder, then run
`npm run build:claude-plugin`. CI fails if this copy is out of date.

This copy keeps only the `name`, `description` and `license` frontmatter keys (the Claude plugin
directory refuses `allowed-tools` beyond Read/Grep/Glob/LS from unverified organizations), and ships
no scripts: only Markdown, JSON, a license and an icon. The top-level `skills/` folder keeps the
extra frontmatter that ClawHub reads.

The bundled MCP server is the ChatbotX Claude profile, `https://app.chatbotx.io/mcp/claude`: a
fixed set of ChatbotX tools for contacts, conversations, flows, sequences, broadcasts, pipelines,
and analytics, plus catalog tools when the server lists them, signed in with OAuth. Reads run without a prompt; every tool that changes data asks
first.

This plugin ships the MCP skill (`chatbotx-mcp`) only. The CLI skill (`chatbotx`) is not included
because it installs an npm package; the main README documents how to add it separately.

Install:

```
/plugin marketplace add ChatbotXIO/chatbotx-agent
/plugin install chatbotx@chatbotx-agent
```

## What this plugin runs, sends and fetches

Runs: nothing. The plugin runs no commands, installs no packages and starts no local process. It
contains Markdown skill text, JSON manifests, a license and an icon only.

Sends: workspace data goes only to `app.chatbotx.io`, through the one MCP server the plugin
declares, `https://app.chatbotx.io/mcp/claude`. Requests carry the tool calls you approve, and you
sign in with OAuth in the browser. No API key is stored, and the plugin contacts no other host.

Catalog tools: when the server lists them, `api_search` and `api_describe` read the server's own
operation catalog, not outside content. `api_read` reads workspace data. `api_write` and
`api_delete` change data on app.chatbotx.io only after you approve, are not offered to a read-only
token, and a delete runs only within your own permissions.

Fetches: nothing from other sources. The `get_guide` tool returns static guide text that is built
into the ChatbotX server; it is not content fetched from elsewhere, and the skills do not pull
instructions from any external URL.

See the [main README](https://github.com/ChatbotXIO/chatbotx-agent) for details.
