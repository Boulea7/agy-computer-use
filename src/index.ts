#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { IpcControlServer } from "./core/ipc-control.js";
import { createCuaRuntime } from "./mcp/server.js";

async function main() {
  const runtime = await createCuaRuntime();

  const ipc = new IpcControlServer(async ({ action }) => {
    if (action === "end_turn") {
      await runtime.endTurn(false);
      return { ended: true };
    }
    if (action === "release_all") {
      await runtime.endTurn(true);
      return { released: true };
    }
    return { ignored: action };
  });

  await ipc.start().catch((err) => {
    console.error("[agy-cua] Warning: failed to start IPC control socket:", (err as Error).message);
  });

  const transport = new StdioServerTransport();
  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await ipc.stop().catch(() => {});
    await runtime.dispose();
    process.exit(0);
  };

  transport.onclose = () => void shutdown();
  process.stdin.once("end", () => void shutdown());
  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());

  await runtime.server.connect(transport);
}

main().catch((err) => {
  console.error("[agy-cua] Fatal startup error:", err);
  process.exit(1);
});
