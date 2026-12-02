"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

export default function UpdatePasswordPage() {
  const [ready, setReady] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkSession() {
      const supabase = createClient();
      const { data, error } = await supabase.auth.getUser();

      if (!active) return;

      const valid = !error && Boolean(data.user);
      setAuthorized(valid);

      if (!valid) {
        setFeedback("Link inválido ou expirado. Solicite uma nova recuperação.");
      }

      setReady(true);
    }

    void checkSession();

    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !authorized) return;

    if (password.length < 8) {
      setFeedback("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }

    if (password !== confirmPassword) {
      setFeedback("As senhas não coincidem.");
      return;
    }

    setBusy(true);
    setFeedback("");

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password });

      if (error) throw error;

      setCompleted(true);
      setFeedback("Senha atualizada. Você já pode entrar com a nova senha.");
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      setFeedback("Não foi possível atualizar a senha. Solicite um novo link e tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#050b16] px-5 text-white">
      <section className="w-full max-w-md rounded-2xl border border-slate-700 bg-slate-900/80 p-8 shadow-2xl">
        <p className="mb-2 text-sm font-semibold tracking-[0.3em] text-cyan-400">
          KAEL
        </p>

        <h1 className="mb-2 text-2xl font-semibold">Redefinir senha</h1>

        <p className="mb-7 text-sm text-slate-400">
          Crie uma nova senha para acessar sua conta.
        </p>

        {!ready ? (
          <p className="text-sm text-slate-300">Verificando sessão...</p>
        ) : !authorized ? (
          <p role="alert" className="text-sm text-red-300">{feedback}</p>
        ) : completed ? (
          <>
            <p role="status" className="mb-5 text-sm text-emerald-300">{feedback}</p>
            <Link className="text-sm font-semibold text-cyan-400 hover:underline" href="/login">
              Voltar ao login
            </Link>
          </>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <label className="block text-sm text-slate-300">
              Nova senha
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-cyan-400"
              />
            </label>

            <label className="block text-sm text-slate-300">
              Confirmar nova senha
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-3 text-white outline-none focus:border-cyan-400"
              />
            </label>

            {feedback && (
              <p role="alert" className="text-sm text-red-300">{feedback}</p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-cyan-500 px-4 py-3 font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {busy ? "Atualizando..." : "Salvar nova senha"}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
