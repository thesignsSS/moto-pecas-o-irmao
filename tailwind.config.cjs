module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { grafite: '#242424', 'grafite-2': '#2f2f2f', vermelho: '#B91C1C', gelo: '#F4F4F4', cinza: '#929292', ok: '#15803D' },
      fontFamily: { sans: ['Segoe UI', 'system-ui', 'sans-serif'] }
    }
  },
  plugins: []
}
