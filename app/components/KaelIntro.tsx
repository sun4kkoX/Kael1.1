"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import styles from "./KaelIntro.module.css";

const INTRO_KEY = "kael-intro-seen";

export default function KaelIntro() {
  const [visible, setVisible] = useState(false);
  const [closing, setClosing] = useState(false);
  const reduced = useReducedMotion() === true;

  useEffect(() => {
    if (sessionStorage.getItem(INTRO_KEY) === "1") return;

    setVisible(true);

    const duration = reduced ? 800 : 4400;
    const closeTimer = window.setTimeout(() => setClosing(true), duration);
    const hideTimer = window.setTimeout(() => {
      sessionStorage.setItem(INTRO_KEY, "1");
      setVisible(false);
    }, duration + 700);

    return () => {
      window.clearTimeout(closeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [reduced]);

  const skip = () => {
    sessionStorage.setItem(INTRO_KEY, "1");
    setClosing(true);
    window.setTimeout(() => setVisible(false), 700);
  };

  if (!visible) return null;

  const draw = (delay: number) => ({
    initial: reduced ? false : { pathLength: 0, opacity: 0.25 },
    animate: { pathLength: 1, opacity: 1 },
    transition: reduced
      ? { duration: 0.01 }
      : { duration: 0.58, delay, ease: "easeInOut" as const },
  });

  return (
    <motion.div
      className={styles.overlay}
      animate={{ opacity: closing ? 0 : 1 }}
      transition={{ duration: 0.65 }}
      aria-label="Abertura da KAEL"
    >
      <div className={styles.glow} />

      <div className={styles.content}>
        <motion.span
          className={styles.eyebrow}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.15 }}
        >
          INTELLIGENCE PLATFORM
        </motion.span>

        <motion.svg
          className={styles.wordmark}
          viewBox="0 0 620 180"
          role="img"
          aria-label="KAEL"
        >
          <motion.path className={styles.path} d="M64 30 V148" {...draw(0)} />
          <motion.path className={styles.path} d="M66 89 L143 30" {...draw(0.34)} />
          <motion.path className={styles.path} d="M66 89 L143 148" {...draw(0.68)} />

          <motion.path className={styles.path} d="M174 148 L220 30 L266 148" {...draw(1.05)} />
          <motion.path className={styles.path} d="M195 101 H245" {...draw(1.58)} />

          <motion.path className={styles.path} d="M382 30 H308 V148 H382" {...draw(1.94)} />
          <motion.path className={styles.path} d="M309 89 H366" {...draw(2.48)} />

          <motion.path className={styles.path} d="M438 30 V148 H520" {...draw(2.84)} />
        </motion.svg>

        <motion.p
          className={styles.tagline}
          initial={reduced ? false : { opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7, delay: 3.55 }}
        >
          Da informação à decisão.
        </motion.p>
      </div>

      <button className={styles.skip} onClick={skip} type="button">
        Pular abertura
      </button>
    </motion.div>
  );
}
