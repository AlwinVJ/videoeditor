/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#0b0d14",
        panel: "#141622",
        recessed: "#10121c",
        surface: "#0d0f17",
        borderSubtle: "#22263a",
        borderDashed: "#282d44",
        accent: {
          DEFAULT: "#7c5cfc",
          hover: "#6c5ce7",
          soft: "#a78bfa",
        },
        emeraldBrand: "#10b981",
        cyanBrand: "#06b6d4",
      },
      fontFamily: {
        sans: [
          "Inter",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
