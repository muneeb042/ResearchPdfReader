// Sets the saved theme before the first paint. The app itself takes over in src/theme.ts.
try {
  var saved = JSON.parse(localStorage.getItem('marginalia-theme') || '{}');
  var theme = saved.choice === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dusk' : 'light') : saved.choice;
  if (theme) document.documentElement.dataset.theme = theme;
} catch (e) { /* Light it is. */ }
