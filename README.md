# WHTBA Bot

A self-hosted Discord bot for social media previews, like/dislike reactions and message statistics. All data is kept in a local SQLite database.

## Features

### Link conversion

Links to social media posts and videos are answered with a link that Discord previews properly, and the original preview is hidden. Tracking parameters are removed.

| Platform | Converted to |
|---|---|
| X / Twitter | fxtwitter.com |
| Reddit | vxreddit.com |
| TikTok | tnktok.com |
| Instagram | eeinstagram.com |
| Bluesky | bskye.app |
| Twitch clips | fxtwitch.seria.moe |
| Facebook | facebed.seria.moe |
| YouTube Shorts | YouTube player |
| Vimeo, Streamable, Dailymotion | original link |

### Message link previews

A link to a message in the server gets a quote-style preview: author, text, first image and time. Only messages the poster can read are previewed.

### Emoji reactions

Media posts get configurable like/dislike reactions, in all channels or only in selected ones. Reaction counts are saved.

### Banned reactions

Emojis banned with `/ban-reaction` are removed as soon as someone reacts with them, anywhere in the server.

### Message statistics

Every message in text channels, threads, forum posts and voice chats is counted. Members can see charts, rankings and the busiest days. A one-time history scan adds the messages sent before the bot was installed.

## Commands

| Command | Who | What it does |
|---|---|---|
| `/embed preview` | Manage Server | Turn link conversion and message link previews on/off, choose channels |
| `/embed moderation` | Manage Server | Make a channel media-only (text-only messages are deleted) |
| `/embed show` | Manage Server | Show the current settings |
| `/reaction server` | Manage Server | Set the like/dislike emojis and reaction rules |
| `/reaction channel` | Manage Server | Reaction rule for one channel |
| `/reaction channels` | Manage Server | Pick the channels that get reactions |
| `/reaction show` | Manage Server | Show the current settings |
| `/ban-reaction add` / `remove` | Manage Server | Ban or unban reaction emojis (several at once) |
| `/ban-reaction list` / `clear` | Manage Server | Show or remove all banned reactions |
| `/stats server` | Everyone | Message chart for the server or a channel |
| `/stats user` | Everyone | A member's chart, total and rank |
| `/stats leaderboard` | Everyone | Who sent how many messages |
| `/stats channels` | Everyone | Channels by message count |
| `/stats top-days` | Everyone | Busiest days since the server was created |
| `/stats sync` | Manage Server | Start, stop or check the history scan |
| `/ping` | Everyone | Bot latency |

`/stats` options: `interval` (daily, weekly, monthly, yearly), `range` (today … all time), `from` / `to` (e.g. `2024-03-15`, `03.2024`, `2024`), `channel`, `page`, `include-bots` and `private`.

## Setup

Requirements: Node.js 20 or 22, a Discord bot token, and **Message Content Intent** enabled in the Developer Portal.

```bash
git clone https://github.com/stdoggo/whtba-bot.git
```
```bash
cd whtba-bot && npm ci
```

Copy `.env.example` to `.env` and fill in `DISCORD_BOT_TOKEN`, `DISCORD_APPLICATION_ID` and `DISCORD_GUILD_ID`. Optional: `STATS_TIMEZONE` (default `Europe/Istanbul`).

```bash
npx prisma generate && npm run db:setup
```
```bash
npm run updatecommands
```
```bash
npm start
```

Then run `/stats sync action:Başlat` once to count the existing message history.

**Bot permissions:** View Channels, Read Message History, Send Messages, Embed Links, Attach Files, Add Reactions, Manage Messages.

## Backup

Stop the bot (Ctrl+C) and copy `prisma/whtba.db`. If `whtba.db-wal` is next to it, copy that too.

## License

GPL-3.0-only. See `LICENSE`.
