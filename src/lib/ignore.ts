import { config } from "@/config"
import type { Message } from "discord.js"

export function isIgnoredUser(userId: string): boolean {
  return config.ignore.everything || config.ignore.users.includes(userId)
}

export function isIgnoredChannel(
  channelId: string,
  parentId?: string | null
): boolean {
  if (config.ignore.everything) {
    return true
  }

  const ignored = config.ignore.channels
  return (
    ignored.includes(channelId) || (!!parentId && ignored.includes(parentId))
  )
}

export function isIgnoredMessage(message: Message): boolean {
  if (config.ignore.everything) {
    return true
  }

  const channel = message.channel
  const parentId = channel.isThread() ? channel.parentId : null

  return (
    isIgnoredUser(message.author.id) || isIgnoredChannel(channel.id, parentId)
  )
}
