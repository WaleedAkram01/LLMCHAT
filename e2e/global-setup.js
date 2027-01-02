// Boots an isolated stack for E2E tests:
//   embedded Postgres -> prisma db push -> seed -> mock LLM -> backend -> frontend
// Nothing touches the developer's real database, API keys, Stripe or SMTP.
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import {
  BACKEND_DIR,
  BACKEND_ENV,
  DATABASE_URL,
  FRONTEND_DIR,
  FRONTEND_URL,
  API_URL,
  PORTS,
  STATE_DIR,
} from "./infra/config.js";
import { seed } from "./infra/seed.js";
import { startMockLLM } from "./infra/mockLLM.js";
import { startMockStripe } from "./infra/mockStripe.js";

const log = (msg) => console.log(`[e2e] ${msg}`);

async function waitForHttp(url, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${label} did not start within ${timeoutMs / 1000}s (${url})`);
}

function startProcess(label, command, args, options) {
  const logFile = path.join(STATE_DIR, `${label}.log`);
  const out = fs.openSync(logFile, "w");
  // One command string: with shell:true, separate args are deprecated
  const child = spawn([command, ...args].join(" "), {
    ...options,
    shell: true,
    stdio: ["ignore", out, out],
  });
  child.on("exit", (code) => {
    if (code && !child.stopping) console.error(`[e2e] ${label} exited with code ${code}; see ${logFile}`);
  });
  return child;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  child.stopping = true;
  if (process.platform === "win32") {
    try {
      execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    } catch {
      // already gone
    }
  } else {
    child.kill("SIGTERM");
  }
}

// Postgres child processes can outlive a crashed or interrupted run. Only
// processes started from this package's embedded binaries are touched.
function killStalePostgres() {
  if (process.platform !== "win32") return;
  const script =
    "Get-CimInstance Win32_Process -Filter \"Name='postgres.exe'\" | " +
    "Where-Object { $_.CommandLine -like '*embedded-postgres*' } | " +
    "ForEach-Object { Stop-Process -Id $_.ProcessId -Force }";
  try {
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    execSync(`powershell -NoProfile -EncodedCommand ${encoded}`, { stdio: "ignore" });
  } catch {
    // nothing to kill
  }
}

export default async function globalSetup() {
  killStalePostgres();
  fs.rmSync(STATE_DIR, { recursive: true, force: true });
  fs.mkdirSync(STATE_DIR, { recursive: true });

  log("starting embedded Postgres");
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(STATE_DIR, "pgdata"),
    user: "postgres",
    password: "postgres",
    port: PORTS.postgres,
    persistent: false,
    onLog: () => {},
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("chat_e2e");

  // migrate deploy (not db push) so every run also verifies the migrations
  log("applying Prisma migrations");
  execSync("npx prisma migrate deploy", {
    cwd: BACKEND_DIR,
    env: { ...process.env, DATABASE_URL },
    stdio: "ignore",
  });

  log("seeding");
  const seeded = await seed(DATABASE_URL);
  fs.writeFileSync(
    path.join(STATE_DIR, "seed.json"),
    JSON.stringify({
      userIds: Object.fromEntries(
        Object.entries(seeded.users).map(([k, u]) => [k, u.id])
      ),
      proPlanId: seeded.proPlan.id,
    })
  );

  log("starting mock LLM");
  const mock = await startMockLLM(PORTS.mockLLM);

  log("starting mock Stripe");
  const mockStripe = await startMockStripe(PORTS.mockStripe);

  log("starting backend");
  const backend = startProcess("backend", "node", ["server.js"], {
    cwd: BACKEND_DIR,
    env: { ...process.env, ...BACKEND_ENV },
  });

  // E2E_API_ONLY=1 skips the Next.js dev server (about 1 GB of RAM) for
  // runs that only use the API specs.
  const apiOnly = process.env.E2E_API_ONLY === "1";
  let frontend = null;
  if (!apiOnly) {
    log("starting frontend (next dev)");
    frontend = startProcess(
      "frontend",
      "npx",
      ["next", "dev", "-p", String(PORTS.frontend)],
      {
        cwd: FRONTEND_DIR,
        env: { ...process.env, NEXT_PUBLIC_API_URL: API_URL, PORT: String(PORTS.frontend) },
      }
    );
  }

  const teardown = async () => {
    log("tearing down");
    if (frontend) killTree(frontend);
    killTree(backend);
    mock.server.close();
    mockStripe.server.close();
    await pg.stop().catch(() => {});
    killStalePostgres();
  };

  try {
    await waitForHttp(`${API_URL}subscriptions`, 60_000, "backend");
    if (frontend) {
      await waitForHttp(FRONTEND_URL, 180_000, "frontend");
      // Compile the main routes once so the first test doesn't time out
      await fetch(`${FRONTEND_URL}/chat`).catch(() => {});
    }
  } catch (error) {
    await teardown();
    throw error;
  }

  log("stack ready");
  return teardown;
}
