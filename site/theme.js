(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  let manual;
  try { manual = sessionStorage.getItem('search-toolkit-theme'); } catch {}
  const button = document.querySelector('[data-theme-toggle]');
  function apply() {
    const theme = ['light', 'dark'].includes(manual) ? manual : system.matches ? 'dark' : 'light';
    document.documentElement.style.colorScheme = theme;
    document.documentElement.dataset.theme = theme;
    button?.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`);
  }
  button?.addEventListener('click', () => {
    manual = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    try { sessionStorage.setItem('search-toolkit-theme', manual); } catch {}
    apply();
  });
  system.addEventListener('change', apply);
  apply();
})();
