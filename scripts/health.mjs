const base = process.argv[2] || process.env.SYLVIE_URL;
if (!base) {
  console.error("Usage: npm run health -- https://your-worker.example");
  process.exit(1);
}
try {
  const url = new URL("/api/health", base);
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    throw new Error("HTTPS required");
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
  });
  const body = await response.json();
  if (!response.ok || body.service !== "sylvie" || body.status !== "ok")
    throw new Error("Worker health failed");
  console.log(
    JSON.stringify({
      worker: "ok",
      adminConfigured: Boolean(body.adminConfigured),
      upstreamConfigured: Boolean(body.configured),
      note: "Worker health does not prove VLESS egress.",
    }),
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : "Health check failed");
  process.exit(1);
}
