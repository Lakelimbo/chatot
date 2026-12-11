import { config } from "@/config"
import { Message } from "discord.js"

import { MessageLink } from "@/lib/fetch/wiki-links"
import { isIgnoredMessage } from "@/lib/ignore"
import { Logger } from "@/lib/logger"

export default async (message: Message) => {
  if (message.author.bot) return
  if (!config.wikiLinks.enable) return
  if (isIgnoredMessage(message)) return
  if (message.content.length === 0) return

  try {
    const wikiHandler = new MessageLink(message)
    await wikiHandler.process()
  } catch (err) {
    Logger.Error(`Error in MessageCreate: ${err}`)
  }
}
