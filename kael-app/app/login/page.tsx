"use client";

import { Suspense, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
  UserRound,
} from "lucide-react";
import styles from "./login.module.css";
import { createClient } from "@/lib/supabase/client";

type Mode = "login" | "register" | "recover";

const LEGAL_TERMS_VERSION = "0.2-draft-2026-12-06";
const LEGAL_PRIVACY_VERSION = "0.2-draft-2026-12-06";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<Mode>(searchParams.get("mode") === "register" ? "register" : "login");
  const [showPassword, setShowPassword] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [acknowledgedTerms, setAcknowledgedTerms] = useState(false);
  const [acknowledgedPrivacy, setAcknowledgedPrivacy] = useState(false);


  function changeMode(nextMode: Mode) {
    setMode(nextMode);
    setFeedback("");
    setShowPassword(false);
    setAcknowledgedTerms(false);
    setAcknowledgedPrivacy(false);
  }


async function handleSubmit(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (isSubmitting) return;

  const formData = new FormData(event.currentTarget);
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  const company = String(formData.get("company") ?? "").trim();

  setFeedback("");
  setIsSubmitting(true);

  try {
    if (mode === "login") {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
        cache: "no-store",
      });

      if (response.status === 429) {
        const result = await response.json().catch(() => null);
        setFeedback(
          result?.code === "LOGIN_TEMPORARILY_BLOCKED"
            ? "Foram atingidas 10 tentativas incorretas. Por segurança, aguarde 1 hora antes de tentar novamente."
            : "O serviço recebeu muitas tentativas. Aguarde um pouco e tente novamente."
        );
        return;
      }

      if (response.status === 401) {
        setFeedback("E-mail ou senha incorretos.");
        return;
      }

      if (!response.ok) {
        setFeedback("A autenticação está temporariamente indisponível. Tente novamente.");
        return;
      }

      router.replace("/");
      router.refresh();
      return;
    }

    const supabase = createClient();

    if (mode === "recover") {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/auth/callback?next=/update-password`,
      });
      if (error) throw error;
      setFeedback("Se o e-mail estiver cadastrado, você receberá instruções de recuperação.");
      return;
    }

    if (mode === "register") {
      if (!name || !company || password.length < 8) {
        setFeedback("Preencha seus dados e utilize uma senha com pelo menos 8 caracteres.");
        return;
      }

      if (!acknowledgedTerms || !acknowledgedPrivacy) {
        setFeedback("Confirme que leu e está ciente das duas minutas para continuar.");
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: name,
            company,
            kael_legal_acknowledgement: {
              accepted: true,
              action: "draft_acknowledgement",
              terms_version: LEGAL_TERMS_VERSION,
              privacy_version: LEGAL_PRIVACY_VERSION,
            },
          },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/`,
        },
      });

      if (error) throw error;
      if (data.session) {
        router.push("/");
        return;
      }

      setFeedback("Cadastro iniciado. Confira seu e-mail para confirmar a conta.");
      return;
    }

  } catch {
    setFeedback(
      mode === "login"
        ? "Não foi possível entrar. Confira seu e-mail e senha."
        : mode === "register"
          ? "Não foi possível criar a conta. Confira os dados e tente novamente."
          : "Não foi possível iniciar a recuperação. Tente novamente."
    );
  } finally {
    setIsSubmitting(false);
  }
}

  const isRegister = mode === "register";
  const isRecover = mode === "recover";

  return (
    <main className={styles.page}>
      <div className={styles.ambient} aria-hidden="true">
        <div className={styles.glowOne} />
        <div className={styles.glowTwo} />
        <div className={styles.glassOrb} />
        <div className={styles.lightLine} />
      </div>

      <header className={styles.topbar}>
        <a href="/login" className={styles.brand} aria-label="KAEL início">
          <span className={styles.brandSymbol}>K</span>
          <span className={styles.brandText}>
            <strong>KAEL</strong>
            <small>INTELLIGENCE PLATFORM</small>
          </span>
        </a>

        <span className={styles.topbarLabel}>
          <span className={styles.onlineDot} />
          AMBIENTE SEGURO
        </span>
      </header>

      <section className={styles.layout}>
        <div className={styles.presentation}>
          <div className={styles.eyebrow}>
            <Sparkles size={15} />
            INTELIGÊNCIA PARA NEGÓCIOS
          </div>

          <h1>
            Da informação
            <br />
            à <span>decisão.</span>
          </h1>

          <p className={styles.description}>
            Uma nova forma de organizar dados, compreender resultados
            e transformar informações em decisões empresariais.
          </p>

          <div className={styles.features}>
            <div className={styles.feature}>
              <span className={styles.featureIcon}>
                <ShieldCheck size={19} />
              </span>
              <span>
                <strong>Precisão em primeiro lugar</strong>
                <small>Informações baseadas nos seus dados.</small>
              </span>
            </div>

            <div className={styles.feature}>
              <span className={styles.featureIcon}>
                <Building2 size={19} />
              </span>
              <span>
                <strong>Inteligência empresarial</strong>
                <small>Organização, análise e visão operacional.</small>
              </span>
            </div>
          </div>

          <div className={styles.presentationFooter}>
            <span className={styles.footerLine} />
            <span>TECNOLOGIA • DADOS • DECISÕES</span>
          </div>
        </div>

        <section className={styles.loginCard}>
          <div className={styles.cardReflection} aria-hidden="true" />

          <div className={styles.cardContent}>
            <div className={styles.cardLogo}>
              <span>K</span>
            </div>

            <div className={styles.cardHeading}>
              <span className={styles.cardEyebrow}>
                {isRecover ? "RECUPERAÇÃO DE ACESSO" : "BEM-VINDO À KAEL"}
              </span>

              <h2>
                {isRecover
                  ? "Recupere seu acesso"
                  : isRegister
                    ? "Crie sua conta"
                    : "Acesse sua conta"}
              </h2>

              <p>
                {isRecover
                  ? "Informe seu e-mail para iniciar a recuperação."
                  : isRegister
                    ? "Comece a organizar a inteligência do seu negócio."
                    : "Entre para continuar no seu ambiente de trabalho."}
              </p>
            </div>

            <form className={styles.form} onSubmit={handleSubmit} aria-busy={isSubmitting}>
              {isRegister && (
                <>
                  <label className={styles.field}>
                    <span>Nome completo</span>
                    <div className={styles.inputWrap}>
                      <UserRound size={18} />
                      <input
                        type="text"
                        name="name"
                        placeholder="Seu nome"
                        autoComplete="name"
                        required
                      />
                    </div>
                  </label>

                  <label className={styles.field}>
                    <span>Empresa</span>
                    <div className={styles.inputWrap}>
                      <Building2 size={18} />
                      <input
                        type="text"
                        name="company"
                        placeholder="Nome da empresa"
                        autoComplete="organization"
                        required
                      />
                    </div>
                  </label>

                  <label className={styles.legalConsent}>
                    <input
                      type="checkbox"
                      checked={acknowledgedTerms}
                      onChange={(event) => setAcknowledgedTerms(event.target.checked)}
                      required
                    />
                    <span>
                      Li e estou ciente da minuta dos{" "}
                      <a
                        href="https://github.com/sun4kkoX/Kael1.1/blob/kael/security-hardening-phase1/docs/legal/termos-de-uso.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Termos de Uso (v0.2)
                      </a>.
                    </span>
                  </label>

                  <label className={styles.legalConsent}>
                    <input
                      type="checkbox"
                      checked={acknowledgedPrivacy}
                      onChange={(event) => setAcknowledgedPrivacy(event.target.checked)}
                      required
                    />
                    <span>
                      Li e estou ciente da minuta da{" "}
                      <a
                        href="https://github.com/sun4kkoX/Kael1.1/blob/kael/security-hardening-phase1/docs/legal/politica-de-privacidade.md"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Política de Privacidade (v0.2)
                      </a>.
                    </span>
                  </label>

                  <p className={styles.legalDraftNote} role="note">
                    Estes documentos ainda são minutas. Este registro confirma apenas ciência das versões preliminares, não o aceite jurídico final. A versão definitiva será apresentada para aceite antes da oferta pública.
                  </p>
                </>
              )}

              <label className={styles.field}>
                <span>E-mail</span>
                <div className={styles.inputWrap}>
                  <Mail size={18} />
                  <input
                    type="email"
                    name="email"
                    placeholder="seu@email.com"
                    autoComplete="email"
                    required
                  />
                </div>
              </label>

              {!isRecover && (
                <label className={styles.field}>
                  <span>Senha</span>
                  <div className={styles.inputWrap}>
                    <LockKeyhole size={18} />
                    <input
                      type={showPassword ? "text" : "password"}
                      name="password"
                      placeholder="Sua senha"
                      autoComplete={isRegister ? "new-password" : "current-password"}
                      minLength={8}
                      required
                    />
                    <button
                      type="button"
                      className={styles.passwordToggle}
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </label>
              )}

              {!isRegister && !isRecover && (
                <div className={styles.formOptions}>
                  <label className={styles.remember}>
                    <input type="checkbox" />
                    <span>Manter conectado</span>
                  </label>

                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => changeMode("recover")}
                  >
                    Esqueceu a senha?
                  </button>
                </div>
              )}

              <button type="submit" className={styles.submitButton} disabled={isSubmitting}>
                <span>
                  {isRecover
                    ? "Continuar"
                    : isRegister
                      ? "Criar minha conta"
                      : "Entrar na KAEL"}
                </span>
                <ArrowRight size={19} />
              </button>

              {feedback && (
                <p className={styles.feedback} role="status">
                  {feedback}
                </p>
              )}
            </form>

            {!isRecover && (
              <>
                <div className={styles.separator}>
                  <span />
                  <small>OU CONTINUE COM</small>
                  <span />
                </div>

                <button
                  type="button"
                  className={styles.googleButton}
                  onClick={() =>
                    setFeedback("O acesso com Google será conectado na etapa de autenticação.")
                  }
                >
                  <span className={styles.googleMark}>G</span>
                  Continuar com Google
                </button>
              </>
            )}

            <div className={styles.cardBottom}>
              {isRecover ? (
                <button
                  type="button"
                  className={styles.backButton}
                  onClick={() => changeMode("login")}
                >
                  <ArrowLeft size={16} />
                  Voltar para o login
                </button>
              ) : (
                <p>
                  {isRegister ? "Já possui uma conta?" : "Ainda não tem uma conta?"}
                  <button
                    type="button"
                    className={styles.textButton}
                    onClick={() => changeMode(isRegister ? "login" : "register")}
                  >
                    {isRegister ? "Entrar" : "Criar conta"}
                  </button>
                </p>
              )}
            </div>
          </div>
        </section>
      </section>

      <footer className={styles.pageFooter}>
        <span>© 2026 KAEL INTELLIGENCE PLATFORM</span>
        <span className={styles.footerSecurity}>
          <ShieldCheck size={14} />
          AMBIENTE PROTEGIDO
        </span>
      </footer>
    </main>
  );
}


export default function LoginPage() {
  return (
    <Suspense fallback={<main className={styles.page} aria-busy="true" />}>
      <LoginForm />
    </Suspense>
  );
}
