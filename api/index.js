// Vercel Function for every /api/* request (routed here by vercel.json).
// The real code is server/vercel.ts, bundled to dist/vercel.cjs by `npm run build`.
import bundle from "../dist/vercel.cjs";

export default bundle.default ?? bundle;
