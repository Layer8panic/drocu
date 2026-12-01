/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        display: ['"Barlow Condensed"', 'Barlow', 'system-ui', 'sans-serif'],
        sans: ['Barlow', 'system-ui', 'sans-serif'],
      },
      keyframes: {
        pulseRed: {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(239,68,68,0.9)', transform: 'scale(1)' },
          '50%': { boxShadow: '0 0 0 14px rgba(239,68,68,0)', transform: 'scale(1.06)' },
        },
      },
      animation: { pulseRed: 'pulseRed 0.9s ease-in-out infinite' },
    },
  },
  plugins: [],
};
