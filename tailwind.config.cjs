module.exports = {
  content: ['./src/renderer/index.html', './src/renderer/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: { grafite: '#242424', 'grafite-2': '#2f2f2f', vermelho: '#B91C1C', gelo: '#F4F4F4', cinza: '#5F5F5F' /* texto de apoio: #929292 da marca não passa contraste AA sobre gelo/branco */, ok: '#15803D' },
      fontFamily: { sans: ['Segoe UI', 'system-ui', 'sans-serif'] }
    }
  },
  plugins: []
}
