// Builds the Claude plugin directory (plugins/chatbotx/skills) from the canonical skills/ tree.
//
// Each skill's Markdown body is copied as is, apart from the manual MCP setup sections (see
// toBundledServerSkill), so skills/ stays the only place to edit skills.
// The SKILL.md frontmatter keeps only name, description and license (claude.ai, Cowork and the
// plugin directory reject or refuse other keys); ClawHub-only keys stay in skills/. ClawHub listing files (skill-card.md) are left out.
//
// The CLI skill (chatbotx) is left out (EXCLUDED_SKILLS): it tells the agent to install the `chatbotx`
// npm package, which the plugin directory allows only for Verified organizations. It still ships
// from skills/ through ClawHub, OpenClaw and `npx skills add`.
//
// It also copies the root portable manifest (plugin.json, mcp.json) and LICENSE, so hosts that read
// .claude-plugin/marketplace.json as a portable plugin (Codex) still find the MCP server. The copied
// mcp.json points at the Claude profile (/mcp/claude), the endpoint .claude-plugin/plugin.json declares.
//
// The MCP skill is also rewritten to describe only the Claude connection (toClaudeConnectionSkill): no
// OpenAPI or spec-refresh wording, no search_tools/call_tool tools, no Connections row in the tool list. Each rewrite
// is an exact find/replace that throws when its source text is gone, so a reworded skills/ source
// fails the build instead of shipping the old wording.
//
// Usage: node scripts/claude-plugin/build.mjs          write the generated files
//        node scripts/claude-plugin/build.mjs --check  exit 1 if the output is out of date

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE_DIR = join(REPO_ROOT, "skills");
const PLUGIN_DIR = join(REPO_ROOT, "plugins", "chatbotx");
const OUTPUT_DIR = join(PLUGIN_DIR, "skills");
const COPIED_ROOT_FILES = ["plugin.json", "mcp.json", "LICENSE"];
const REQUIRED_FRONTMATTER_KEYS = ["name", "description"];
// https://code.claude.com/docs/en/skills.md: the portable SKILL.md frontmatter.
// Kept to the minimum the Claude plugin directory accepts from unverified organizations: it refuses
// `allowed-tools` beyond Read/Grep/Glob/LS, so that key (and the extras) stay in skills/ only.
export const PORTABLE_FRONTMATTER_KEYS = new Set(["name", "description", "license"]);
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;
const TOP_LEVEL_KEY = /^([A-Za-z][\w-]*):/;
// skill-card.md is ClawHub listing copy, not something the agent loads.
const EXCLUDED_FILES = new Set(["skill-card.md"]);
// Skill directories left out of the Claude plugin build (see the header comment).
export const EXCLUDED_SKILLS = new Set(["chatbotx"]);
export const CLAUDE_MCP_URL = "https://app.chatbotx.io/mcp/claude";

// The plugin declares the ChatbotX MCP server itself (plugins/chatbotx/.claude-plugin/plugin.json),
// so its skills must not tell anyone to add a server by hand: the directory review rejects text that
// points at an MCP server the plugin does not declare (a `claude mcp add` URL, a local stdio server).
const BUNDLED_SERVER_SECTIONS = new Map([
  [
    "Setup",
    [
      "## Setup",
      "",
      "This plugin already declares the ChatbotX MCP server, so there is nothing to add or install.",
      "On first use the client opens a browser:",
      "",
      "1. Sign in to ChatbotX.",
      "2. Pick the workspace on the consent screen. Only workspace owners and super admins can authorize.",
      "3. Every token acts on that one workspace. To switch workspaces, disconnect the server and connect again.",
      "",
      "If the tools are not connected yet, run `/mcp` in Claude Code and sign in to `chatbotx`.",
      "",
      "",
    ].join("\n"),
  ],
  [
    "MCP alternative",
    [
      "## MCP alternative",
      "",
      "The ChatbotX MCP tools bundled with this plugin expose the same workspace API as the CLI,",
      "signed in with OAuth in the browser, so no API key is needed. Prefer the CLI for bulk work,",
      "scripts, and pipelines.",
      "",
      "",
    ].join("\n"),
  ],
]);
const STDIO_LINE = /^- stdio .*(?:\n {2}.*)*\n?/gm;

