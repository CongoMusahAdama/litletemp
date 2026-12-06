"use client";

// App lock: when a PIN is set, the app opens locked and locks again after
// 30 seconds in the background. Unlock with Face ID / fingerprint or the PIN.
import { useCallback, useEffect, useRef, useState } from "react";
import styles from "./AppLock.module.css";
import { api } from "@/lib/api";
import { biometricsEnabled, unlockWithBiometrics } from "@/lib/appLock";

const RELOCK_AFTER_MS = 30 * 1000;
const SESSION_KEY = "lt_unlocked";

function sessionUnlocked() {
  try { return sessionStorage.getItem(SESSION_KEY) === "1"; } catch { return false; }
}
function rememberUnlocked(on: boolean) {
  try {
    if (on) sessionStorage.setItem(SESSION_KEY, "1");
    else sessionStorage.removeItem(SESSION_KEY);
  } catch { /* private mode */ }
}

/** Call right after setting a PIN so the app doesn't lock you out on the spot. */
export function markUnlocked() {
  rememberUnlocked(true);
}

export default function AppLock({ name, pinLength = 0 }: { name: string; pinLength?: number }) {
  const [locked, setLockedState] = useState(() => !sessionUnlocked());
  const setLocked = useCallback((value: boolean) => {
    rememberUnlocked(!value);
    setLockedState(value);
  }, []);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const hiddenAt = useRef(0);
  const bio = biometricsEnabled();

  const tryBiometrics = useCallback(async () => {
    if (!biometricsEnabled()) return;
    if (await unlockWithBiometrics()) {
      setLocked(false);
      setPin("");
      setError("");
    }
  }, [setLocked]);

  // Lock again after time away.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
      } else if (hiddenAt.current && Date.now() - hiddenAt.current > RELOCK_AFTER_MS) {
        setLocked(true);
        setPin("");
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [setLocked]);

  // Offer Face ID as soon as the lock shows.
  useEffect(() => {
    if (locked && bio) void tryBiometrics();
  }, [locked, bio, tryBiometrics]);

  const check = async (value: string) => {
    setChecking(true);
    setError("");
    try {
      await api("/api/me/pin/verify", { method: "POST", body: JSON.stringify({ pin: value }) });
      setLocked(false);
      setPin("");
    } catch (err) {
      setError(err instanceof Error && /too many/i.test(err.message) ? "Too many tries. Wait a few minutes." : "Wrong PIN. Try again.");
      setPin("");
      navigator.vibrate?.(120);
    } finally {
      setChecking(false);
    }
  };

  const press = (digit: string) => {
    if (checking) return;
    const next = (pin + digit).slice(0, 6);
    setPin(next);
    setError("");
    // Check as soon as the full PIN is in (or at 6 digits); otherwise tap ✓.
    if ((pinLength && next.length === pinLength) || next.length === 6) void check(next);
  };

  if (!locked) return null;
  return (
    <div className={styles.lock} role="dialog" aria-label="App locked">
      <div className={styles.top}>
        <span className={styles.icon} aria-hidden="true">🔒</span>
        <h1>Little Temptation</h1>
        <p>{name ? `Welcome back, ${name}` : "Enter your PIN"}</p>
      </div>
      <div className={`${styles.dots} ${error ? styles.shake : ""}`} aria-hidden="true">
        {Array.from({ length: pinLength || Math.max(4, pin.length) }, (_, i) => <span key={i} className={i < pin.length ? styles.dotOn : ""} />)}
      </div>
      <p className={styles.error} aria-live="polite">{checking ? "Checking…" : error}</p>
      <div className={styles.pad}>
        {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
          <button key={d} type="button" onClick={() => press(d)}>{d}</button>
        ))}
        {bio ? (
          <button type="button" className={styles.bio} onClick={() => void tryBiometrics()} aria-label="Unlock with Face ID or fingerprint">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
              <path d="M9 9v1M15 9v1M12 9v4h-1M9.5 15.5a3.5 3.5 0 0 0 5 0" />
            </svg>
          </button>
        ) : <span />}
        <button type="button" onClick={() => press("0")}>0</button>
        {!pinLength && pin.length >= 4 ? (
          <button type="button" className={styles.ok} onClick={() => void check(pin)} aria-label="Unlock">✓</button>
        ) : (
          <button type="button" className={styles.del} onClick={() => setPin((v) => v.slice(0, -1))} aria-label="Delete">⌫</button>
        )}
      </div>
    </div>
  );
}
