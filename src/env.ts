import dotenv from "dotenv"
import * as v from "valibot"

import { Logger } from "./lib/logger"

dotenv.config()

const envSchema = v.object({
  DISCORD_BOT_TOKEN: v.string(),
  DISCORD_APP_ID: v.string(),
  IS_DEVELOPMENT: v.pipe(
    v.string(),
    v.transform((x) => {
      const lower = x.toLowerCase()
      if (lower === "true" || lower === "1") {
        return true
      }

      return false
    })
  ),
  GUILD_ID: v.optional(v.string()),
  CONFIG_PATH: v.optional(v.string()),
  NODE_ENV: v.string(),
})

function parseEnv(schema: EnvSchema) {
  try {
    return v.parse(schema, process.env)
  } catch (err) {
    if (!v.isValiError(err)) {
      Logger.Error(err)
      process.exit(1)
    }

    console.error("Invalid environment variables:", v.flatten(err.issues))
    process.exit(1)
  }
}

export const env = parseEnv(envSchema)
export type EnvSchema = v.ObjectSchema<typeof envSchema.entries, undefined>
