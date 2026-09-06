export default function DashLoading() {
  return (
    <div className="grid min-h-[55vh] place-items-center">
      <div className="relative grid place-items-center">
        <span
          aria-hidden
          className="absolute h-16 w-16 rounded-full bg-pine/20 motion-safe:animate-pulse-ring"
        />
        <span className="relative grid h-16 w-16 place-items-center rounded-2xl border border-border bg-card p-2.5 shadow-ambient">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-mark.png" alt="" width={44} height={44} className="h-full w-full object-contain" />
        </span>
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
