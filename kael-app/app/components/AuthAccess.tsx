"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  LockKeyhole,
  LogOut,
  ShieldCheck,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import "./auth-access.css";

type LoginPayload = {
  code?: string;
  detail?: string;
};

type AuthAccessProps = {
  open: boolean;
  onClose: () => void;
  onAuthenticated: () => void;
  onSessionChange: (authenticated: boolean) => void;
};

function getLoginError(payload: LoginPayload | null, status: number) {
  if (payload?.code === "AUTH_CONFIGURATION_MISSING") {
    return "A autenticação ainda não está configurada neste ambiente. Confira as variáveis privadas do servidor.";
  }

  if (payload?.code === "AUTH_GUARD_UNAVAILABLE") {
    return "A proteção de tentativas de acesso está temporariamente indisponível. Tente novamente em instantes.";
  }

  if (payload?.code === "AUTH_PROVIDER_UNAVAILABLE") {
    return "O serviço de autenticação está indisponível no momento. Tente novamente em instantes.";
  }

  if (payload?.code === "AUTH_PROVIDER_RATE_LIMITED") {
    return "O serviço de autenticação recebeu muitas solicitações. Aguarde um pouco e tente novamente.";
  }

  if (payload?.detail) return payload.detail;
  if (status === 429) return "Muitas tentativas. Aguarde antes de tentar novamente.";
  if (status >= 500) return "Não foi possível autenticar neste momento. Tente novamente em instantes.";
  return "Não foi possível entrar. Confira suas credenciais.";
}

export default function AuthAccess({
  open,
  onClose,
  onAuthenticated,
  onSessionChange,
}: AuthAccessProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [authenticated, setAuthenticated] = useState(false);
  const [accountEmail, setAccountEmail] = useState("");

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;

      if (sessionError) {
        setError("Não foi possível conferir a sessão agora. Você ainda pode tentar entrar.");
        return;
      }

      const session = data.session;
      const isAuthenticated = Boolean(session);
      setAuthenticated(isAuthenticated);
      setAccountEmail(session?.user.email ?? "");
      onSessionChange(isAuthenticated);
      if (isAuthenticated) {
        window.dispatchEvent(new Event("kael-session-ready"));
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;

      const isAuthenticated = Boolean(session);
      setAuthenticated(isAuthenticated);
      setAccountEmail(session?.user.email ?? "");
      onSessionChange(isAuthenticated);
      if (isAuthenticated) {
        window.dispatchEvent(new Event("kael-session-ready"));
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [onSessionChange]);

  useEffect(() => {
    if (!open) return;

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose();
    }

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, busy, onClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-KAEL-Login-Intent": "kael-ui-v1",
        },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          email: email.trim(),
          password,
        }),
      });

      const payload: LoginPayload | null = await response
        .json()
        .catch(() => null);

      if (!response.ok) {
        throw new Error(getLoginError(payload, response.status));
      }

      setAuthenticated(true);
      setAccountEmail(email.trim());
      setPassword("");
      setNotice("Acesso liberado. A operação protegida já pode ser repetida.");
      onSessionChange(true);
      onAuthenticated();
      window.dispatchEvent(new Event("kael-session-ready"));
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Falha de conexão. Verifique sua internet e tente novamente.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (busy) return;

    setBusy(true);
    setError("");
    setNotice("");

    try {
      const supabase = createClient();
      const { error: signOutError } = await supabase.auth.signOut();

      if (signOutError) {
        throw new Error("Não foi possível encerrar a sessão. Tente novamente.");
      }

      setAuthenticated(false);
      setAccountEmail("");
      onSessionChange(false);
      setNotice("Sessão encerrada.");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível sair.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="ka-auth-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <section
        className="ka-auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ka-auth-title"
      >
        <button
          type="button"
          className="ka-auth-close"
          onClick={onClose}
          disabled={busy}
          aria-label="Fechar acesso"
        >
          <X size={18} />
        </button>

        <div className="ka-auth-brand">
          <span className="ka-auth-mark">K</span>
          <span>
            <strong>KAEL</strong>
            <small>ACESSO SEGURO</small>
          </span>
        </div>

        {authenticated ? (
          <>
            <div className="ka-auth-eyebrow"><i /> SESSÃO ATIVA</div>
            <h2 id="ka-auth-title">Sua conta está <em>conectada.</em></h2>
            <p className="ka-auth-description">
              {accountEmail || "Sua sessão KAEL está ativa neste navegador."}
            </p>

            {notice && <p className="ka-auth-success"><CheckCircle2 size={15} />{notice}</p>}
            {error && <p className="ka-auth-error" role="alert">{error}</p>}

            <div className="ka-auth-account-actions">
              <button type="button" className="ka-auth-primary" onClick={onClose}>
                Continuar <ArrowRight size={16} />
              </button>
              <button type="button" className="ka-auth-signout" onClick={handleSignOut} disabled={busy}>
                <LogOut size={15} /> Encerrar sessão
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="ka-auth-eyebrow"><i /> IDENTIDADE E PERMISSÕES</div>
            <h2 id="ka-auth-title">Continue no seu <em>workspace.</em></h2>
            <p className="ka-auth-description">
              Entre para liberar planilhas, documentos e recursos protegidos. A KAEL valida suas permissões no servidor.
            </p>

            <form className="ka-auth-form" onSubmit={handleSubmit}>
              <label htmlFor="ka-auth-email">E-mail</label>
              <input
                id="ka-auth-email"
                type="email"
                autoComplete="username"
                inputMode="email"
                maxLength={254}
                placeholder="seu@email.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                disabled={busy}
              />

              <label htmlFor="ka-auth-password">Senha</label>
              <div className="ka-auth-password">
                <LockKeyhole size={16} />
                <input
                  id="ka-auth-password"
                  type={showPassword ? "text" : "password"}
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
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  aria-pressed={showPassword}
                  disabled={busy}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </div>

              {error && <p className="ka-auth-error" role="alert">{error}</p>}

              <button
                className="ka-auth-primary"
                type="submit"
                disabled={busy || !email.trim() || !password}
              >
                {busy ? "Verificando acesso..." : "Entrar na KAEL"}
                {!busy && <ArrowRight size={16} />}
              </button>
            </form>

            <div className="ka-auth-security">
              <ShieldCheck size={17} />
              <span>
                <strong>Proteção ativa</strong>
                <small>Autenticação, sessão e permissões são verificadas no servidor.</small>
              </span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
