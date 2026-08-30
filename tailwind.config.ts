import type { Config } from "tailwindcss";

// Slimmed palette from the Phase 1 brief so the dashboard reads as one system from day one.
export default {
  content: ["./src/app/**/*.{ts,tsx}", "./src/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        pine: { DEFAULT: "#1f5d4c", bright: "#2f8368" },
        ink: { DEFAULT: "#16211e", muted: "#556660" },
        line: "#dbe3e0",
        ok: "#2e7d5b",
        warn: "#a9761a",
        crit: "#b03a32",
        airbnb: "#d0685f",
        booking: "#3c5a99",
        manual: "#6a7b74",
      },
      fontFamily: {
        sans: ["Hanken Grotesk", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["Bricolage Grotesque", "Hanken Grotesk", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
    },
  },
  plugins: [],
} satisfies Config;
