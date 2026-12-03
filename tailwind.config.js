/** @type {import('tailwindcss').Config} */
// Ctrl+Us palette: warm ivory paper, deep ink, forest green, and a restrained clay accent.
// `warm` and `sage` are kept as aliases (warm = paper→ink neutrals, sage = forest) so older
// screens inherit the new identity.
const paper = {
  50: '#FBF8F2', 100: '#F4EEE3', 200: '#E7DDCC', 300: '#D2C4AD', 400: '#ABA08D',
  500: '#857B6B', 600: '#665E51', 700: '#4B453C', 800: '#34302A', 900: '#211E1A',
};
const forest = {
  50: '#EEF4F0', 100: '#D9E7DE', 200: '#B4CEBE', 300: '#86AE97', 400: '#5B8D71',
  500: '#3F7258', 600: '#2F5D48', 700: '#264C3B', 800: '#1E3D30', 900: '#172F25',
};
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        ivory: '#FBF8F2',
        paper,
        warm: paper,
        ink: { 900: '#141924', 800: '#1E2431', 700: '#2D3444', 600: '#454D5F', 500: '#5F6779' },
        forest,
        sage: forest,
        clay: { 50: '#FBF0EA', 100: '#F5DACB', 200: '#ECB89E', 400: '#D7845F', 500: '#C4623E', 600: '#A84F30', 700: '#8A3F26' },
        cream: '#FBF8F2',
        parchment: '#F4EEE3',
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'Cambria', 'serif'],
        serif: ['Fraunces', 'Georgia', 'Cambria', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      borderRadius: { '2xl': '1rem', '3xl': '1.5rem', '4xl': '2rem' },
      boxShadow: {
        soft: '0 1px 2px rgba(20,25,36,.05), 0 8px 24px -12px rgba(20,25,36,.18)',
        lift: '0 2px 6px rgba(20,25,36,.06), 0 24px 48px -20px rgba(20,25,36,.35)',
        book: '2px 4px 10px -2px rgba(20,25,36,.35), inset -3px 0 6px -4px rgba(0,0,0,.35)',
      },
    },
  },
  plugins: [],
};
