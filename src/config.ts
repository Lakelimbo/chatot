import fs from "node:fs";
import path from "node:path";
import * as v from "valibot";

import { VERSION } from "./version";
import { Logger } from "./lib/logger";

const CONFIG_PATH = process.env.CONFIG_PATH ?? path.join(process.cwd(), "chatot.config.json");

export const WIKI_TYPES = ["page", "file", "template", "module"] as const;
export type WikiType = (typeof WIKI_TYPES)[number];

const wikiSchema = v.strictObject({
  name: v.optional(v.string()),
  url: v.pipe(
    v.string(),
    v.url(),
    v.transform((url) => url.replace(/\/+$/, "")),
  ),
  // Custom link regex. When set, `prefix` is ignored.
  pattern: v.optional(v.pipe(v.string(), v.minLength(1))),
  // Link prefix(es) used when `pattern` is omitted. Assumes [[prefix:Title]].
  // Accepts one prefix or a list: "w" or ["w", "wp", "wikipedia"].
  // An empty prefix means the plain [[Title]] form.
  prefix: v.optional(v.union([v.string(), v.array(v.string())]), ""),
  // Namespace prepended to the captured title,
  // e.g. "Template:" for {{typeIcon}} or "Module:" for {{Module:kanban}}.
  titlePrefix: v.optional(v.string(), ""),
  // Empty means "allow every namespace". "" or "main" means the main namespace.
  onlyNamespaces: v.optional(v.array(v.string()), []),
  type: v.optional(v.picklist(WIKI_TYPES), "page"),
  // Interwiki wikis are optional and gated by wikiLinks.enableInterwiki.
  interwiki: v.optional(v.boolean(), false),
});

const wikiLinkSchema = v.strictObject({
  enable: v.optional(v.boolean(), true),
  pageLinks: v.optional(v.boolean(), true),
  templateLinks: v.optional(v.boolean(), true),
  moduleLinks: v.optional(v.boolean(), false),
  enableInterwiki: v.optional(v.boolean(), true),
  showEmbed: v.optional(v.boolean(), true),
  multipleLinks: v.optional(
    v.picklist(["list", "separate-messages", "first-one-only"] as const),
    "list",
  ),
  replyPing: v.optional(v.boolean(), false),
});

const slashCommandsSchema = v.strictObject({
  enable: v.optional(v.boolean(), true),
  pageLinks: v.optional(v.boolean(), true),
  templateLinks: v.optional(v.boolean(), true),
  moduleLinks: v.optional(v.boolean(), false),
  specialPageLinks: v.optional(v.boolean(), false),
  revid: v.optional(v.boolean(), true),
  diff: v.optional(v.boolean(), true),
});

const ignoreSchema = v.strictObject({
  everything: v.optional(v.boolean(), false),
  channels: v.optional(v.array(v.string()), []),
  users: v.optional(v.array(v.string()), []),
});

const configSchema = v.strictObject({
  $schema: v.optional(v.string()),
  wiki: v.pipe(
    v.array(wikiSchema),
    v.minLength(1),
    v.check(
      (wikis) => !wikis[0]?.interwiki,
      "The first wiki must be the main wiki (interwiki: false)",
    ),
  ),
  wikiLinks: v.optional(wikiLinkSchema, {}),
  slashCommands: v.optional(slashCommandsSchema, {}),
  ignore: v.optional(ignoreSchema, {}),
  userAgent: v.optional(v.string(), `ChatotBot/${VERSION} (gabriel@lakelimbo.xyz)`),
});

export type Config = v.InferOutput<typeof configSchema>;
export type Wiki = Config["wiki"][number];

/**
 * Builds the implicit `[[prefix:Title]]` pattern used when a wiki has no
 * custom `pattern`. Prefixes are matched literally; an empty prefix produces
 * the plain `[[Title]]` form.
 */
export function buildPatternFromPrefix(prefix: string | string[]): string {
  const prefixes = (Array.isArray(prefix) ? prefix : [prefix])
    .map((value) => value.trim().replace(/:+$/, ""))
    .filter(Boolean);

  if (prefixes.length === 0) {
    return String.raw`\[\[(.*?)\]\]`;
  }

  const alternatives = prefixes
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

  return String.raw`\[\[(?:${alternatives})\s*:\s*(.*?)\]\]`;
}

/**
 * This function accepts a plain regex source or a literal.
 * The `g` flag is always forced because the message scanner
 * uses `String.prototype.matchAll`.
 */
export function compilePattern(source: string, extraFlags: string = ""): RegExp {
  const literal = /^\/(.+)\/([dgimsuvy]*)$/s.exec(source);
  const body = literal ? literal[1] : source;
  const flags = new Set((literal ? literal[2] : "") + extraFlags + "g");

  try {
    return new RegExp(body, [...flags].join(""));
  } catch (err) {
    throw new Error(`Invalid pattern: "${source}": ${(err as Error).message}`, {
      cause: err,
    });
  }
}

function loadConfig(): Config {
  let raw: unknown;

  try {
    raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      Logger.Error(
        `No config at ${CONFIG_PATH}. Copy chatot.config.example.json to chatot.config.json.`,
      );
    } else {
      Logger.Error(`Could not read config at ${CONFIG_PATH}: ${String(err)}`);
    }

    process.exit(1);
  }

  let parsed: Config;
  try {
    parsed = v.parse(configSchema, raw);
  } catch (err) {
    if (v.isValiError(err)) {
      Logger.Error(`Invalid config at ${CONFIG_PATH}:\n${v.summarize(err.issues)}`);
    } else {
      Logger.Error(err);
    }

    process.exit(1);
  }

  // fail at boot instead of first match (may happen)
  for (const [index, wiki] of parsed.wiki.entries()) {
    const hasPrefix = Array.isArray(wiki.prefix)
      ? wiki.prefix.some((value) => value.trim() !== "")
      : wiki.prefix.trim() !== "";

    if (wiki.pattern !== undefined && hasPrefix) {
      Logger.Warn(
        `config.wiki[${index}] sets both "pattern" and "prefix"; "prefix" will be ignored.`,
      );
    }

    const source = wiki.pattern ?? buildPatternFromPrefix(wiki.prefix);

    try {
      compilePattern(source);
    } catch (err) {
      Logger.Error(`config.wiki[${index}].pattern: ${(err as Error).message}`);
      process.exit(1);
    }
  }

  return parsed;
}

export const config = loadConfig();

/**
 * The first wiki is the main one: it is used by slash commands and by
 * code that does not target a specific wiki.
 */
export function getMainWiki(): Wiki {
  return config.wiki[0];
}

const SLASH_TOGGLES = {
  revid: "revid",
  diff: "diff",
  page: "pageLinks",
  template: "templateLinks",
  module: "moduleLinks",
  special: "specialPageLinks",
} as const satisfies Record<string, keyof Config["slashCommands"]>;

export function isSlashCommandEnabled(name: string): boolean {
  const cfg = config.slashCommands;
  if (!cfg.enable) {
    return false;
  }

  const toggle = SLASH_TOGGLES[name as keyof typeof SLASH_TOGGLES];
  return toggle ? cfg[toggle] : true;
}
