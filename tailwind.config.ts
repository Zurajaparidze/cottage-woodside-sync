import type { Config } from "tailwindcss";

// Cottage Woodside design system — modern boutique hospitality.
// All values are CSS variables defined in src/app/globals.css.
export default {
  content: ["./src/app/**/*.{ts,tsx}", "./src/components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // dark surfaces
        charcoal: "var(--charcoal)",
        pine: { DEFAULT: "var(--pine)", hover: "var(--pine-hover)", 700: "var(--charcoal)" },

        // sage family — moss for text-bearing blocks, sage for accents only
        moss: { DEFAULT: "var(--moss)", hover: "var(--moss-hover)" },
        sage: { DEFAULT: "var(--sage)", hover: "var(--sage-hover)", wash: "var(--sage-wash)" },

        // light ground + cards
        linen: "var(--linen)",
        card: "var(--card)",
        border: "var(--border)",

        // highlight accents
        terracotta: "var(--terracotta)",
        ochre: "var(--ochre)",
        danger: "var(--danger)",

        // text
        ink: { DEFAULT: "var(--ink)", muted: "var(--ink-muted)", subtle: "var(--ink-subtle)" },
        cream: { DEFAULT: "var(--cream)", muted: "var(--cream-muted)", subtle: "var(--cream-subtle)" },

        // channels
        channel: {
          airbnb: "var(--channel-airbnb)",
          booking: "var(--channel-booking)",
          manual: "var(--channel-manual)",
        },

        // ---- legacy aliases (existing pages keep working until Phase 5) ----
        bg: "var(--linen)",
        surface: "var(--card)",
        "surface-sunken": "var(--card-sunken)",
        line: "var(--border)",
        ok: "var(--sage)",
        warn: "var(--ochre)",
        crit: "var(--danger)",
        airbnb: "var(--channel-airbnb)",
        booking: "var(--channel-booking)",
        "ink-on-brand": "var(--cream)",
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "sans-serif"],
        display: ["Fraunces", "Georgia", "'Times New Roman'", "serif"],
        mono: ["'JetBrains Mono'", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      borderRadius: {
        xl: "0.75rem",
        "2xl": "1rem",
        "3xl": "1.5rem",
      },
      boxShadow: {
        ambient: "0 12px 40px rgba(22,36,30,0.07)",
        "ambient-lg": "0 24px 70px rgba(22,36,30,0.10)",
      },
      keyframes: {
        "pulse-ring": {
          "0%": { transform: "scale(0.8)", opacity: "0.6" },
          "70%": { transform: "scale(2.2)", opacity: "0" },
          "100%": { transform: "scale(2.2)", opacity: "0" },
        },
      },
      animation: {
        "pulse-ring": "pulse-ring 2s cubic-bezier(0.4,0,0.6,1) infinite",
      },
    },
  },
  plugins: [],
} satisfies Config;
