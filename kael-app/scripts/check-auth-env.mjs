import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const envFiles = [".env.local", ".env"];
const fileValues = new Map();

for (const name of envFiles) {
  const filePath = resolve(process.cwd(), name);
  if (!existsSync(filePath)) continue;

  const lines = readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const match = trimmed.match(/^(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;

    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!fileValues.has(match[1]) || name === ".env.local") {
      fileValues.set(match[1], value);
    }
  }
}

function valueOf(name) {
  return process.env[name] ?? fileValues.get(name) ?? "";
}

function present(name) {
  const value = valueOf(name).trim();
  return value.length > 0 && !/YOUR_|REPLACE_ME|REPLACE_WITH|example\.supabase\.co/i.test(value);
}

function validUrl(name, allowLocal = false) {
  if (!present(name)) return false;
  try {
    const url = new URL(valueOf(name));
    return url.protocol === "https:" || (allowLocal && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname));
  } catch {
    return false;
  }
}

const checks = [
  ["NEXT_PUBLIC_SUPABASE_URL", validUrl("NEXT_PUBLIC_SUPABASE_URL", true)],
  ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", present("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY")],
  [
    "SUPABASE_SECRET_KEY ou SUPABASE_SERVICE_ROLE_KEY",
    present("SUPABASE_SECRET_KEY") || present("SUPABASE_SERVICE_ROLE_KEY"),
  ],
  [
    "KAEL_LOGIN_RATE_LIMIT_SECRET (mínimo 32 bytes)",
    Buffer.byteLength(valueOf("KAEL_LOGIN_RATE_LIMIT_SECRET"), "utf8") >= 32 &&
      !/REPLACE_WITH|REPLACE_ME/i.test(valueOf("KAEL_LOGIN_RATE_LIMIT_SECRET")),
  ],
];

let failed = false;
console.log("KAEL — diagnóstico de autenticação");
console.log("Nenhum valor secreto será exibido.\n");

for (const [label, ok] of checks) {
  console.log((ok ? "[OK] " : "[FALTANDO] ") + label);
  if (!ok) failed = true;
}

const backendReady = validUrl("KAEL_BACKEND_URL", false);
console.log("\n" + (backendReady ? "[OK] " : "[ATENÇÃO] ") + "KAEL_BACKEND_URL (importação/análise de planilhas)");

if (failed) {
  console.log("\nAjuste apenas as variáveis marcadas como FALTANDO e rode o comando novamente.");
  process.exitCode = 1;
} else {
  console.log("\nConfiguração mínima de autenticação encontrada.");
}
