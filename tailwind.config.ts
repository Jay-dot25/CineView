import type { Config } from "tailwindcss";

/**
 * CineView design tokens.
 *
 * Palette: matte charcoal + warm stone/paper surfaces, one muted cinema-crimson
 * accent, and a restrained slate neutral ramp. No neon, no purple, no pastel
 * gradients. Radii stay architectural (2-6px). Shadows are single, low-alpha
 * elevation shadows rather than glows.
 */
const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        /* Dark theatre surfaces */
        ink: {
          950: "#0E0F11",
          900: "#111214",
          800: "#18191C",
          700: "#202226",
          600: "#2A2D32",
          500: "#3A3E45",
        },
        /* Warm stone / paper surfaces for light mode */
        paper: {
          50: "#FBFAF7",
          100: "#F5F3EE",
          200: "#ECEAE3",
          300: "#DFDCD2",
          400: "#C8C4B8",
        },
        /* Single primary accent: muted cinema crimson */
        crimson: {
          400: "#C4645E",
          500: "#AE4B45",
          600: "#94403B",
          700: "#783532",
        },
        /* Slate neutral ramp for text + borders */
        slate: {
          50: "#F7F8F9",
          100: "#EDEFF2",
          200: "#DCE0E5",
          300: "#BFC5CD",
          400: "#8C949F",
          500: "#666E79",
          600: "#4A515A",
          700: "#363B42",
          800: "#24282D",
        },
        /* Functional status only (never decorative) */
        ok: "#4F7D5C",
        warn: "#9A7B3F",
        alert: "#A4544C",
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      borderRadius: {
        none: "0",
        sm: "2px",
        DEFAULT: "3px",
        md: "4px",
        lg: "6px",
      },
      boxShadow: {
        /* Single elevation levels. No glow, no colored halos. */
        flat: "0 1px 0 0 rgba(0,0,0,0.04)",
        raised: "0 1px 2px rgba(12,14,17,0.06), 0 1px 1px rgba(12,14,17,0.04)",
        overlay: "0 8px 24px rgba(12,14,17,0.18)",
        panel: "0 16px 40px rgba(0,0,0,0.42)",
      },
      transitionDuration: {
        DEFAULT: "140ms",
      },
    },
  },
  plugins: [],
};

export default config;
