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
const externalMonitors = new Set();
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

  for (const timer of externalMonitors) clearInterval(timer);
  externalMonitors.clear();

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


function monitorPreviouslyRunning(config, port) {
  const watcher = { failures: 0, checking: false, timer: null };

  watcher.timer = setInterval(async () => {
    if (stopping || watcher.checking) return;
    watcher.checking = true;

    try {
      if (await config.probe()) {
        watcher.failures = 0;
        return;
      }

      watcher.failures += 1;
      if (watcher.failures < 3) return;

      if (await portIsOpen(port)) {
        if (watcher.failures === 3) {
          console.warn(
            "[" + config.name + "] não responde, mas a porta " + port +
            " continua ocupada. Não vou encerrar um processo desconhecido.",
          );
        }
        return;
      }

      clearInterval(watcher.timer);
      externalMonitors.delete(watcher.timer);
      console.warn(
        "[" + config.name + "] parou. Iniciando recuperação automática.",
      );

      const recovered = createService(config);
      await waitUntilHealthy(recovered, config.timeoutMs);
      monitorHealth(recovered);
    } catch (error) {
      console.error(
        "[" + config.name + "] falha na recuperação: " +
        (error instanceof Error ? error.message : String(error)),
      );
      stopAll(1);
    } finally {
      watcher.checking = false;
    }
  }, 10000);
  externalMonitors.add(watcher.timer);
}

async function ensureService(config, port) {
  if (await config.probe()) {
    console.log(
      "[" + config.name + "] já está respondendo na porta " +
      port + "; vou monitorá-lo sem encerrar seu processo.",
    );
    monitorPreviouslyRunning(config, port);
    return;
  }

  if (await portIsOpen(port)) {
    throw new Error(
      "A porta " + port + " está ocupada, mas " + config.name +
      " não respondeu ao teste de saúde. Não vou encerrar esse processo.",
    );
  }

  const service = createService(config);
  await waitUntilHealthy(service, config.timeoutMs);
  monitorHealth(service);
  console.log(
    "[" + config.name + "] saudável na porta " + port + ".",
  );
}

async function main() {
  console.log("KAEL 1.1 — inicialização e supervisão local");
  ensureDependencies();

  await ensureService({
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
    timeoutMs: 60000,
  }, 8000);

  await ensureService({
    name: "frontend",
    command: process.execPath,
    args: [
      resolve(appDir, "node_modules/next/dist/bin/next"),
      "dev",
      "--hostname",
      "0.0.0.0",
    ],
    cwd: appDir,
    probe: frontendResponding,
    timeoutMs: 120000,
  }, 3000);

  console.log(
    "\nKAEL pronta. Este supervisor monitora as portas 3000 e 8000 e tenta " +
    "recuperar automaticamente os serviços quando os processos param. " +
    "Deixe este terminal aberto. Para encerrar, use o botão de encerrar " +
    "terminal do Codespaces.",
  );
}

main().catch((error) => {
  console.error("\n[KAEL] " + error.message);
  stopAll(1);
});
