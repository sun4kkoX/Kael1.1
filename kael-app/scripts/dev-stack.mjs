import { spawn, spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoDir = resolve(appDir, "..");
const backendDir = resolve(repoDir, "backend");
const python = process.env.KAEL_PYTHON || (
  spawnSync("python", ["--version"], { stdio: "ignore" }).status === 0
    ? "python"
    : "python3"
);

const MAX_RESTARTS = 6;
const states = [];
let stopping = false;

function runSetup(command, args, cwd, label) {
  console.log("\n[setup] " + label);
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(label + " falhou (código " + result.status + ").");
  }
}

function ensureDependencies() {
  const pythonCheck = spawnSync(
    python,
    [
      "-c",
      "import fastapi, uvicorn, pandas, openpyxl, python_calamine, multipart, pypdf, defusedxml, google.genai",
    ],
    { cwd: backendDir, stdio: "ignore" },
  );

  if (pythonCheck.status !== 0) {
    runSetup(
      python,
      ["-m", "pip", "install", "-r", "requirements.txt"],
      backendDir,
      "Instalando dependências do backend",
    );
  }

  if (!existsSync(resolve(appDir, "node_modules/next"))) {
    runSetup("npm", ["ci"], appDir, "Instalando dependências do frontend");
  }
}

async function portIsOpen(port) {
  return new Promise((resolveResult) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolveResult(value);
    };
    socket.setTimeout(800);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function backendHealthy() {
  try {
    const response = await fetch("http://127.0.0.1:8000/health", {
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return false;
    const body = await response.json();
    return body?.status === "ok" && body?.service === "KAEL Backend";
  } catch {
    return false;
  }
}

async function frontendResponding() {
  try {
    const response = await fetch("http://127.0.0.1:3000/login", {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(2500),
    });
    return response.status < 500;
  } catch {
    return false;
  }
}

function stopAll(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;

  for (const state of states) {
    if (state.restartTimer) clearTimeout(state.restartTimer);
    if (state.monitor) clearInterval(state.monitor);
    if (state.child) state.child.kill("SIGTERM");
  }

  setTimeout(() => {
    for (const state of states) {
      if (state.child) state.child.kill("SIGKILL");
    }
  }, 4000).unref();
}

process.on("SIGINT", () => stopAll(0));
process.on("SIGTERM", () => stopAll(0));

function launch(state) {
  if (stopping) return;

  console.log("\n[" + state.name + "] Iniciando...");
  const child = spawn(state.command, state.args, {
    cwd: state.cwd,
    env: { ...process.env, PYTHONUNBUFFERED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  state.child = child;

  for (const stream of [child.stdout, child.stderr]) {
    if (!stream) continue;
    stream.setEncoding("utf8");
    stream.on("data", (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        if (line.trim()) console.log("[" + state.name + "] " + line);
      }
    });
  }

  child.on("error", (error) => {
    console.error("[" + state.name + "] Erro ao iniciar: " + error.message);
  });

  child.once("close", (code, signal) => {
    if (state.child === child) state.child = null;
    if (stopping) return;

    state.restartAttempts += 1;
    if (state.restartAttempts > MAX_RESTARTS) {
      console.error(
        "[" + state.name + "] excedeu " + MAX_RESTARTS +
        " reinicializações. Consulte o erro acima.",
      );
      stopAll(1);
      return;
    }

    const delay = Math.min(
      1500 * (2 ** (state.restartAttempts - 1)),
      15000,
    );

    console.warn(
      "[" + state.name + "] encerrou (código " + code +
      ", sinal " + signal + "). Nova tentativa em " +
      Math.ceil(delay / 1000) + "s (" +
      state.restartAttempts + "/" + MAX_RESTARTS + ").",
    );

    state.restartTimer = setTimeout(() => launch(state), delay);
  });
}

function createService(config) {
  const state = {
    ...config,
    child: null,
    restartAttempts: 0,
    failedHealthChecks: 0,
    restartTimer: null,
    monitor: null,
    checking: false,
  };
  states.push(state);
  launch(state);
  return state;
}

async function waitUntilHealthy(state, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline && !stopping) {
    if (await state.probe()) {
      state.restartAttempts = 0;
      state.failedHealthChecks = 0;
      return;
    }
    await sleep(1000);
  }

  throw new Error(
    state.name + " não ficou saudável dentro do prazo. " +
    "Consulte os erros exibidos acima.",
  );
}

function monitorHealth(state) {
  state.monitor = setInterval(async () => {
    if (stopping || state.checking || !state.child) return;
    state.checking = true;

    try {
      if (await state.probe()) {
        state.failedHealthChecks = 0;
        state.restartAttempts = 0;
        return;
      }

      state.failedHealthChecks += 1;
      console.warn(
        "[" + state.name + "] verificação de saúde falhou (" +
        state.failedHealthChecks + "/3).",
      );

      if (state.failedHealthChecks >= 3) {
        console.error(
          "[" + state.name + "] sem resposta saudável. Reiniciando processo.",
        );
        const child = state.child;
        child?.kill("SIGTERM");
        setTimeout(() => {
          if (state.child === child) child.kill("SIGKILL");
        }, 4000).unref();
      }
    } finally {
      state.checking = false;
    }
  }, 10000);
}

async function main() {
  console.log("KAEL 1.1 — inicialização e supervisão local");
  ensureDependencies();

  if (await backendHealthy()) {
    console.log("[backend] já está saudável na porta 8000; vou reutilizá-lo.");
  } else {
    if (await portIsOpen(8000)) {
      throw new Error(
        "A porta 8000 está ocupada, mas /health não confirmou a KAEL. " +
        "Não vou encerrar esse processo automaticamente.",
      );
    }

    const backend = createService({
      name: "backend",
      command: python,
      args: [
        "-m", "uvicorn", "main:app",
        "--host", "0.0.0.0",
        "--port", "8000",
        "--reload",
      ],
      cwd: backendDir,
      probe: backendHealthy,
    });
    await waitUntilHealthy(backend, 60000);
    monitorHealth(backend);
    console.log("[backend] saudável em http://127.0.0.1:8000/health");
  }

  if (await frontendResponding()) {
    console.log("[frontend] já responde na porta 3000; vou reutilizá-lo.");
  } else {
    if (await portIsOpen(3000)) {
      throw new Error(
        "A porta 3000 está ocupada, mas o frontend não respondeu. " +
        "Não vou encerrar esse processo automaticamente.",
      );
    }

    const frontend = createService({
      name: "frontend",
      command: "npm",
      args: ["run", "dev", "--", "--hostname", "0.0.0.0"],
      cwd: appDir,
      probe: frontendResponding,
    });
    await waitUntilHealthy(frontend, 120000);
    monitorHealth(frontend);
    console.log("[frontend] respondendo em http://127.0.0.1:3000/login");
  }

  console.log(
    "\nKAEL pronta. Mantenha este terminal aberto. " +
    "Os serviços iniciados por este comando serão monitorados e reiniciados " +
    "se o processo cair. Use Ctrl+C para encerrar os dois.",
  );
}

main().catch((error) => {
  console.error("\n[KAEL] " + error.message);
  stopAll(1);
});
