/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        canvas: '#F5F7FA',
        surface: '#FFFFFF',
        subtle: '#F1F4F9',
        line: {
          DEFAULT: '#E5E7EB',
          strong: '#D1D5DB',
        },
        navy: {
          DEFAULT: '#0F172A',
          950: '#090F1D',
          900: '#0F172A',
          800: '#1E293B',
          700: '#334155',
          muted: '#94A3B8',
        },
        accent: {
          DEFAULT: '#1A63F8',
          hover: '#1552D1',
          light: '#EEF4FF',
          border: '#C9DCFF',
          nav: '#1A63F8',
        },
        ink: {
          DEFAULT: '#0F172A',
          secondary: '#475569',
          muted: '#64748B',
        },
        kpi: {
          green: '#16A34A',
          'green-bg': '#ECFDF3',
          blue: '#1A63F8',
          'blue-bg': '#EEF4FF',
          orange: '#EA8A1A',
          'orange-bg': '#FFF7EB',
          violet: '#7C3AED',
          'violet-bg': '#F5F0FF',
        },
        risk: {
          low: '#15803D',
          'low-bg': '#ECFDF3',
          'low-border': '#BBF7D0',
          moderate: '#B45309',
          'moderate-bg': '#FFF7EB',
          'moderate-border': '#FDE68A',
          high: '#B91C1C',
          'high-bg': '#FEF2F2',
          'high-border': '#FECACA',
          pending: '#475569',
          'pending-bg': '#F1F5F9',
          'pending-border': '#CBD5E1',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(15, 23, 42, 0.04), 0 1px 2px rgba(15, 23, 42, 0.02)',
        kpi: '0 2px 10px rgba(15, 23, 42, 0.05)',
        popover: '0 10px 28px -4px rgba(15, 23, 42, 0.12), 0 4px 8px -2px rgba(15, 23, 42, 0.06)',
      },
    },
  },
  plugins: [],
};
