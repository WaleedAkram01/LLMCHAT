// Changing a password signs out every other session.
import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { api, bearer, sql } from "./helpers.js";

const login = async (request, path, email, password) => {
  const res = await request.post(api(path), { data: { email, password } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).token;
};
// Login tokens carry their issue time in whole seconds
const nextSecond = () => new Promise((r) => setTimeout(r, 1100));

test("a user's password change signs out their other sessions", async ({ request }) => {
  await sql(`DELETE FROM "User" WHERE email = 'sessions@e2e.test'`);
  await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", "updatedAt")
     VALUES ('Sessions', 'sessions@e2e.test', $1, true, now())`,
    [await bcrypt.hash("OldPass123!", 10)]
  );
  const laptop = await login(request, "auth/login", "sessions@e2e.test", "OldPass123!");
  const phone = await login(request, "auth/login", "sessions@e2e.test", "OldPass123!");
  await nextSecond();

  const change = await request.put(api("users/change-password"), {
    headers: bearer(laptop),
    data: { currentPassword: "OldPass123!", newPassword: "NewPass123!" },
  });
  expect(change.ok()).toBeTruthy();
  const fresh = (await change.json()).token;
  expect(fresh).toBeTruthy();

  const profile = (token) => request.get(api("users/profile"), { headers: bearer(token) });
  expect((await profile(phone)).status()).toBe(401);
  expect((await profile(laptop)).status()).toBe(401);
  expect((await profile(fresh)).ok()).toBeTruthy();

  const again = await login(request, "auth/login", "sessions@e2e.test", "NewPass123!");
  expect((await profile(again)).ok()).toBeTruthy();
});

test("an admin's password change signs out other admin sessions; a typo is a 400", async ({ request }) => {
  await sql(`DELETE FROM "User" WHERE email = 'admin2@e2e.test'`);
  await sql(
    `INSERT INTO "User" (name, email, password, "emailVerified", role, "updatedAt")
     VALUES ('Admin Two', 'admin2@e2e.test', $1, true, 'admin', now())`,
    [await bcrypt.hash("AdminOld123!", 10)]
  );
  const first = await login(request, "admin/login", "admin2@e2e.test", "AdminOld123!");
  const second = await login(request, "admin/login", "admin2@e2e.test", "AdminOld123!");
  await nextSecond();

  const change = (data) =>
    request.put(api("admin/change-admin-password"), { headers: bearer(first), data });
  expect((await change({ currentPassword: "wrong-pass", newPassword: "AdminNew123!" })).status()).toBe(400);

  const ok = await change({ currentPassword: "AdminOld123!", newPassword: "AdminNew123!" });
  expect(ok.ok()).toBeTruthy();
  const fresh = (await ok.json()).token;

  const dashboard = (token) => request.get(api("admin/dashboard"), { headers: bearer(token) });
  expect((await dashboard(second)).status()).toBe(401);
  expect((await dashboard(fresh)).ok()).toBeTruthy();
});
