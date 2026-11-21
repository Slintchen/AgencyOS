import { AgencyClient } from "./client.mjs";

const client = new AgencyClient({
  baseUrl: process.env.API_BASE || "http://127.0.0.1:3001/api/v1",
});
try {
  const health = await client.request("/health");
  const spec = await client.request("/openapi.json");
  console.log(
    JSON.stringify({
      status: health.status,
      documentedPaths: Object.keys(spec.paths || {}).length,
    }),
  );
  if (!process.argv.includes("--public")) {
    const email = process.env.AGENCY_EMAIL,
      password = process.env.AGENCY_PASSWORD;
    if (!email || !password)
      throw new Error("Set AGENCY_EMAIL/AGENCY_PASSWORD, or run with --public.");
    await client.login({ email, password });
    try {
      const me = await client.request("/auth/me");
      const cards = await client.request("/coc7/characters");
      console.log(JSON.stringify({ role: me.role, visibleInvestigatorCount: cards.length }));
    } finally {
      await client.logout();
    }
  }
} catch (error) {
  console.error(JSON.stringify({ code: error.code || "CLIENT_ERROR", message: error.message }));
  process.exitCode = 1;
}
