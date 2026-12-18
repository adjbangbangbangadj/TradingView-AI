(() => {
  'use strict';

  // 1. Mobile sidebar toggle
  const sidebar = document.getElementById('sidebar');
  const menuBtn = document.getElementById('menu-btn');
  if (menuBtn && sidebar) {
    menuBtn.addEventListener('click', () => sidebar.classList.toggle('open'));
    sidebar.querySelectorAll('a.nav-link').forEach((link) => {
      link.addEventListener('click', () => sidebar.classList.remove('open'));
    });
  }

  // 2. Interactive Tabs
  document.querySelectorAll('.tabs').forEach((tabGroup) => {
    const buttons = tabGroup.querySelectorAll('.tab-btn');
    const panels = tabGroup.querySelectorAll('.tab-panel');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-tab');
        buttons.forEach((b) => b.classList.toggle('active', b === btn));
        panels.forEach((p) => p.classList.toggle('active', p.getAttribute('data-panel') === target));
      });
    });
  });

  // 3. One-click copy buttons for code blocks & prompt cards
  document.querySelectorAll('[data-copy-target], .copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const explicitText = btn.getAttribute('data-copy-text');
      let text = explicitText || '';
      if (!text) {
        const block = btn.closest('.code-block');
        const pre = block ? block.querySelector('pre') : null;
        text = pre ? pre.innerText : '';
      }
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        const orig = btn.textContent;
        btn.textContent = '已复制';
        btn.classList.add('copied');
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove('copied');
        }, 1600);
      } catch {
        // Fallback for non-HTTPS local file:// viewing
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
    });
  });

  // 4. Live section search (Ctrl+K or /)
  const searchInput = document.getElementById('doc-search');
  const sections = Array.from(document.querySelectorAll('section.doc-section'));
  const emptyBox = document.getElementById('search-empty');

  function applySearch(raw) {
    const q = raw.trim().toLowerCase();
    let visibleCount = 0;
    sections.forEach((sec) => {
      const hit = !q || sec.innerText.toLowerCase().includes(q);
      sec.classList.toggle('hidden-by-search', !hit);
      if (hit) visibleCount += 1;
    });
    if (emptyBox) {
      emptyBox.style.display = visibleCount === 0 ? 'block' : 'none';
    }
  }

  if (searchInput) {
    searchInput.addEventListener('input', (e) => applySearch(e.target.value));
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      } else if (
        e.key === '/' &&
        document.activeElement &&
        document.activeElement.tagName !== 'INPUT' &&
        document.activeElement.tagName !== 'TEXTAREA'
      ) {
        e.preventDefault();
        searchInput.focus();
      } else if (e.key === 'Escape' && document.activeElement === searchInput) {
        searchInput.value = '';
        applySearch('');
        searchInput.blur();
      }
    });
  }

  // 5. ScrollSpy for sidebar active link
  const navLinks = Array.from(document.querySelectorAll('.sidebar a.nav-link'));
  const linkById = new Map();
  navLinks.forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (href.startsWith('#')) linkById.set(href.slice(1), a);
  });

  if ('IntersectionObserver' in window && sections.length > 0) {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const active = linkById.get(entry.target.id);
            if (active) {
              navLinks.forEach((l) => l.classList.remove('active'));
              active.classList.add('active');
            }
          }
        }
      },
      { rootMargin: '-18% 0px -70% 0px', threshold: 0.01 },
    );
    sections.forEach((s) => observer.observe(s));
  }
})();
