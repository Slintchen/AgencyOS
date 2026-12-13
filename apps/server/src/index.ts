import "./config.js";
import { buildApp } from "./app.js";

// Rebuild the complete Fastify app, including the route contract, on the same port.
// Only the standalone host controls this cycle; embedding buildApp does not replace it.
let stopping = false;
let current: Awaited<ReturnType<typeof buildApp>> | undefined;
let scheduled = false;
async function close() {
  const active = current;
  if (!active) return;
  current = undefined;
  // Close the transport (not the namespace), so clients reconnect once listening resumes.
  active.io.engine.close();
  await active.app.close();
}
async function start() {
  const built = await buildApp({ reloadApi });
  current = built;
  if (stopping) {
    await close();
    return;
  }
  await built.app.listen({
    port: Number(process.env.PORT ?? 3001),
    host: process.env.HOST ?? "127.0.0.1",
  });
  scheduled = false;
}
function reloadApi() {
  if (scheduled || stopping) return;
  scheduled = true;
  setImmediate(() => {
    void close()
      .then(() => {
        if (!stopping) return start();
      })
      .catch(failed);
  });
}
async function failed(error: unknown) {
  await close().catch(() => {});
  console.error("服务端启动失败。请确认 MongoDB 已启动且 MONGODB_URI 配置正确。");
  console.error(error instanceof Error ? error.message : "Unknown startup error");
  process.exitCode = 1;
}
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    stopping = true;
    void close().then(() => process.exit(0));
  });
try {
  await start();
} catch (error) {
  await failed(error);
}
