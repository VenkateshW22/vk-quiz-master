// Shared KiskiBreakKab-style theme initializer & toggle
(function () {
  if (localStorage.getItem('qm_theme') === 'light') {
    document.body.classList.add('light-theme');
  }

  function syncButtons() {
    const isLight = document.body.classList.contains('light-theme');
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.textContent = isLight ? '☀' : '☾';
      btn.setAttribute('aria-label', isLight ? 'Switch to dark mode' : 'Switch to light mode');
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    // Upgrade plain emoji brand text to the crisp square Q monogram
    document.querySelectorAll('a.brand').forEach((el) => {
      if (!el.querySelector('.brand-mark')) {
        const text = el.textContent.replace('🎮', '').trim();
        el.innerHTML = `<span class="brand-mark">Q</span><span>${text || 'QuizMaster'}.</span>`;
      }
    });

    // Inject theme toggle into every .nav-links bar if missing
    document.querySelectorAll('.nav-links').forEach((nav) => {
      if (!nav.querySelector('[data-theme-toggle]') && !nav.querySelector('#btn-theme')) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'theme-btn';
        btn.setAttribute('data-theme-toggle', '');
        btn.addEventListener('click', () => {
          const next = document.body.classList.toggle('light-theme');
          localStorage.setItem('qm_theme', next ? 'light' : 'dark');
          syncButtons();
        });
        nav.prepend(btn);
      }
    });
    syncButtons();
  });
})();
