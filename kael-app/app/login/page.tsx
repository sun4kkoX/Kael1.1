"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  ShieldCheck,
} from "lucide-react";
import "./login.css";

type LoginResponse = {
  detail?: string;
};

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });

      const payload: LoginResponse | null = await response
        .json()
        .catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof payload?.detail === "string"
            ? payload.detail
            : "Não foi possível entrar. Tente novamente.",
        );
      }

      window.location.assign("/");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Falha de conexão. Verifique sua internet e tente novamente.",
      );
      setBusy(false);
    }
  }

  return (
    <main className="kael-login-page">
      <div className="kael-login-atmosphere" aria-hidden="true">
        <span className="kael-login-orb kael-login-orb-one" />
        <span className="kael-login-orb kael-login-orb-two" />
        <span className="kael-login-grid" />
      </div>

      <section className="kael-login-card" aria-labelledby="kael-login-title">
        <div className="kael-login-brand">
          <span className="kael-login-mark" aria-hidden="true">K</span>
          <span>
            <strong>KAEL</strong>
            <small>INTELLIGENCE WORKSPACE</small>
          </span>
        </div>

        <div className="kael-login-eyebrow">
          <i />
          ACESSO AO WORKSPACE
        </div>

        <h1 id="kael-login-title">
          Entre no seu <em>workspace.</em>
        </h1>
        <p className="kael-login-description">
          Use suas credenciais autorizadas para acessar as ferramentas e
          operações protegidas da KAEL.
        </p>

        <form className="kael-login-form" onSubmit={handleSubmit}>
          <label htmlFor="kael-login-email">E-mail</label>
          <input
            id="kael-login-email"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            maxLength={254}
            placeholder="seu@email.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            disabled={busy}
          />

          <div className="kael-login-password-label">
            <label htmlFor="kael-login-password">Senha</label>
          </div>
          <div className="kael-login-password-field">
            <LockKeyhole size={16} aria-hidden="true" />
            <input
              id="kael-login-password"
              type={showPassword ? "text" : "password"}
              name="password"
              autoComplete="current-password"
              maxLength={1024}
              placeholder="Digite sua senha"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              disabled={busy}
            />
            <button
              type="button"
              className="kael-login-visibility"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
              aria-pressed={showPassword}
              disabled={busy}
            >
              {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>

          {error && (
            <p className="kael-login-error" role="alert">
              {error}
            </p>
          )}

          <button
            className="kael-login-submit"
            type="submit"
            disabled={busy || !email.trim() || !password}
          >
            {busy ? "Verificando acesso..." : "Entrar na KAEL"}
            {!busy && <ArrowRight size={17} />}
          </button>
        </form>

        <div className="kael-login-security">
          <ShieldCheck size={17} />
          <span>
            <strong>Autenticação protegida</strong>
            <small>O acesso é validado pelo servidor. A interface não concede permissões administrativas.</small>
          </span>
        </div>

        <footer className="kael-login-footer">
          KAEL 1.1 <i /> INTELIGÊNCIA OPERACIONAL
        </footer>
      </section>
    </main>
  );
}
