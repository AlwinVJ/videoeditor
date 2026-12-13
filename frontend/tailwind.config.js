/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#0B0908",
        sidebar: "#100E0C",
        panel: "#141210",
        recessed: "#0E0C0A",
        surface: "#1B1714",
        borderSubtle: "#29231F",
        borderDashed: "#3A312B",
        inkPrimary: "#F2EEE8",
        inkSecondary: "#A49B91",
        accent: {
          DEFAULT: "#FF8847",
          hover: "#F57632",
          soft: "#FFA875",
        },
        emeraldBrand: "#34D399",
        cyanBrand: "#38BDF8",
      },
      fontFamily: {
        sans: [
          '"Plus Jakarta Sans"',
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI"',
          "sans-serif",
        ],
        serif: ['"Instrument Serif"', "Georgia", '"Times New Roman"', "serif"],
        mono: ['"JetBrains Mono"', "ui-monospace", "SFMono-Regular", "monospace"],
      },
    },
  },
  plugins: [],
};