const CLAUDE_CONNECTION_EDITS = [
  [
    "Tools are generated from the workspace's OpenAPI spec and filtered by the token's scopes.",
    "The tools you see are filtered by the token's scopes.",
  ],
  [
    `4. Use the default tools for common operations. For anything else, find the tool with
   \`search_tools\` (an English "action + resource" query) and run it with \`call_tool\`. The
   [Claude connection](#claude-connection) has no \`search_tools\` or \`call_tool\`; there, when no
   named tool fits and the \`api_*\` tools are listed, use \`api_search\`, \`api_describe\` and
   \`api_read\` / \`api_write\` / \`api_delete\` instead.
`,
    "4. Use a named tool when one fits; otherwise the `api_*` tools as in [Claude connection](#claude-connection).\n",
  ],
  ["- Every default tool above except the three Connections tools, plus `get_guide`.", "- The named tools above, plus `get_guide`."],
  [
    `- \`search_tools\` can find tools that are not in \`tools/list\`, but the API still returns \`403\` when
  the token is not authorized.
`,
    "",
  ],
  ["found through `search_tools` or `api_search`", "found through `api_search`"],
  ["only sees read-only default tools.", "only sees read-only tools."],
  ["- New API not visible: the server refreshes the OpenAPI spec every 5 minutes.\n", ""],
];

// Tools /mcp/claude does not expose; the source lists them in the Connections row.
const CONNECTIONS_TOOLS = ["connections_create", "connection_providers_list", "connect_sessions_get"];

// The category table of the "Default tools" section, without the Connections row.
function claudeToolsSection(markdown) {
  const heading = "## Default tools\n";
  const start = markdown.indexOf(heading);
  const end = markdown.indexOf("\n## ", start + 1);
  if (start < 0 || end < 0) throw new Error("skills/chatbotx-mcp/SKILL.md: the Default tools section was not found");
  const rows = markdown.slice(start, end).match(/^\| Category \| Tools \|\n(?:\|.*\n?)+/m)?.[0];
  if (!rows) throw new Error("skills/chatbotx-mcp/SKILL.md: the Default tools category table was not found");
  const allRows = rows.trimEnd().split("\n");
  const table = allRows.filter((row) => !row.startsWith("| Connections |")).join("\n");
  if (allRows.length - table.split("\n").length !== 1 || CONNECTIONS_TOOLS.some((tool) => table.includes(`\`${tool}\``))) {
    throw new Error("skills/chatbotx-mcp/SKILL.md: the Connections row of the Default tools table changed; update claudeToolsSection");
  }
  const section = [
    "## Tools on this connection",
    "",
    "| Tool | Description |",
    "|---|---|",
    "| `get_guide` | Read an operational guide for approvals, flows, inbox handover, contacts, or pipelines. |",
    "",
    table,
    "",
    "The `api_*` tools are added when the server lists them (see [Claude connection](#claude-connection)).",
    "",
  ].join("\n");
  return markdown.slice(0, start) + section + markdown.slice(end);
}

// Rewrites the MCP skill to describe only /mcp/claude. Throws when a source passage is missing.
function toClaudeConnectionSkill(markdown) {
  let out = claudeToolsSection(markdown);
  for (const [from, to] of CLAUDE_CONNECTION_EDITS) {
    if (!out.includes(from)) throw new Error(`skills/chatbotx-mcp/SKILL.md: passage to rewrite not found: ${from.slice(0, 60)}`);
    out = out.replace(from, () => to);
  }
  return out;
}

// Replaces the manual-setup sections of a skill body with the bundled-server wording.
// `Setup` is replaced only in the MCP skill: the CLI skill's Setup installs the `chatbotx` CLI.
export function toBundledServerSkill(markdown) {
  let out = markdown;
  const isMcpSkill = /^name: chatbotx-mcp$/m.test(markdown);
  for (const [heading, replacement] of BUNDLED_SERVER_SECTIONS) {
    if (heading === "Setup" && !isMcpSkill) continue;
    const section = new RegExp(`^## ${heading}\\r?\\n[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m");
    out = out.replace(section, () => replacement);
  }
  out = out.replace(STDIO_LINE, "");
  return isMcpSkill ? toClaudeConnectionSkill(out) : out;
}

// Returns the SKILL.md unchanged after checking it has the keys every host requires.
export function validateSkill(markdown, sourceLabel = "SKILL.md") {
  const match = markdown.match(FRONTMATTER);
  if (!match) {
    throw new Error(`${sourceLabel}: missing YAML frontmatter`);
  }
  const lines = match[1].split(/\r?\n/);
  for (const key of REQUIRED_FRONTMATTER_KEYS) {
    if (!lines.some((line) => line.startsWith(`${key}:`))) {
      throw new Error(`${sourceLabel}: frontmatter has no \`${key}:\``);
    }
  }
  return markdown;
}

