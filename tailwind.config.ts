import { transform } from "next/dist/build/swc"
import type { Config } from "tailwindcss"

const config = {
  darkMode: ["class"],
  content: [
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './app/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
	],
  prefix: "",
  theme: {
    container: {
      center: true,
      padding: "2rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      spacing: { nav: "var(--nav-height)" },
      minHeight: { touch: "var(--touch-target)" },
      minWidth: { touch: "var(--touch-target)" },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
          hover: "hsl(var(--primary-hover))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        status: {
          pending: {
            DEFAULT: "hsl(var(--status-pending))",
            foreground: "hsl(var(--status-pending-foreground))",
            border: "hsl(var(--status-pending-border))",
          },
          shipped: {
            DEFAULT: "hsl(var(--status-shipped))",
            foreground: "hsl(var(--status-shipped-foreground))",
            border: "hsl(var(--status-shipped-border))",
          },
          delivered: {
            DEFAULT: "hsl(var(--status-delivered))",
            foreground: "hsl(var(--status-delivered-foreground))",
            border: "hsl(var(--status-delivered-border))",
          },
        },
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      keyframes: {
        'fade-in': {
          from: {
            opacity: '0',
          },
          to: {
            opacity: '1',
          },
        },
        marquee: {
          "100%":{
            transform: "translateY(-50%)"
          }
        },
        flashing: {
          "0%, 100%" : {opacity: "0.2"},
          "20%": {opacity: "1"},
        }
      },
      animation: {
        marquee: 'marquee var(--marquee-duration) linear infinite',
        'fade-in': 'fade-in 0.5s linear forwards',
        flashing:"flashing 1.4s infinite linear"
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
} satisfies Config

export default config
