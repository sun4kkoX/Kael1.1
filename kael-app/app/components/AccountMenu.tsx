"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ChevronDown,
  KeyRound,
  LogOut,
  Plus,
  Repeat2,
  UserRound,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";

type Feedback = { kind: "success" | "error"; message: string } | null;

export default function AccountMenu() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [busy, setBusy] = useState<"password" | "leave" | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    void supabase.auth.getUser().then(({ data }) => {
      if (!mounted) return;
      setEmail(data.user?.email ?? "");
      setName(String(data.user?.user_metadata?.full_name ?? data.user?.user_metadata?.name ?? ""));
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setEmail(session?.user?.email ?? "");
      setName(String(session?.user?.user_metadata?.full_name ?? session?.user?.user_metadata?.name ?? ""));
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function leaveFor(destination: "/login" | "/login?mode=register") {
    if (busy) return;

    setBusy("leave");
    setFeedback(null);

    const supabase = createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });

    if (error) {
      setFeedback({
        kind: "error",
        message: "Não foi possível encerrar esta sessão. Tente novamente.",
      });
      setBusy(null);
      return;
    }

    setMenuOpen(false);
    setPasswordOpen(false);
    router.replace(destination);
    router.refresh();
  }

  async function updatePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    if (newPassword.length < 8) {
      setFeedback({ kind: "error", message: "A nova senha precisa ter pelo menos 8 caracteres." });
      return;
    }

    if (newPassword !== confirmPassword) {
      setFeedback({ kind: "error", message: "As senhas não coincidem." });
      return;
    }

    setBusy("password");
    setFeedback(null);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword });

      if (error) throw error;

      setFeedback({ kind: "success", message: "Senha alterada com sucesso." });
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setFeedback({
        kind: "error",
        message: "Não foi possível alterar a senha. Tente novamente ou use a recuperação de senha.",
      });
    } finally {
      setBusy(null);
    }
  }

  const initial = (name || email || "K").trim().charAt(0).toUpperCase();
  const displayName = name || (email ? email.split("@")[0] : "Conta KAEL");

  return (
    <div className="accountMenuRoot">
      <button
        type="button"
        className="accountTrigger"
        aria-label="Abrir menu da conta"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Minha conta"
        onClick={() => setMenuOpen((current) => !current)}
      >
        <span>{initial}</span>
        <ChevronDown size={13} />
      </button>

      {menuOpen && (
        <>
          <button
            type="button"
            className="accountMenuBackdrop"
            aria-label="Fechar menu da conta"
            onClick={() => setMenuOpen(false)}
          />
          <section className="accountDropdown" role="menu" aria-label="Opções da conta">
            <div className="accountIdentity">
              <span className="accountIdentityAvatar">{initial}</span>
              <div>
                <strong>{displayName}</strong>
                <small>{email || "Sessão autenticada"}</small>
              </div>
            </div>

            <div className="accountMenuDivider" />

            <button
              type="button"
              className="accountMenuItem"
              role="menuitem"
              disabled={Boolean(busy)}
              onClick={() => {
                setMenuOpen(false);
                setPasswordOpen(true);
                setFeedback(null);
              }}
            >
              <KeyRound size={17} />
              <span>
                <strong>Alterar senha</strong>
                <small>Atualize a senha desta conta</small>
              </span>
            </button>

            <button
              type="button"
              className="accountMenuItem"
              role="menuitem"
              disabled={Boolean(busy)}
              onClick={() => void leaveFor("/login?mode=register")}
            >
              <Plus size={17} />
              <span>
                <strong>Criar outra conta</strong>
                <small>Iniciar um novo cadastro</small>
              </span>
            </button>

            <button
              type="button"
              className="accountMenuItem"
              role="menuitem"
              disabled={Boolean(busy)}
              onClick={() => void leaveFor("/login")}
            >
              <Repeat2 size={17} />
              <span>
                <strong>Trocar de conta</strong>
                <small>Entrar com outro e-mail</small>
              </span>
            </button>

            <div className="accountMenuDivider" />

            <button
              type="button"
              className="accountMenuItem accountMenuExit"
              role="menuitem"
              disabled={Boolean(busy)}
              onClick={() => void leaveFor("/login")}
            >
              <LogOut size={17} />
              <span>
                <strong>{busy === "leave" ? "Saindo..." : "Sair da KAEL"}</strong>
                <small>Encerrar esta sessão neste dispositivo</small>
              </span>
            </button>

            {feedback?.kind === "error" && (
              <p className="accountMenuFeedback accountMenuError" role="alert">{feedback.message}</p>
            )}
          </section>
        </>
      )}

      {passwordOpen && (
        <div
          className="accountDialogBackdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !busy) {
              setPasswordOpen(false);
              setFeedback(null);
            }
          }}
        >
          <section
            className="accountPasswordDialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="accountPasswordTitle"
          >
            <header>
              <div>
                <span className="accountDialogIcon"><KeyRound size={18} /></span>
                <div>
                  <small>SEGURANÇA DA CONTA</small>
                  <h2 id="accountPasswordTitle">Alterar senha</h2>
                </div>
              </div>
              <button
                type="button"
                aria-label="Fechar"
                disabled={Boolean(busy)}
                onClick={() => {
                  setPasswordOpen(false);
                  setFeedback(null);
                }}
              >
                <X size={19} />
              </button>
            </header>

            <p className="accountDialogDescription">
              Defina uma nova senha com pelo menos 8 caracteres.
            </p>

            <form onSubmit={updatePassword}>
              <label>
                Nova senha
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(event) => setNewPassword(event.target.value)}
                  placeholder="Digite a nova senha"
                  disabled={Boolean(busy)}
                />
              </label>

              <label>
                Confirmar nova senha
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  required
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  placeholder="Digite novamente"
                  disabled={Boolean(busy)}
                />
              </label>

              {feedback && (
                <p
                  className={feedback.kind === "success" ? "accountMenuFeedback accountSuccess" : "accountMenuFeedback accountMenuError"}
                  role={feedback.kind === "success" ? "status" : "alert"}
                >
                  {feedback.message}
                </p>
              )}

              <button type="submit" className="accountSavePassword" disabled={Boolean(busy)}>
                {busy === "password" ? "Salvando..." : "Salvar nova senha"}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
