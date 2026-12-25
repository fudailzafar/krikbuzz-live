import { eq } from "drizzle-orm";
import express from "express";
import { SignJWT, UnsecuredJWT } from "jose";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createApp } from "../server/app";
import { createLoginLimiter } from "../server/auth/loginLimiter";
import { requireAdmin, requireAuth } from "../server/auth/middleware";
import { createTokens } from "../server/auth/token";
import { openPglite, type DbHandle } from "../server/db/client";
import { users } from "../server/db/schema";
import { handleErrors } from "../server/errors";
import { seedUsers } from "../server/seed";
import { idleSimulator, listen, TEST_SECRET } from "./helpers";

let database: DbHandle;
let api: Awaited<ReturnType<typeof listen>>;
let adminOnly: Awaited<ReturnType<typeof listen>>;

const post = (path: string, body: unknown) =>
  fetch(`${api.url}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const withToken = (url: string, token: string) =>
  fetch(url, { headers: { authorization: `Bearer ${token}` } });
const me = (token: string) => withToken(`${api.url}/api/auth/me`, token);

const asha = { email: "asha@example.com", password: "cover-drive-4", name: "Asha" };

beforeAll(async () => {
  database = await openPglite();
  const { db } = database;
  await seedUsers(db, { ADMIN_EMAIL: "Admin@example.com", ADMIN_PASSWORD: "admin-pass-1" });
  api = await listen(createApp({ db, jwtSecret: TEST_SECRET, simulator: idleSimulator }));

  const app = express();
  app.get("/", requireAuth(db, createTokens(TEST_SECRET)), requireAdmin, (_req, res) => {
    res.json({ ok: true });
  });
  app.use(handleErrors);
  adminOnly = await listen(app);

  expect((await post("/signup", asha)).status).toBe(201);
});

afterAll(async () => {
  await adminOnly.close();
  await api.close();
  await database.close();
});

test("signup returns a working token and the user, without the password hash", async () => {
  const res = await post("/signup", { ...asha, email: "new@example.com" });
  expect(res.status).toBe(201);
  const body = await res.json();
  expect(body.user).toEqual({
    id: expect.any(String),
    email: "new@example.com",
    name: "Asha",
    role: "fan",
  });
  expect(await (await me(body.token)).json()).toEqual({ user: body.user });
});

test("passwords are stored hashed", async () => {
  const [row] = await database.db.select().from(users).where(eq(users.email, asha.email));
  expect(row!.passwordHash).not.toContain(asha.password);
});

test("login works whatever the email's case", async () => {
  const res = await post("/login", { email: "ASHA@Example.com", password: asha.password });
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ token: expect.any(String), user: { name: "Asha" } });
});

test("a wrong password and an unknown email get the same answer", async () => {
  const wrong = await post("/login", { email: asha.email, password: "nope" });
  const unknown = await post("/login", { email: "ghost@example.com", password: "nope" });
  expect([wrong.status, unknown.status]).toEqual([401, 401]);
  expect(await wrong.json()).toEqual(await unknown.json());
});

test("two signups at once with one email create one account", async () => {
  const body = { ...asha, email: "race@example.com" };
  const results = await Promise.all([post("/signup", body), post("/signup", body)]);
  expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
});

test("nobody can sign up as an admin", async () => {
  const res = await post("/signup", { ...asha, email: "sneaky@example.com", role: "admin" });
  expect((await res.json()).user.role).toBe("fan");
});

test.each([
  ["bad email", { ...asha, email: "nope" }],
  ["short password", { ...asha, email: "a@example.com", password: "short" }],
  ["blank name", { ...asha, email: "a@example.com", name: "  " }],
  ["missing fields", {}],
])("signup rejects %s", async (_label, body) => {
  expect((await post("/signup", body)).status).toBe(400);
});

test("forged, unsigned and expired tokens are rejected", async () => {
  const [user] = await database.db.select().from(users).where(eq(users.email, asha.email));
  const key = new TextEncoder().encode(TEST_SECRET);
  const forged = await createTokens("a-different-secret".repeat(2)).sign(user!.id);
  const unsigned = new UnsecuredJWT().setSubject(user!.id).encode();
  const expired = await new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user!.id)
    .setExpirationTime(1)
    .sign(key);
  for (const token of [forged, unsigned, expired, "rubbish"]) {
    expect((await me(token)).status).toBe(401);
  }
});

test("admin routes: 401 signed out, 403 for fans, 200 for admins until demoted", async () => {
  const fan = await (await post("/login", asha)).json();
  const admin = await (
    await post("/login", { email: "admin@example.com", password: "admin-pass-1" })
  ).json();

  expect((await fetch(adminOnly.url)).status).toBe(401);
  expect((await withToken(adminOnly.url, fan.token)).status).toBe(403);
  expect((await withToken(adminOnly.url, admin.token)).status).toBe(200);

  await database.db.update(users).set({ role: "fan" }).where(eq(users.id, admin.user.id));
  expect((await withToken(adminOnly.url, admin.token)).status).toBe(403);
});

test("the 11th attempt after 10 wrong passwords is blocked", async () => {
  const target = { email: "target@example.com", password: "wrong" };
  for (let i = 0; i < 10; i++) expect((await post("/login", target)).status).toBe(401);
  expect((await post("/login", target)).status).toBe(429);
  // Other accounts are not affected.
  expect((await post("/login", asha)).status).toBe(200);
});

test("wrong passwords sent all at once are blocked too", async () => {
  const target = { email: "burst@example.com", password: "wrong" };
  const all = await Promise.all(Array.from({ length: 40 }, () => post("/login", target)));
  // At most 3 are checked at the same moment, so 2 can slip past the tenth.
  expect(all.filter((res) => res.status === 401).length).toBeLessThanOrEqual(12);
});

test("many right logins to one account at once all work", async () => {
  const all = await Promise.all(Array.from({ length: 30 }, () => post("/login", asha)));
  expect(all.every((res) => res.status === 200)).toBe(true);
});

test("wrong passwords from one visitor do not lock out another behind the same proxy", async () => {
  const from = (ip: string, password: string) =>
    fetch(`${api.url}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": ip, "x-forwarded-for": `${ip}, 100.64.0.7` },
      body: JSON.stringify({ email: asha.email, password }),
    });
  for (let i = 0; i < 10; i++) await from("203.0.113.9", "wrong");
  expect((await from("203.0.113.9", asha.password)).status).toBe(429);
  expect((await from("198.51.100.5", asha.password)).status).toBe(200);
});

test("a blocked login opens again after 15 minutes", () => {
  let time = 0;
  const limiter = createLoginLimiter(() => time);
  for (let i = 0; i < 10; i++) limiter.recordFailure("k");
  expect(limiter.isBlocked("k")).toBe(true);
  time = 15 * 60 * 1000;
  expect(limiter.isBlocked("k")).toBe(false);
});
