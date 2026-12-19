import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PORTABLE_FRONTMATTER_KEYS,
  buildOutputs,
  buildRootCopies,
  toClaudeMcpConfig,
  toBundledServerSkill,
  toPortableSkill,
  validateSkill,
} from "../build.mjs";

const SKILLS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "skills");

test("keeps the full frontmatter, including allowed-tools and metadata", () => {
  const input = [
    "---",
    "name: demo",
    'description: "Does things"',
    "allowed-tools: Bash(demo:*)",
    "version: 1.0.0",
    "metadata:",
    "  openclaw:",
    "    primaryEnv: X",
    "---",
    "# Body",
    "",
  ].join("\n");

  assert.equal(validateSkill(input), input);
});

test("throws when frontmatter is missing", () => {
  assert.throws(() => validateSkill("# No frontmatter\n"), /missing YAML frontmatter/);
});

test("throws when description is missing", () => {
  assert.throws(() => validateSkill("---\nname: demo\n---\nbody\n"), /description/);
});

test("the plugin copy keeps only name/description/license and the body", () => {
  const input = [
    "---",
    "name: demo",
    'description: "Does things"',
    "allowed-tools: Bash(demo:*)",
    "compatibility: needs a shell",
    "version: 1.0.0",
    "homepage: https://example.com",
    'emoji: "🤖"',
    "metadata:",
    "  openclaw:",
    "    primaryEnv: X",
    "---",
    "# Body",
    "version: not frontmatter",
    "",
  ].join("\n");

  assert.equal(
    toPortableSkill(input),
    [
      "---",
      "name: demo",
      'description: "Does things"',
      "---",
      "# Body",
      "version: not frontmatter",
      "",
    ].join("\n"),
  );
});

test("every generated file is its source in skills/ with portable frontmatter", () => {
  const outputs = buildOutputs();

  assert.ok([...outputs.keys()].filter((p) => p.endsWith("SKILL.md")).length >= 1);
  for (const [path, content] of outputs) {
    const source = readFileSync(join(SKILLS_DIR, path), "utf8");
    const expected = path.endsWith("SKILL.md")
      ? toBundledServerSkill(toPortableSkill(source))
      : source;
    assert.equal(content, expected, path);
  }
});

test("every generated SKILL.md uses only portable top-level frontmatter keys", () => {
  for (const [path, content] of buildOutputs()) {
    if (!path.endsWith("SKILL.md")) continue;
    const frontmatter = content.match(/^---\n([\s\S]*?)\n---\n/)[1];
    for (const line of frontmatter.split("\n")) {
      const key = line.match(/^([A-Za-z][\w-]*):/)?.[1];
      if (key) assert.ok(PORTABLE_FRONTMATTER_KEYS.has(key), `${path}: ${key}`);
    }
  }
});

test("skill-card.md is not shipped", () => {
  const paths = [...buildOutputs().keys()];
  assert.ok(!paths.some((p) => p.endsWith("skill-card.md")));
});

test("plugin skills never tell the user to add an MCP server by hand", () => {
  for (const [path, content] of buildOutputs()) {
    assert.doesNotMatch(content, /claude mcp add|"command":\s*"npx"|mcp\/messages|mcp\/sse|stdio/i, path);
  }
});

const mcpSource = readFileSync(join(SKILLS_DIR, "chatbotx-mcp", "SKILL.md"), "utf8");
const builtMcp = () => buildOutputs().get("chatbotx-mcp/SKILL.md");