// Drops every top-level frontmatter key outside PORTABLE_FRONTMATTER_KEYS, together with its
// indented or continuation lines. The body after the closing --- is untouched.
export function toPortableSkill(markdown, sourceLabel = "SKILL.md") {
  const match = validateSkill(markdown, sourceLabel).match(FRONTMATTER);
  const kept = [];
  let keepCurrent = false;
  for (const line of match[1].split(/\r?\n/)) {
    const key = line.match(TOP_LEVEL_KEY)?.[1];
    if (key) keepCurrent = PORTABLE_FRONTMATTER_KEYS.has(key);
    if (keepCurrent) kept.push(line);
  }
  return `---\n${kept.join("\n")}\n---\n${markdown.slice(match[0].length)}`;
}

function listMarkdownFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) return listMarkdownFiles(fullPath);
    if (!entry.name.endsWith(".md") || EXCLUDED_FILES.has(entry.name)) return [];
    return [fullPath];
  });
}

export function buildOutputs() {
  const outputs = new Map();
  for (const sourcePath of listMarkdownFiles(SOURCE_DIR)) {
    const relPath = relative(SOURCE_DIR, sourcePath);
    if (EXCLUDED_SKILLS.has(relPath.split(sep)[0])) continue;
    const content = readFileSync(sourcePath, "utf8");
    const isSkillFile = relPath.endsWith("SKILL.md");
    outputs.set(relPath, isSkillFile ? toBundledServerSkill(toPortableSkill(content, `skills/${relPath}`)) : content);
  }
  return outputs;
}

// Points every server of the copied mcp.json at the Claude profile endpoint.
export function toClaudeMcpConfig(json) {
  const config = JSON.parse(json);
  for (const server of Object.values(config.mcpServers ?? {})) server.url = CLAUDE_MCP_URL;
  return `${JSON.stringify(config, null, 2)}\n`;
}

export function buildRootCopies() {
  return new Map(
    COPIED_ROOT_FILES.map((name) => {
      const content = readFileSync(join(REPO_ROOT, name), "utf8");
      return [name, name === "mcp.json" ? toClaudeMcpConfig(content) : content];
    }),
  );
}

function readExistingOutputs() {
  if (!existsSync(OUTPUT_DIR)) return new Map();
  return new Map(
    listMarkdownFiles(OUTPUT_DIR).map((p) => [relative(OUTPUT_DIR, p), readFileSync(p, "utf8")]),
  );
}

function readExistingRootCopies() {
  return new Map(
    COPIED_ROOT_FILES.filter((name) => existsSync(join(PLUGIN_DIR, name))).map((name) => [
      name,
      readFileSync(join(PLUGIN_DIR, name), "utf8"),
    ]),
  );
}

function findDrift(expected, actual) {
  const paths = new Set([...expected.keys(), ...actual.keys()]);
  return [...paths].filter((p) => expected.get(p) !== actual.get(p)).sort();
}

function main() {
  const expected = buildOutputs();
  const rootCopies = buildRootCopies();
  if (process.argv.includes("--check")) {
    const drift = [
      ...findDrift(expected, readExistingOutputs()).map((p) => `skills/${p}`),
      ...findDrift(rootCopies, readExistingRootCopies()),
    ];
    if (drift.length > 0) {
      console.error("plugins/chatbotx is out of date with the repository root:");
      drift.forEach((p) => console.error(`  ${p}`));
      console.error("Run: npm run build:claude-plugin");
      process.exit(1);
    }
    return;
  }
  rmSync(OUTPUT_DIR, { recursive: true, force: true });
  for (const [relPath, content] of expected) {
    const outPath = join(OUTPUT_DIR, relPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, content, "utf8");
  }
  for (const [name, content] of rootCopies) {
    writeFileSync(join(PLUGIN_DIR, name), content, "utf8");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
