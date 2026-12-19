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

test("toBundledServerSkill swaps only the Setup and MCP alternative sections", () => {
  const input = "name: chatbotx-mcp\n\n## Setup\n\nclaude mcp add x\n\n## Workflow\n\nkeep\n\n## MCP alternative\n\nold\n";
  const out = toBundledServerSkill(input);
  assert.match(out, /already declares the ChatbotX MCP server/);
  assert.match(out, /## Workflow\n\nkeep/);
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
