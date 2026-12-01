/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        display: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'system-ui', 'sans-serif'],
      },
      colors: {
        ink: { 950: '#000000', 900: '#07080A', 800: '#0E1014', 700: '#16191F', 600: '#1F232B', 500: '#2A2F38' },
        fg: { DEFAULT: '#F5F7FA', muted: '#A3ACB9', dim: '#6B7480' },
        accent: { DEFAULT: '#3E8BFF', soft: '#3E8BFF33' },
        ok: '#30D158',
        warn: '#FF9F0A',
        bad: '#FF453A',
      },
      keyframes: {
        pulseRed: {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(255,69,58,0.85)' },
          '50%': { boxShadow: '0 0 0 12px rgba(255,69,58,0)' },
        },
        slideUp: {
          from: { transform: 'translateY(16px)', opacity: '0' },
          to: { transform: 'translateY(0)', opacity: '1' },
        },
      },
      animation: {
        pulseRed: 'pulseRed 1s ease-in-out infinite',
        slideUp: 'slideUp 220ms cubic-bezier(.2,.8,.2,1)',
      },
    },
  },
  plugins: [],
};
