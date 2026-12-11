import {
  buildPatternFromPrefix,
  compilePattern,
  config,
  type Config,
  type Wiki,
  type WikiType,
} from "@/config"
import { Message, MessageFlags } from "discord.js"

import { Logger } from "../logger"
import { WikiFetch } from "./wiki"

type LinkHandler = {
  name: string
  pattern: RegExp
  url: string
  titlePrefix: string
  onlyNamespaces: string[]
  type: WikiType
  interwiki: boolean
  notFoundMessage: string
  resultsMessage: string
}

type Candidate = {
  handler: LinkHandler
  handlerIndex: number
  match: RegExpExecArray
  start: number
  end: number
  title: string
}

const TYPE_MESSAGES: Record<WikiType, { notFound: string; results: string }> = {
  page: { notFound: "articles", results: "Pages" },
  file: { notFound: "files", results: "Files" },
  template: { notFound: "templates", results: "Templates" },
  module: { notFound: "Lua modules", results: "Lua modules" },
}

/**
 * Turns [[Foo|bar]], [[Foo#Section]] and [[Foo_bar]] into "Foo".
 *
 */
function normalizeTitle(raw: string): string {
  return raw.split("|")[0].split("#")[0].trim().replace(/_/g, " ")
}

function normalizeNamespace(namespace: string): string {
  const value = namespace.trim().toLowerCase()
  return value === "main" || value === "(main)" ? "" : value
}

