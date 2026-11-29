import "./config.js";
import { buildApp } from "./app.js";

try {
  const { app } = await buildApp();
  try {
    await app.listen({
      port: Number(process.env.PORT ?? 3001),
      host: process.env.HOST ?? "127.0.0.1",
    });
  } catch (error) {
    // The app is built, so its database client and Socket.IO server are open: close it, or the
    // process keeps running after reporting the failure (a port in use, say).
    await app.close().catch(() => {});
    throw error;
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      void app.close().then(() => process.exit(0));
    });
} catch (error) {
  console.error("服务端启动失败。请确认 MongoDB 已启动且 MONGODB_URI 配置正确。");
  console.error(error instanceof Error ? error.message : "Unknown startup error");
  process.exitCode = 1;
}
