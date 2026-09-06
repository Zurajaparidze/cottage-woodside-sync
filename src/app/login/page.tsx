"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/components/ui";
import { cn } from "@/components/ds";

const field =
  "w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-ink outline-none transition-colors focus:border-pine";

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
    <main className="grid min-h-screen place-items-center bg-linen px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border bg-card p-7 shadow-ambient"
      >
        <div className="flex flex-col items-center text-center">
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-linen p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-login.png" alt="Cottage Woodside" width={40} height={40} className="h-full w-full object-contain" />
          </span>
          <h1 className="mt-4 font-display text-xl font-medium text-ink">Cottage Woodside</h1>
          <p className="mt-1 text-sm text-ink-muted">Sign in to manage calendar synchronisation.</p>
        </div>

        <div className="mt-6 space-y-3">
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">Email</span>
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={field}
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.1em] text-ink-subtle">
              Password
            </span>
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
            />
          </label>
        </div>

        {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}

        <button
          type="submit"
          disabled={pending}
          className={cn(
            "mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-pine px-3.5 py-2.5 text-sm font-semibold text-cream transition-colors hover:bg-pine-hover",
            pending && "opacity-60",
          )}
        >
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
