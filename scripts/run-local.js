const fs = require("fs");
const path = require("path");
const { execSync, spawn } = require("child_process");

const schemaPath = path.join(__dirname, "../prisma/schema.prisma");
const backupPath = path.join(__dirname, "../prisma/schema.prisma.backup");

let nextProcess = null;
let redisProcess = null;
let hasRestored = false;

function enableSqlite() {
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(schemaPath, backupPath);
  }
  let schema = fs.readFileSync(backupPath, "utf8");

  // Convert postgresql to sqlite
  schema = schema.replace(/provider\s*=\s*"postgresql"/g, 'provider = "sqlite"');
  schema = schema.replace(/url\s*=\s*env\("DATABASE_URL"\)/g, 'url = "file:./dev.db"');

  // Remove Postgres-specific annotations:
  // e.g. @db.Uuid, @db.VarChar(50), @db.Text, @db.Decimal(12, 2), @db.Timestamptz(6)
  schema = schema.replace(/\s*@db\.[A-Za-z0-9_]+(?:\([^)]*\))?/g, "");

  fs.writeFileSync(schemaPath, schema, "utf8");
  console.log("[Setup] Converted Prisma schema to SQLite.");
}

function restoreSchema() {
  if (hasRestored) return;
  if (fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, schemaPath);
    fs.unlinkSync(backupPath);
    console.log("[Setup] Restored original PostgreSQL Prisma schema.");
  }
  hasRestored = true;
}

function runCommand(command) {
  try {
    execSync(command, { stdio: "inherit" });
  } catch (err) {
    console.error(`Command failed: ${command}`);
    throw err;
  }
}

function cleanup() {
  console.log("\n[Cleanup] Stopping processes...");
  restoreSchema();
  if (nextProcess) {
    try {
      nextProcess.kill("SIGTERM");
    } catch (e) {}
  }
  if (redisProcess) {
    try {
      redisProcess.kill("SIGTERM");
    } catch (e) {}
  }
  process.exit(0);
}

// Intercept exit signals
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
process.on("exit", () => {
  restoreSchema();
});

try {
  // 1. Convert schema
  enableSqlite();

  // 2. Generate and push local SQLite schema
  console.log("[Setup] Pushing local SQLite database...");
  runCommand("npx prisma db push --accept-data-loss");

  // 3. Seed local SQLite database
  console.log("[Setup] Seeding local database...");
  runCommand("npx prisma db seed");

  // 4. Start mock Redis
  console.log("[Setup] Starting mock Redis server...");
  redisProcess = spawn("node", [path.join(__dirname, "mock-redis.js")], {
    stdio: "inherit",
  });

  // Wait 1 second for Redis to bind to port 6379
  execSync("powershell -Command Start-Sleep -s 1");

  // 5. Start Next.js dev server
  console.log("[Setup] Starting Next.js development server...");
  nextProcess = spawn("npx", ["next", "dev"], {
    stdio: "inherit",
    shell: true,
  });

  nextProcess.on("exit", (code) => {
    console.log(`[Next.js] Server exited with code ${code}`);
    cleanup();
  });
} catch (err) {
  console.error("Local startup failed:", err);
  cleanup();
}
