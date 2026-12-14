"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { authenticate } from "@/app/helper/authenticate";
import styles from "./MapCommunity.module.css";

export default function MapAccount({ onSignedIn }: { onSignedIn: () => void }) {
  const { data: session, status } = useSession();
  const [register, setRegister] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await authenticate(String(data.get("email")).trim(), String(data.get("password")), register);
      router.refresh();
      onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  if (status === "loading") return <p>Checking your account…</p>;
  if (session?.user?.email) return (
    <>
      <p>Signed in as <strong>{session.user.email}</strong></p>
      <button className={styles.secondary} onClick={async () => {
        await signOut({ redirect: false });
        router.refresh();
      }}>Sign out</button>
    </>
  );

  return (
    <form className={styles.stack} onSubmit={submit}>
      <div className={styles.tabs}>
        {["Sign in", "Create account"].map((label, i) => (
          <button type="button" key={label} aria-pressed={register === !!i} disabled={busy}
            onClick={() => { setRegister(!!i); setError(""); }}>{label}</button>
        ))}
      </div>
      <label>Email address<input required name="email" type="email" autoComplete="email" /></label>
      <label>Password<input required name="password" type="password"
        autoComplete={register ? "new-password" : "current-password"} /></label>
      {error && <p role="alert">{error}</p>}
      <button className={styles.primary} type="submit" disabled={busy}>
        {busy ? "Please wait…" : register ? "Create account" : "Sign in"}
      </button>
    </form>
  );
}
