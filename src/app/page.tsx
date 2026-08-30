export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-6 py-16 font-sans">
      <p className="text-xs font-semibold uppercase tracking-widest text-ink-muted">Phase 2 · project setup</p>
      <h1 className="mt-2 font-display text-3xl font-bold text-pine">Cottage Woodside — Sync Engine</h1>
      <p className="mt-3 text-ink-muted">
        Scaffold only. The operator dashboard is built in Phase 6; ingestion in Phase 3.
      </p>
      <ul className="mt-6 space-y-1 text-sm">
        <li>
          <code className="font-mono">GET /api/health</code> — service &amp; database health
        </li>
      </ul>
    </main>
  );
}
