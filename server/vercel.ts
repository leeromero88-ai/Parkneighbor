import type { IncomingMessage, ServerResponse } from "http";
import type { Express } from "express";
import { createApp } from "./app";

// Vercel Function entry point. Bundled by script/build.ts into
// dist/vercel.cjs and loaded by api/index.js. Vercel serves the website
// (dist/public) itself, so this only handles /api/* requests.

let appPromise: Promise<Express> | undefined;

function getApp(): Promise<Express> {
  if (!appPromise) {
    appPromise = createApp().catch((err) => {
      appPromise = undefined; // retry on the next request instead of failing forever
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const app = await getApp();
  app(req as any, res as any);
}
