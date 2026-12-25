import { randomBytes } from "node:crypto";

export const isProduction =
  process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT_ID);

function readJwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (isProduction) throw new Error("JWT_SECRET is required in production");
  // Random, not a fixed default: a secret written in a public repo could forge logins.
  console.warn("JWT_SECRET is not set. Everyone is logged out when the server restarts.");
  return randomBytes(32).toString("hex");
}

export const port = Number(process.env.PORT) || 3000;
export const jwtSecret = readJwtSecret();
export const aiKeys = {
  geminiKey: process.env.GEMINI_API_KEY,
  groqKey: process.env.GROQ_API_KEY,
};
