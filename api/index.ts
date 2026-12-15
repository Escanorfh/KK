// Vercel serverless entry (standard, non-services deployment).
// The Express app lives in backend/src/app.ts; this file exists only so Vercel
// treats the backend as a function under /api. Path aliases (@/...) are resolved
// by backend/src/config/resolve-modules which app.ts imports first.
import app from "../backend/src/app";

export default app;
