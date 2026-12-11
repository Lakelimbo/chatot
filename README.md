# Chatot - Discord bot for wikis

_Chatot_ is a semi-successor to the old WikiBuddyOperator Discord bot, allowing Discord server members to more easily link wiki pages on messages.

The bot was originally developed for [Bulbapedia](https://bulbapedia.bulbagarden.net), but now it supports any [MediaWiki](https://mediawiki.org) installation with access to its [REST API](https://www.mediawiki.org/wiki/API:REST_API).

Check how to use Chatot on the [GitHub wiki](https://github.com/Lakelimbo/chatot/wiki).

## Development

Requirements:

- Node.js >= v26
- pnpm >= 12

### Running

```sh
# development
pnpm dev

# build
pnpm build

# start in production
pnpm start

# formatting
pnpm format
```

> [!NOTE]
> For development or debugging purposes, set `IS_DEVELOPMENT` to `true` in your environment variable (or a .env file) to enable Debug-level logs.

## Credits

- Hero of Lylat
- KenderCharmeleon
- Originally based on [dan5py's template](https://github.com/dan5py/discordjs-template-ts)
