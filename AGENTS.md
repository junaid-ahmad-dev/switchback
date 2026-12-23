# Switchback

A study roadmap app. Node 20 or newer, no dependencies, no build step.

## If the person wants to use the app
Use the `switchback` MCP tools: `get_plan`, then `get_brief`, do the work it describes, then `save_result`. Do not edit files in this repository to change someone's plan. If the tools say the questions are not answered, ask the person to run `npm start` and fill them in.

## If the person wants to change the code
- `src/ops.js`: every change a person can make. `src/jobs.js`: every AI request, as a `brief` and `save` pair shared by the API, copy and paste, and MCP.
- `src/starter.js`: the roadmap without an AI, built from `src/track-coding.js` and `src/track-web.js`. `src/lessons.js`: its lessons. `src/summary.js`: the day's report without an AI.
- `src/news.js`: the Read tab. Each feed says how many articles it gives at each reading level. Never send anything about the person to a feed.
- `src/clean.js` checks all outside text. Anything from a form, a file or an AI must pass through it.
- `src/server.js`: local server and phone access. `src/store.js`: one JSON file with a lock, shared by two processes.
- `public/`: the interface, plain JavaScript. Every value put into HTML goes through `esc()`.
- Never call the Claude or ChatGPT API with subscription logins. API keys only. Subscriptions work through MCP or copy and paste.
- Run `npm test` before you commit.
