// The admin pages' own controls (2026-11-20, the bell 2026-12-10), in the header beside the page links:
//
//   Bell    every admin page, in the browser and the app: the notifications (server/notifications.js),
//           with a count of the unread ones. Opening it marks what it shows as read.
//   Theme   Auto (the device's setting) → Light → Dark. Saved in this browser under the same key
//           the main site and the client's page use, and applied before paint by ThemeBoot.astro.
//           In the app it lives in the ☰ Settings menu instead (public/admin/app.js), because the
//           app's top bar holds only the menu, the title and the bell (Daniel, 2026-12-10).
//   Layout  on the project page (/admin) only: one readable column, or the cards across the whole
//           page (public/intake/form.css, body.layout-grid). Shown where there's room for it, so
//           never on a phone.
//
// Plain script, loaded with `defer` on every admin page after app.js, so it runs once the header
// exists and, in the app, once app.js has built the Settings menu.
(() => {
  const header = document.querySelector('.admin-head .in');
  if (!header) return;
  const inApp = document.documentElement.classList.contains('in-app');

  const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const store = (key, value) => {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Storage blocked: the choice lasts until the page is left.
    }
  };

  const tools = document.createElement('div');
  tools.className = 'head-tools';
  header.appendChild(tools);

  // ---- the layout switch, on the project page, never in the app ----
  const onProjectPage = /^\/admin\/?$/.test(location.pathname);
  if (onProjectPage && !inApp) {
    const layout = document.createElement('button');
    layout.type = 'button';
    layout.id = 'layouttoggle';
    tools.appendChild(layout);
    const isGrid = () => stored('adminLayout') === 'grid';
    const show = () => {
      document.body.classList.toggle('layout-grid', isGrid());
      layout.setAttribute('aria-pressed', String(isGrid()));
      layout.textContent = isGrid() ? 'Single column' : 'Use the whole page';
    };
    layout.addEventListener('click', () => {
      store('adminLayout', isGrid() ? 'column' : 'grid');
      show();
    });
    show();
  }

  // ---- the theme switch: in the header in a browser, in the Settings menu in the app ----
  const THEMES = ['auto', 'light', 'dark'];
  const LABEL = { auto: 'Auto', light: 'Light', dark: 'Dark' };
  const root = document.documentElement;
  const current = () => (THEMES.includes(root.dataset.theme) ? root.dataset.theme : 'auto');

  const theme = document.createElement('button');
  theme.type = 'button';
  theme.id = 'themetoggle';
  theme.setAttribute('aria-live', 'polite');
  const menuSlot = inApp ? document.getElementById('m-theme') : null;
  (menuSlot || tools).appendChild(theme);
  const showTheme = () => { theme.textContent = `Theme: ${LABEL[current()]}`; };
  theme.addEventListener('click', () => {
    const next = THEMES[(THEMES.indexOf(current()) + 1) % THEMES.length];
    if (next === 'auto') delete root.dataset.theme;
    else root.dataset.theme = next;
    store('theme', next === 'auto' ? null : next);
    showTheme();
  });
  showTheme();

  // ---- the bell ----
  const BELL = 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2H4.5zM10 20.5a2 2 0 0 0 4 0';
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.className = 'bell';
  bell.id = 'bell';
  bell.setAttribute('aria-label', 'Notifications');
  bell.setAttribute('aria-expanded', 'false');
  bell.setAttribute('aria-controls', 'bellpanel');
  bell.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${BELL}"/></svg><span class="badge-n" hidden></span>`;
  // In a browser the bell sits first, before the switches; in the app it's the only thing there.
  tools.prepend(bell);
  const badge = bell.querySelector('.badge-n');

  const panel = document.createElement('div');
  panel.id = 'bellpanel';
  panel.className = 'bellpanel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Notifications');
  panel.hidden = true;
  panel.innerHTML = '<div class="bell-top"><b>Notifications</b><button type="button" data-close aria-label="Close notifications">×</button></div><div class="bell-list" aria-live="polite"></div>';
  document.body.appendChild(panel);
  const list = panel.querySelector('.bell-list');

  let feed = null;

  const showCount = (unread) => {
    badge.hidden = !unread;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    bell.setAttribute('aria-label', unread ? `Notifications, ${unread} new` : 'Notifications');
  };

  // "5 min ago", "3 h ago", "Yesterday", then the date.
  const when = (iso) => {
    const then = new Date(iso);
    const minutes = Math.round((Date.now() - then.getTime()) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h ago`;
    if (minutes < 48 * 60) return 'Yesterday';
    return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const escape = (value) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // Only a link back into this site is followed; anything else shows as plain text.
  const safeUrl = (url) => {
    if (!url) return null;
    try {
      const parsed = new URL(url, location.origin);
      if (parsed.origin === location.origin || parsed.hostname === 'steadfastcode.tech') return parsed.pathname + parsed.search + parsed.hash;
    } catch {
      // Not a URL: no link.
    }
    return null;
  };

  const itemHtml = (n) => {
    const href = safeUrl(n.url);
    const inner = `<b>${escape(n.title)}</b><span class="bell-body">${escape(n.body)}</span><span class="bell-when">${escape(when(n.at))}</span>`;
    const cls = n.read ? 'bell-item' : 'bell-item new';
    return href ? `<a class="${cls}" href="${escape(href)}">${inner}</a>` : `<div class="${cls}">${inner}</div>`;
  };

  const paint = () => {
    if (!feed) return;
    if (feed.error) {
      list.innerHTML = `<p class="muted">${escape(feed.error)}</p>`;
      return;
    }
    list.innerHTML = feed.notifications.length
      ? feed.notifications.map(itemHtml).join('')
      : '<p class="muted">Nothing yet. New leads, signatures, care plans, client uploads and requests, and complaint reminders show up here.</p>';
  };

  async function load() {
    try {
      const response = await fetch('/api/admin/notifications', { cache: 'no-store' });
      const data = await response.json();
      feed = response.ok ? data : { error: data.error || 'Couldn’t load notifications.' };
    } catch {
      feed = { error: 'Couldn’t load notifications.' };
    }
    showCount(feed.unread || 0);
    if (!panel.hidden) paint();
  }

  async function markSeen() {
    const newest = feed?.notifications?.[0];
    if (!newest || !feed.unread) return;
    try {
      await fetch('/api/admin/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ upTo: newest.id }),
      });
      feed.unread = 0;
      showCount(0);
    } catch {
      // Stays unread; the next open tries again.
    }
  }

  const open = (on) => {
    panel.hidden = !on;
    bell.setAttribute('aria-expanded', String(on));
    if (on) {
      paint();
      load().then(markSeen);
    } else if (feed) {
      // What was new has been seen: the next open shows it without the highlight.
      for (const n of feed.notifications || []) n.read = true;
    }
  };
  bell.addEventListener('click', () => open(panel.hidden));
  panel.querySelector('[data-close]').addEventListener('click', () => open(false));
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && !panel.hidden) open(false); });
  document.addEventListener('click', (event) => {
    if (!panel.hidden && !panel.contains(event.target) && !bell.contains(event.target)) open(false);
  });

  load();
  setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') load(); });
  // A push that arrives with the app open (public/admin/app.js) is in the list already.
  document.addEventListener('adminnotified', () => load());
})();
