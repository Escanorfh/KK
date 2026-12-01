// Vercel catch-all entry point. Preserves the original /api/* request path so
// the Express routes in src/app.ts receive their expected URLs.
// The existing api/index.ts is kept for direct handler compatibility.
import { app } from "../src/app";

export default app;
