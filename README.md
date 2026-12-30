# WHTBA Bot

A self-hosted Discord bot for social media post cards, like/dislike reactions and message statistics. All data is kept in a local SQLite database.

## Features

### Post cards

Links to social media posts are answered with a card: author, text, playable video or all pictures, counts, time and a link to the post. Quoted posts are included, and the original preview is hidden. Up to three links per message are converted.

If a post cannot be read, the bot sends a converted link that Discord previews instead. Tracking parameters are removed from converted links.

| Platform | Shown as | Fallback link |
|---|---|---|
| X / Twitter | Card | fxtwitter.com |
| Reddit | Card | vxreddit.com |
| TikTok | Card | tnktok.com |
| Instagram | Card | zzinstagram.com |
| Threads | Card | fixthreads.seria.moe |
| Bluesky | Card | bskye.app |
| Facebook posts (also in public groups) and videos | Card | facebed.seria.moe |
| Tumblr | Card | tpmblr.com |
| Pixiv | Card | phixiv.net |
| Twitch clips | Card | fxtwitch.seria.moe |
| YouTube community posts | Card | original link |
| YouTube Shorts | Link | YouTube player |
| Vimeo, Streamable, Dailymotion | Link | original link |

- X posts in languages other than Turkish and English are shown in English ("Translated from …" in the last line), and Community Notes are shown below the post. X GIFs play as real GIFs.
- Adult X, Bluesky and Pixiv media is hidden behind a spoiler outside age-restricted channels.
- The small icons on the cards are uploaded to the bot's own application on first start; they do not use the server's emoji slots.
- Post data comes from the sites themselves and from the third-party services above, so some details can be missing.

### Message link previews

A link to a message in the server gets a quote-style preview: author, text, first image and time. Only messages the poster can read are previewed.

### Emoji reactions

Media posts get configurable like/dislike reactions, in all channels or only in selected ones. The bot's own cards can get them too. Reaction counts are saved.

### Banned reactions

Emojis banned with `/ban-reaction` are removed as soon as someone reacts with them, anywhere in the server.

### Message statistics

Every message in text channels, threads, forum posts and voice chats is counted. Members can see charts, rankings and the busiest days. A one-time history scan adds the messages sent before the bot was installed.

## Commands

| Command | Who | What it does |
|---|---|---|
| `/embed preview` | Manage Server | Turn post cards and message link previews on/off, choose channels |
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