test("toBundledServerSkill swaps only the Setup and MCP alternative sections", () => {
  const input = `${mcpSource}\n## MCP alternative\n\nold\n`;
  const out = toBundledServerSkill(input);
  assert.match(out, /already declares the ChatbotX MCP server/);
  assert.match(out, /## Workflow\n\n1\. /);
  assert.doesNotMatch(out, /claude mcp add|\nold/);
});

test("the CLI skill is not shipped, only chatbotx-mcp", () => {
  const paths = [...buildOutputs().keys()];
  assert.ok(paths.length > 0);
  for (const p of paths) assert.match(p, /^chatbotx-mcp[\\/]/, p);
  assert.ok(!paths.some((p) => /^chatbotx[\\/]/.test(p)));
});

test("the copied mcp.json names only the Claude profile endpoint", () => {
  const text = buildRootCopies().get("mcp.json");
  assert.match(text, /\/mcp\/claude"/);
  assert.doesNotMatch(text, /mcp\/messages|mcp\/sse/);
  const servers = Object.values(JSON.parse(text).mcpServers);
  assert.ok(servers.length > 0);
  for (const server of servers) assert.equal(server.url, "https://app.chatbotx.io/mcp/claude");
  assert.ok(text.endsWith("}\n"));
});

test("toClaudeMcpConfig rewrites each server url and keeps the other keys", () => {
  const input = '{\n  "mcpServers": {\n    "a": { "type": "x", "url": "https://h/mcp/messages" }\n  }\n}\n';
  const out = JSON.parse(toClaudeMcpConfig(input));
  assert.deepEqual(out.mcpServers.a, { type: "x", url: "https://app.chatbotx.io/mcp/claude" });
});

test("nothing shipped in plugins/chatbotx runs a package or names an undeclared endpoint", () => {
  const pluginDir = join(SKILLS_DIR, "..", "plugins", "chatbotx");
  const claudeManifest = readFileSync(join(pluginDir, ".claude-plugin", "plugin.json"), "utf8");
  const shipped = new Map([
    ...[...buildOutputs()].map(([p, c]) => [`skills/${p}`, c]),
    ...buildRootCopies(),
    ["README.md", readFileSync(join(pluginDir, "README.md"), "utf8")],
    [".claude-plugin/plugin.json", claudeManifest],
  ]);
  for (const [path, content] of shipped) {
    assert.doesNotMatch(content, /npm (install|i )|npx |pnpm dlx|bunx|uvx/, path);
    assert.doesNotMatch(content, /mcp\/messages|mcp\/sse/, path);
    assert.doesNotMatch(content, /allow claude to delete|delete setting|deletes allowed/i, path);
  }
  const declared = JSON.parse(claudeManifest).mcpServers.chatbotx.url;
  const copied = JSON.parse(buildRootCopies().get("mcp.json")).mcpServers.chatbotx.url;
  assert.equal(copied, declared);
});

test("the Claude connection keeps a fallback when no api_* tool is listed", () => {
  const skill = buildOutputs().get("chatbotx-mcp/SKILL.md");
  assert.match(skill, /No `search_tools` or `call_tool`/);
  assert.match(skill, /no listed `api_\*` tool can run the operation[\s\S]*?the tool for its kind is not listed[\s\S]*?`api_search` finds nothing\), the operation is\s+not available on this connection/);
});

test("the built MCP skill names search_tools and call_tool only where it says the connection has neither", () => {
  const lines = builtMcp().split("\n").filter((line) => /search_tools|call_tool/.test(line));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^- No `search_tools` or `call_tool`\./);
  assert.match(builtMcp(), /^4\. Use a named tool when one fits; otherwise the `api_\*` tools/m);
});

test("the built MCP skill has no OpenAPI or spec-refresh wording", () => {
  assert.doesNotMatch(builtMcp(), /openapi|refreshes/i);
});

test("the built MCP tool list matches /mcp/claude", () => {
  const skill = builtMcp();
  assert.match(skill, /^## Tools on this connection$/m);
  assert.doesNotMatch(skill, /^## Default tools$/m);
  assert.match(skill, /^\| `get_guide` \|/m);
  assert.doesNotMatch(skill, /^\| Connections \||^\| `?(?:connections_create|connection_providers_list|connect_sessions_get)/m);
  assert.match(skill, /^\| Contacts \| `contacts_create`/m);
  assert.match(skill, /`api_\*` tools are added when the server lists them/);
  assert.match(skill, /^- The named tools above, plus `get_guide`\.$/m);
  for (const [, anchor] of skill.matchAll(/\]\(#([\w-]+)\)/g)) {
    const headings = [...skill.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w ]/g, "").replace(/ /g, "-"));
    assert.ok(headings.includes(anchor), `#${anchor} has no heading`);
  }
});

test("every tool the built MCP skill names in its tables exists in the source skill", () => {
  const tools = [...builtMcp().matchAll(/^\|[^\n]*$/gm)].flatMap((row) => [...row[0].matchAll(/`([a-z][a-z_]*_[a-z_]+)`/g)].map((m) => m[1]));
  assert.ok(tools.length > 20);
  for (const tool of tools) assert.ok(mcpSource.includes(`\`${tool}\``), tool);
});

test("toBundledServerSkill throws when a rewritten MCP passage is missing", () => {
  assert.throws(() => toBundledServerSkill(mcpSource.replace("filtered by the token's scopes", "filtered by scopes")), /passage to rewrite not found: Tools are generated/);
  assert.throws(() => toBundledServerSkill(mcpSource.replace("## Default tools", "## Tools")), /Default tools section/);
  assert.throws(() => toBundledServerSkill(mcpSource.replace("refreshes the OpenAPI spec", "reloads the spec")), /passage to rewrite not found: - New API not visible/);
});

test("the shared skills/chatbotx-mcp source still documents search_tools", () => {
  assert.ok((mcpSource.match(/search_tools/g) ?? []).length >= 5);
});

test("toBundledServerSkill throws when the Connections row of the tool table changes", () => {
  assert.throws(() => toBundledServerSkill(mcpSource.replace("| Connections |", "| Channel connections |")), /Connections row/);
  const moved = mcpSource.replace(", `connect_sessions_get` |", " |").replace("| Conversations | `conversations_list`", "| Conversations | `connect_sessions_get`, `conversations_list`");
  assert.notEqual(moved, mcpSource);
  assert.throws(() => toBundledServerSkill(moved), /Connections row/);
});

test("toBundledServerSkill takes the category table from the Default tools section only", () => {
  const start = mcpSource.indexOf("| Category | Tools |");
  const end = mcpSource.indexOf("\n\n", start);
  const table = mcpSource.slice(start, end + 1);
  const moved = mcpSource.replace(table, "").replace("## Discovery tools", `${table}\n## Discovery tools`);
  assert.notEqual(moved, mcpSource);
  assert.throws(() => toBundledServerSkill(moved), /category table was not found/);
});