function namespaceOf(match: RegExpMatchArray, handler: LinkHandler): string {
  const title = normalizeTitle(match[1])
  const colon = title.indexOf(":")
  if (colon !== -1) {
    return title.slice(0, colon).trim().toLowerCase()
  }

  const titleNamespace = handler.titlePrefix.split(":")[0]
  if (titleNamespace) {
    return titleNamespace.trim().toLowerCase()
  }

  // prefix-based patterns consume the namespace, so recover it from the
  // matched text instead (e.g. [[File:Foo]] matched by prefix "File").
  const matchedPrefix = /^\[\[([^:\]]+?)\s*:/.exec(match[0])
  return matchedPrefix ? matchedPrefix[1].trim().toLowerCase() : ""
}

function applyTitlePrefix(raw: string, titlePrefix: string): string {
  const title = normalizeTitle(raw)
  const normalizedPrefix = titlePrefix.trim()

  if (!normalizedPrefix) {
    return title
  }

  if (title.toLowerCase().startsWith(normalizedPrefix.toLowerCase())) {
    return title
  }

  return `${normalizedPrefix}${title}`
}

function isNamespaceAllowed(
  match: RegExpMatchArray,
  handler: LinkHandler
): boolean {
  if (handler.onlyNamespaces.length === 0) {
    return true
  }

  const namespace = namespaceOf(match, handler)
  return handler.onlyNamespaces.some(
    (allowed) => normalizeNamespace(allowed) === namespace
  )
}

function isWikiEnabled(wiki: Wiki, cfg: Config["wikiLinks"]): boolean {
  if (wiki.interwiki) {
    return cfg.enableInterwiki
  }

  switch (wiki.type) {
    case "template":
      return cfg.templateLinks
    case "module":
      return cfg.moduleLinks
    default:
      return cfg.pageLinks
  }
}

export class MessageLink {
  private message: Message
  private cfg: Config["wikiLinks"]
  private linkHandlers: LinkHandler[] = []
  private fetchers = new Map<string, WikiFetch>()

  constructor(
    message: Message,
    cfg: Config["wikiLinks"] = config.wikiLinks,
    wikis: Wiki[] = config.wiki
  ) {
    this.message = message
    this.cfg = cfg

    if (!cfg.enable) return

    for (const wiki of wikis) {
      if (!isWikiEnabled(wiki, cfg)) continue
      this.linkHandlers.push(this.buildHandler(wiki))
    }
  }

  private buildHandler(wiki: Wiki): LinkHandler {
    const name = wiki.name ?? new URL(wiki.url).hostname
    const messages = TYPE_MESSAGES[wiki.type]
    const generated = wiki.pattern === undefined
    const pattern = wiki.pattern ?? buildPatternFromPrefix(wiki.prefix)

    return {
      name,
      // prefix-based patterns are literal and case-insensitive; interwiki
      // prefixes are case-insensitive on MediaWiki as well.
      pattern: compilePattern(pattern, generated || wiki.interwiki ? "i" : ""),
      url: wiki.url,
      titlePrefix: wiki.titlePrefix,
      onlyNamespaces: wiki.onlyNamespaces,
      type: wiki.type,
      interwiki: wiki.interwiki,
      notFoundMessage: `🤔 Could not find any matching ${messages.notFound} on ${name}`,
      resultsMessage: `${messages.results} found in your message:`,
    }
  }

  private getFetcher(url: string): WikiFetch {
    let fetcher = this.fetchers.get(url)
    if (!fetcher) {
      fetcher = new WikiFetch(url)
      this.fetchers.set(url, fetcher)
    }

    return fetcher
  }

  async process(): Promise<void> {
    const content = this.stripCodeBlocks(this.message.content)

    // every wiki has its own pattern. When two patterns match the same
    // span, prefer the one that captures less text: a pattern that eats
    // a prefix ("File:", "w:") leaves a shorter capture, so [[File:Foo]]
    // goes to the file wiki and [[w:Foo]] goes to the interwiki wiki.
    const winners = new Map<string, Candidate>()

    this.linkHandlers.forEach((handler, handlerIndex) => {
      for (const match of content.matchAll(handler.pattern)) {
        if (!isNamespaceAllowed(match, handler)) continue

        const start = match.index
        const end = start + match[0].length
        const span = `${start}:${end}`
        const candidate: Candidate = {
          handler,
          handlerIndex,
          match,
          start,
          end,
          title: normalizeTitle(match[1]),
        }

        const current = winners.get(span)
        if (
          !current ||
          candidate.title.length < current.title.length ||
          (candidate.title.length === current.title.length &&
            handlerIndex < current.handlerIndex)
        ) {
          winners.set(span, candidate)
        }
      }
    })

    const byHandler = new Map<LinkHandler, Candidate[]>()
    for (const candidate of winners.values()) {
      const list = byHandler.get(candidate.handler)
      if (list) {
        list.push(candidate)
      } else {
        byHandler.set(candidate.handler, [candidate])
      }
    }

    for (const handler of this.linkHandlers) {
      const candidates = byHandler.get(handler)
      if (!candidates?.length) continue

      candidates.sort((a, b) => a.start - b.start)

      const unique = new Map<string, Candidate>()
      for (const candidate of candidates) {
        const key = applyTitlePrefix(
          candidate.match[1],
          handler.titlePrefix
        ).toLowerCase()
        if (!unique.has(key)) {
          unique.set(key, candidate)
        }
      }

      const matches = [...unique.values()].map((candidate) => candidate.match)
      Logger.Debug(`Found ${matches.length} links for ${handler.name}`)
      await this.handle(matches, handler)
    }
  }

  private async handle(
    matches: RegExpMatchArray[],
    handler: LinkHandler
  ): Promise<void> {
    const results = handler.interwiki
      ? matches.map((match) => {
          const title = applyTitlePrefix(match[1], handler.titlePrefix)

          return {
            title,
            url: `${handler.url}/wiki/${encodeURIComponent(title)}`,
          }
        })
      : await this.searchResults(matches, handler)

    if (results.length === 0) {
      await this.reply(handler.notFoundMessage)
      return
    }

    switch (this.cfg.multipleLinks) {
      case "first-one-only": {
        await this.reply(this.format(results[0]))
        return
      }
      case "separate-messages": {
        for (const [index, result] of results.entries()) {
          await this.reply(
            this.format(result),
            this.cfg.replyPing && index === 0
          )
        }

        return
      }
    }

    if (results.length === 1) {
      await this.reply(this.format(results[0]))
      return
    }

    const linkList = results
      .map((result) => `- ${this.format(result, true)}`)
      .join("\n")
    await this.reply(`${handler.resultsMessage}\n${linkList}`)
  }

  private async searchResults(
    matches: RegExpMatchArray[],
    handler: LinkHandler
  ): Promise<{ title: string; url: string }[]> {
    const results: { title: string; url: string }[] = []
    const fetcher = this.getFetcher(handler.url)

    for (const match of matches) {
      const query = applyTitlePrefix(match[1], handler.titlePrefix)

      try {
        const response = await fetcher.searchPages(query, 1)

        if (!response?.length) {
          continue
        }

        for (const result of response) {
          results.push({
            title: result.title,
            url: `${handler.url}/wiki/${result.key}`,
          })
        }
      } catch (err) {
        Logger.Error(`Failed to search "${query}" on ${handler.name}: ${err}`)
      }
    }

    return results
  }

  private async reply(
    content: string,
    ping = this.cfg.replyPing
  ): Promise<void> {
    await this.message.reply({
      content,
      allowedMentions: { repliedUser: ping },
      flags: this.cfg.showEmbed ? undefined : MessageFlags.SuppressEmbeds,
    })
  }

  private format(
    result: { title: string; url: string },
    forceNoEmbed?: boolean
  ): string {
    if (this.cfg.showEmbed && !forceNoEmbed) {
      return `[${result.title}](${result.url})`
    }

    return `[${result.title}](<${result.url}>)`
  }

  private stripCodeBlocks(content: string): string {
    return content.replace(/```[\s\S]*?```/g, "").replace(/`.*?`/g, "")
  }
}
