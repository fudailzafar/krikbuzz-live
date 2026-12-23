import { jwtVerify, SignJWT } from "jose";

const LIFETIME = "7d";

export type Tokens = ReturnType<typeof createTokens>;

/** Signs and checks login tokens. A token holds only the user's id, never the role. */
export function createTokens(secret: string) {
  if (secret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters");
  const key = new TextEncoder().encode(secret);

  return {
    sign: (userId: string) =>
      new SignJWT()
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(userId)
        .setIssuedAt()
        .setExpirationTime(LIFETIME)
        .sign(key),

    /** Returns the user id, or null if the token is forged, expired or malformed. */
    async verify(token: string): Promise<string | null> {
      try {
        const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
        return payload.sub ?? null;
      } catch {
        return null;
      }
    },
  };
}
