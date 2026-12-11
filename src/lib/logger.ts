import { env } from "@/env"
import chalk, { type ChalkInstance } from "chalk"

/**
 * A basic logger for the console, so we can track usage
 * (especially when debbuging)
 */
export class Logger {
  private static log(
    level: string,
    color: ChalkInstance,
    ...messages: unknown[]
  ): void {
    const padded = `[${level}]`.padEnd(7, " ")
    console.log(color(padded), this.getTimeStamp(), messages.join(" "))
  }

  private static getTimeStamp() {
    const date = new Date().toISOString()

    return chalk.gray(`[${date}]`)
  }

  public static Log(...messages: unknown[]) {
    this.log("LOG", chalk.green, messages)
  }

  public static Info(...messages: unknown[]) {
    this.log("INFO", chalk.blue, messages)
  }

  public static Error(...messages: unknown[]) {
    this.log("ERROR", chalk.red, messages)
  }

  public static Warn(...messages: unknown[]) {
    this.log("WARN", chalk.yellow, messages)
  }

  public static Debug(...messages: unknown[]) {
    if (env.IS_DEVELOPMENT === false) {
      return
    }

    this.log("DEBUG", chalk.magenta, messages)
  }
}
