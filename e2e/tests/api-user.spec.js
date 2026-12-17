// The signed-in user's own profile: name and password.
import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { api, bearer, sql } from "./helpers.js";

const login = (request, email, password) =>
  request.post(api("auth/login"), { data: { email, password } });

async function makeUser(email, password) {
  // Google-only accounts store an empty password
  const hashed = password ? await bcrypt.hash(password, 10) : "";
  await sql(`DELETE FROM "User" WHERE email = $1`, [email]);
  const [row] = await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "updatedAt")
     VALUES ('Profile User', $1, $2, true, now()) RETURNING id`,
    [email, hashed]
  );
  return row.id;
}

test("a user can see their profile without the password hash", async ({ request }) => {
  await makeUser("profile@e2e.test", "OldPass123!");
  const { token } = await (await login(request, "profile@e2e.test", "OldPass123!")).json();

  const res = await request.get(api("users/profile"), { headers: bearer(token) });
  expect(res.ok()).toBeTruthy();
  const { user } = await res.json();
  expect(user.email).toBe("profile@e2e.test");
  expect(user.hasPassword).toBe(true);
  expect(JSON.stringify(user)).not.toContain("$2");
  expect(user).not.toHaveProperty("password");

  const rename = await request.put(api("users/profile"), { headers: bearer(token), data: { name: "New Name" } });
  expect(rename.ok()).toBeTruthy();
  expect((await rename.json()).user.name).toBe("New Name");
});

test("changing the password: wrong current password is a 400, not a logout", async ({ request }) => {
  await makeUser("pw@e2e.test", "OldPass123!");
  const { token } = await (await login(request, "pw@e2e.test", "OldPass123!")).json();
  const change = (data) => request.put(api("users/change-password"), { headers: bearer(token), data });

  const wrong = await change({ currentPassword: "nope-nope", newPassword: "NewPass123!" });
  expect(wrong.status()).toBe(400);
  expect((await wrong.json()).message).toMatch(/incorrect/i);

  const same = await change({ currentPassword: "OldPass123!", newPassword: "OldPass123!" });
  expect(same.status()).toBe(400);

  const short = await change({ currentPassword: "OldPass123!", newPassword: "short" });
  expect(short.status()).toBe(400);

  const ok = await change({ currentPassword: "OldPass123!", newPassword: "NewPass123!" });
  expect(ok.ok()).toBeTruthy();

  expect((await login(request, "pw@e2e.test", "OldPass123!")).ok()).toBeFalsy();
  expect((await login(request, "pw@e2e.test", "NewPass123!")).ok()).toBeTruthy();
});

test("a Google-only account gets a clear message instead of a crash", async ({ request }) => {
  const id = await makeUser("google@e2e.test", null);
  // Google accounts have no password, so sign a session the way the API does
  const jwt = (await import("jsonwebtoken")).default;
  const { JWT_SECRET } = await import("../infra/config.js");
  const token = jwt.sign({ userId: id }, JWT_SECRET, { expiresIn: "1h" });

  const profile = await request.get(api("users/profile"), { headers: bearer(token) });
  expect(profile.ok()).toBeTruthy();
  expect((await profile.json()).user.hasPassword).toBe(false);

  const res = await request.put(api("users/change-password"), {
    headers: bearer(token),
    data: { currentPassword: "anything", newPassword: "NewPass123!" },
  });
  expect(res.status()).toBe(400);
  expect((await res.json()).message).toMatch(/Google/);
});

test("an old Google account cannot be logged into with its Firebase UID", async ({ request }) => {
  const uid = "firebase-uid-abc123";
  await sql(`DELETE FROM "User" WHERE email = 'oldgoogle@e2e.test'`);
  await sql(
    `INSERT INTO "User" (name, email, password, "googleId", "emailVerified", "updatedAt")
     VALUES ('Old Google', 'oldgoogle@e2e.test', $1, $2, true, now())`,
    [await bcrypt.hash(uid, 10), uid]
  );
  const res = await login(request, "oldgoogle@e2e.test", uid);
  expect(res.status()).toBe(401);
  expect(await res.text()).not.toContain("token");
});
