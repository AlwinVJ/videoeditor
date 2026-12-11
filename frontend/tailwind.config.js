/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: "#0B0B10",
        sidebar: "#11121A",
        panel: "#14151F",
        recessed: "#0E0F17",
        surface: "#181A27",
        borderSubtle: "#222436",
        borderDashed: "#2B2E45",
        accent: {
          DEFAULT: "#6D4AFF",
          hover: "#5B38F0",
          soft: "#9B82FF",
        },
        emeraldBrand: "#10B981",
        cyanBrand: "#06B6D4",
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
