#!/usr/bin/env node
import { spawn } from "node:child_process";

const args = process.argv.slice(2);

if (args[0] === "mcp") {
  const { runMcp } = await import("../src/mcp.js");
  runMcp();
} else if (args.includes("--help") || args.includes("-h")) {
  console.log(`Switchback, a personal study roadmap

  switchback              start the app and open it in your browser
  switchback --no-open    start the app without opening a browser
  switchback mcp          let Claude Code, Claude Desktop, Codex or ChatGPT desktop use your plan

  SWITCHBACK_PORT         port to use (default 4321)
  SWITCHBACK_DATA         folder for your data (default ~/.switchback)`);
} else {
  const { startApp } = await import("../src/server.js");
  try {
    const { url, phone } = await startApp({ port: Number(process.env.SWITCHBACK_PORT) || 4321 });
    console.log(`\n  Switchback is running at ${url}`);
    if (phone.on && phone.url) console.log(`  On your phone: ${phone.url}`);
    console.log("  Press Ctrl+C to stop.\n");
    if (!args.includes("--no-open")) openBrowser(url);
  } catch (error) {
    if (error.code !== "EADDRINUSE") throw error;
    console.error("That port is busy. Switchback may already be running, or set SWITCHBACK_PORT to another number.");
    process.exit(1);
  }
}

function openBrowser(url) {
  const [command, params] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  const child = spawn(command, params, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}
