(function () {
  try {
    var mode = localStorage.getItem('linen-theme-mode');
    var theme =
      mode === 'light' || mode === 'dark'
        ? mode
        : window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.addEventListener('DOMContentLoaded', function () {
      document.body.setAttribute('data-theme', theme);
    });
  } catch (e) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
})();
