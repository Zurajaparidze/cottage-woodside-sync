"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, Button, Field, inputCls } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await apiFetch("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setPending(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm">
        <div className="mb-1 flex items-center gap-2">
          <svg width="24" height="18" viewBox="0 0 26 20" fill="none" aria-hidden className="text-pine">
            <path d="M4 19 L4 8 L7 5 L10 8 L10 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 19 L11 4 L14.5 1 L18 4 L18 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <path d="M19 19 L19 9 L21.5 6.5 L24 9 L24 19 Z" stroke="currentColor" strokeWidth="1.5" />
            <line x1="1" y1="19" x2="26" y2="19" stroke="currentColor" strokeWidth="1.5" />
          </svg>
          <h1 className="font-display text-lg font-bold text-ink">Cottage Woodside — Sync</h1>
        </div>
        <p className="mb-5 text-sm text-ink-muted">Sign in to manage calendar synchronisation.</p>

        <div className="space-y-3">
          <Field label="Email">
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputCls}
            />
          </Field>
          <Field label="Password">
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputCls}
            />
          </Field>
        </div>

        {error ? <p className="mt-3 text-sm text-crit">{error}</p> : null}

        <Button type="submit" variant="primary" size="md" loading={pending} className="mt-5 w-full">
          Sign in
        </Button>
      </form>
    </main>
  );
}
