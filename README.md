# Switchback

A personal study roadmap that runs on your own computer and works with your own Claude or ChatGPT.

Answer a few questions about your goal, deadline, hours and level. You get a day-by-day roadmap made for you, and one clear next step every day. It works without an AI too.

![Today, one step at a time](docs/today.png)

## Install

You need [Node.js](https://nodejs.org) 20 or newer and [Git](https://git-scm.com).

```bash
git clone https://github.com/junaid-ahmad-dev/switchback.git
cd switchback
npm start
```

The app opens at `http://localhost:4321`. There is nothing else to install.

**To update:** stop the app, run `git pull` in the same folder, and start it again. You do not install it again, and your plan and progress stay. The Read tab tells you when a new version is out.

## Connect your AI

| You have | How it connects | Cost |
| --- | --- | --- |
| Any Claude or ChatGPT account, free ones too | **Copy and paste.** The app writes the request, you paste it into your chat and paste the answer back. | Nothing extra |
| A Claude plan with Claude Code or Claude Desktop, or the ChatGPT desktop app or Codex | **MCP.** Run one command from Settings, then tell your assistant "make my Switchback roadmap". | Your normal plan and its limits |
| An API key from [Claude](https://platform.claude.com/settings/keys) or [OpenAI](https://platform.openai.com/api-keys) | **One tap.** Paste the key in Settings, and every AI button works inside the app. | Billed for what you use |
| No AI | **A full roadmap, built on your computer** from your answers, with lessons included. See below. | Free |

There is no "Sign in with Claude" button because [Anthropic does not allow other apps to offer it](https://code.claude.com/docs/en/legal-and-compliance). The ways above use your account within the rules.

## Without an AI

Choose "No AI needed" after the questions. The app builds every day up to your deadline:

- **Coding interviews:** videos from the public Striver A2Z playlist, LeetCode problems in a sensible order, computer science basics, system design, maths, weekly contests and interview practice.
- **Web development:** from the first HTML page to a finished project, with exercises each day.
- **Anything else:** your own list of topics, with practice, recall, timed tests and a "teach it back" lesson.

Your answers change it. Topics you know are left out, weak ones come twice when there is time, your hours set how much fits in a day, and long plans get revision days. The Done button closes your day with a short report and what to do next.

## What it does

- **Today:** numbered steps, one open at a time, with a 30-minute timer. On a busy day, one button cuts it to a single problem.
- **Roadmap:** a trail up the mountain, milestones with a date based on your real speed, and every day of the plan. With an AI, each new week is planned from how the last one went.
- **Applied:** your own table of where you applied, with status, follow-up dates and a spreadsheet download. You fill it in yourself.
- **Read:** a few new articles a day, chosen for your level and the topic you are studying. Say "Too easy" or "Too hard" to move the level. It rises by itself after half of the plan. You can add your own sites by RSS link.
- **Progress:** streak, calendar, growth, results by topic, the ideas to remember, and what you missed.
- **Lessons:** one idea explained, then questions about your own projects.
- **Redo list:** problems that needed a hint come back after 2, 7 and 21 days.
- **Slipped days:** one button moves the unfinished plan forward from today.
- **Ask:** a side panel for questions. It gives a hint before the answer.
- **Reminders:** a calendar file that rings on your phone on study days.

![The roadmap](docs/roadmap.png)

## Use it on your phone

1. Connect your phone and computer to the same Wi-Fi.
2. In Settings, turn on phone access.
3. Open the address on your phone and enter the code.
4. Add the page to your home screen.

It works while the computer is on and Switchback is running. If the page does not open, allow Node.js through your computer's firewall for private networks. The connection is not encrypted, so use it only on Wi-Fi you trust.

## Your data

Your plan and API key are stored on your computer in `~/.switchback`, not in this folder. The key is a plain file that only your user account should be able to read. The app has no tracking and no server of its own. It downloads its font from Google Fonts, articles from the sites listed in [src/news.js](src/news.js), and the newest version number from GitHub. Those requests carry nothing about your plan, but the sites see your internet address, as with any page you open. An AI receives only the request you send, which includes your answers and recent progress. Download a backup in Settings.

## Development

```bash
npm test
```

The app has no dependencies and no build step. [AGENTS.md](AGENTS.md) explains the code.

## License

MIT. Switchback is an independent project, not made or endorsed by Anthropic or OpenAI.
