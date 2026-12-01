/** @type {import('tailwindcss').Config} */
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // "white" follows the foreground colour so older components written
        // for a dark-only UI (bg-white/5, text-white/70 …) work in both themes.
        white: v('fg'),
        paper: v('paper'),
        surface: v('surface'),
        sunk: v('sunk'),
        ink: v('ink'),
        muted: v('muted'),
        line: v('line'),
        airblue: v('air-blue'),
        airred: v('air-red'),
        onaccent: v('on-accent'),
        nexus: {
          bg: v('paper'),
          card: v('surface'),
          cardHover: v('surface-hover'),
          border: v('line'),
          text: v('ink'),
          textMuted: v('muted'),
          primary: v('air-blue'),
          secondary: v('air-blue'),
          subtle: v('sunk'),
        },
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        display: ['"Bricolage Grotesque Variable"', '"Bricolage Grotesque"', '"IBM Plex Sans"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glass: '0 1px 2px rgb(var(--shadow) / 0.06), 0 1px 0 rgb(var(--shadow) / 0.03)',
        lift: '0 12px 32px -12px rgb(var(--shadow) / 0.28)',
      },
    },
  },
  plugins: [],
};
