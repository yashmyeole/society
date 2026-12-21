// Runs the database rules tests (tests/rules) on the Realtime Database
// emulator, never on a real Firebase project:
//
//   npm run test:rules
//
// 1. Rebuilds database.rules.json from scripts/database-rules.mjs.
// 2. Downloads the emulator once, into the folder firebase-tools uses
//    (~/.cache/firebase/emulators, 34.5 MB, checked against its SHA-256).
// 3. Starts it with Java (11 or newer) on a free local port, runs the tests
//    with node --test and stops it.
//
// SHOW_EMULATOR_LOG=1 npm run test:rules prints the emulator's log when a
// test fails.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Same file and checksum as firebase-tools 15.40.0 (lib/emulator/downloadableEmulatorInfo.json).
const EMULATOR = {
  file: "firebase-database-emulator-v4.11.2.jar",
  url: "https://storage.googleapis.com/firebase-preview-drop/emulator/firebase-database-emulator-v4.11.2.jar",
  size: 34495935,
  sha256: "b70d99344caf17c98b6f910fa8f6edf32a7c016cb1035e8915f70d38901eb97f",
};

const root = fileURLToPath(new URL("..", import.meta.url));
// The folder firebase-tools uses too (it honours the same variable).
const cacheDir = process.env.FIREBASE_EMULATORS_PATH || join(homedir(), ".cache", "firebase", "emulators");
const jar = join(cacheDir, EMULATOR.file);

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: "inherit", ...options });
    child.on("error", reject);
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

async function ensureEmulator() {
  if (existsSync(jar)) return;
  console.log(`Downloading the database emulator (${(EMULATOR.size / 1e6).toFixed(1)} MB) to ${cacheDir} …`);
  const response = await fetch(EMULATOR.url);
  if (!response.ok) throw new Error(`Download failed: ${response.status} ${response.statusText}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== EMULATOR.size || sha256 !== EMULATOR.sha256) {
    throw new Error(`The downloaded emulator doesn't match: ${bytes.length} bytes, SHA-256 ${sha256}.`);
  }
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(`${jar}.download`, bytes);
  renameSync(`${jar}.download`, jar);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function waitForPort(port, emulator, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const exited = (code) => reject(new Error(`The emulator stopped while starting (exit code ${code}).`));
    emulator.once("exit", exited);
    const attempt = () => {
      const socket = connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        emulator.off("exit", exited);
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) {
          emulator.off("exit", exited);
          reject(new Error("The emulator didn't start within a minute."));
        } else {
          setTimeout(attempt, 250);
        }
      });
    };
    attempt();
  });
}

async function main() {
  const built = await run(process.execPath, ["scripts/database-rules.mjs"]);
  if (built !== 0) return built;
  await ensureEmulator();

  const port = await freePort();
  const output = [];
  const emulator = spawn("java", ["-Duser.language=en", "-jar", jar, "--host", "127.0.0.1", "--port", String(port)], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  emulator.stdout.on("data", (chunk) => output.push(chunk));
  emulator.stderr.on("data", (chunk) => output.push(chunk));
  const started = new Promise((resolve, reject) => {
    emulator.once("spawn", resolve);
    emulator.once("error", (error) =>
      reject(error.code === "ENOENT" ? new Error("Java not found: the emulator needs Java 11 or newer.") : error),
    );
  });
  const stop = () => {
    if (emulator.exitCode === null) emulator.kill();
  };
  process.on("SIGINT", () => {
    stop();
    process.exit(130);
  });

  try {
    await started;
    await waitForPort(port, emulator);
    // database.rules.test.mjs: the rules in database.rules.json.
    // live-database.test.mjs: the app's own lookups (src/lib, loaded with the
    // unit tests' TypeScript loader) on a database like the live one before
    // those rules are published: signed-in reads allowed, no indexes.
    const code = await run(
      process.execPath,
      ["--import", "./tests/unit/register.mjs", "--test", "tests/rules/database.rules.test.mjs", "tests/rules/live-database.test.mjs"],
      {
        env: {
          ...process.env,
          FIREBASE_DATABASE_EMULATOR_HOST: `127.0.0.1:${port}`,
          // For src/lib/firebase.ts: a demo project on the emulator.
          NEXT_PUBLIC_FIREBASE_API_KEY: "demo-key",
          NEXT_PUBLIC_FIREBASE_PROJECT_ID: "demo-housing-live",
          NEXT_PUBLIC_FIREBASE_DATABASE_URL: "https://demo-housing-live.firebaseio.com",
        },
      },
    );
    if (code !== 0 && process.env.SHOW_EMULATOR_LOG) {
      process.stderr.write(Buffer.concat(output));
    }
    return code;
  } catch (error) {
    process.stderr.write(Buffer.concat(output));
    throw error;
  } finally {
    stop();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error.message || error);
    process.exit(1);
  },
);
