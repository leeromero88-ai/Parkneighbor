import { createServer } from "http";
import { createApp, log } from "./app";
import { serveStatic } from "./static";
import { getConfig } from "./config";

// Long-running server: local development (with Vite) and AWS/containers
// (`npm run build && npm start`). Vercel uses server/vercel.ts instead.
(async () => {
  const config = getConfig();
  const app = await createApp();
  const httpServer = createServer(app);

  // Only set up Vite in development, after all other routes, so its
  // catch-all route doesn't interfere with the API.
  if (config.isProduction) {
    serveStatic(app);
  } else {
    const { setupVite } = await import("./vite");
    await setupVite(httpServer, app);
  }

  httpServer.listen({ port: config.PORT, host: "0.0.0.0" }, () => {
    log(`serving on port ${config.PORT}`);
  });
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
