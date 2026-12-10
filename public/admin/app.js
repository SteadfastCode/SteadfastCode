// The Steadfast Code admin app (2026-11-04): the admin pages run inside an Android shell (app/, a
// Capacitor WebView on steadfastcode.tech, like Tethered). In the app this registers the phone for
// push, shows pushes that arrive with the app open, opens a tapped notification's page, and keeps
// the app itself up to date (in-app updates, like Plumb's). In a browser it does nothing. The
// plugins come from the shell (window.Capacitor.Plugins), so no build step here.
(() => {
  const C = window.Capacitor;
  if (!C?.isNativePlatform?.()) return;
  document.documentElement.classList.add('in-app');
  const { PushNotifications, ApkUpdate, Filesystem } = C.Plugins || {};
  const go = (url) => { if (url && /^https:\/\/steadfastcode\.tech\//.test(url)) location.href = url; };
  const say = (event, detail) => { window['__' + event] = detail; document.dispatchEvent(new CustomEvent(event, { detail })); };

  // ---- a banner at the top, for a push with the app open and for an update that's ready ----
  function banner(title, body, onTap) {
    if (!document.getElementById('pushbanner-style')) {
      const st = document.createElement('style');
      st.id = 'pushbanner-style';
      st.textContent = `.pushbanner{position:fixed;left:12px;right:12px;top:calc(env(safe-area-inset-top,0px) + 10px);z-index:99;display:block;width:auto;text-align:left;font:inherit;padding:12px 14px;border-radius:14px;border:1px solid var(--line,#333);background:var(--card,#1d232c);color:var(--ink,#e9ecf2);box-shadow:0 10px 30px -10px rgb(0 0 0/.6);transition:opacity .3s,transform .3s}.pushbanner b{display:block}.pushbanner span{display:block;color:var(--muted,#a9b2bf);font-size:.92rem;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}.pushbanner.gone{opacity:0;transform:translateY(-12px)}`;
      document.head.appendChild(st);
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pushbanner';
    b.setAttribute('role', 'status');
    b.innerHTML = '<b></b><span></span>';
    b.querySelector('b').textContent = title;
    b.querySelector('span').textContent = body;
    b.addEventListener('click', () => { b.remove(); onTap?.(); });
    document.body.appendChild(b);
    setTimeout(() => { b.classList.add('gone'); setTimeout(() => b.remove(), 400); }, 8000);
  }

  // ---- push ----
  // A tapped notification opens its page and is marked read in the bell too, so it isn't left
  // showing as new (Daniel, 2026-12-10). The box's push names the bell's row (data.nid); one without
  // it is found by its title and address. Marking waits at most a second; the page opens either way.
  async function openTapped(n) {
    const url = n?.data?.url;
    const tapped = { id: n?.data?.nid || null, title: n?.title || n?.data?.title || null, url: url || null };
    if (tapped.id || tapped.title) {
      const marking = fetch('/api/admin/notifications/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tapped }) }).catch(() => {});
      await Promise.race([marking, new Promise((done) => setTimeout(done, 1000))]);
      document.dispatchEvent(new CustomEvent('adminnotified'));
    }
    go(url);
  }

  // Only a build with Firebase in it can register (app/build-on-box.sh marks the user agent): in one
  // without, PushNotifications.register() crashes the app instead of failing.
  async function registerPush() {
    if (!PushNotifications) return;
    if (!/SteadfastCodeApp\/\d+ push\b/.test(navigator.userAgent)) { say('pushstatus', 'This build of the app has no notifications yet.'); return; }
    if (!window.__pushWired) {
      window.__pushWired = true;
      PushNotifications.addListener('registration', async (t) => {
        try {
          const r = await fetch('/api/admin/devices', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: t.value, label: navigator.userAgent.match(/Android[^;)]*;[^;)]*/)?.[0] || 'Android' }) });
          say('pushstatus', r.ok ? 'Notifications are on for this phone.' : 'Couldn’t save this phone for notifications.');
        } catch { say('pushstatus', 'Couldn’t save this phone for notifications.'); }
      });
      PushNotifications.addListener('registrationError', () => say('pushstatus', 'Couldn’t register for notifications.'));
      // With the app open Android doesn't show the notification itself, so it shows here as a banner
      // (not a local notification: on Android 14 those ask for "Alarms & reminders").
      PushNotifications.addListener('pushNotificationReceived', (n) => {
        banner(n.title || n.data?.title || 'Steadfast Code', n.body || n.data?.body || '', () => openTapped(n));
        // The bell (public/admin/tools.js) has it too, so its count goes up now, not in a minute.
        document.dispatchEvent(new CustomEvent('adminnotified'));
      });
      PushNotifications.addListener('pushNotificationActionPerformed', (a) => openTapped(a.notification));
    }
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== 'granted') perm = await PushNotifications.requestPermissions();
    if (perm.receive !== 'granted') { say('pushstatus', 'Notifications are off for this app (Android settings).'); return; }
    // The channel the box's pushes name (scripts/push.mjs), high importance so they pop up.
    try { await PushNotifications.createChannel({ id: 'steadfast_alerts', name: 'Alerts', importance: 4, visibility: 1 }); } catch {}
    await PushNotifications.register();
  }

  // ---- updates (like Plumb's: web/app/src/lib/native/apk-decision.ts there) ----
  // The box publishes builds (app/build-on-box.sh --publish); this compares, downloads natively with
  // a ten-minute link (/api/admin/app-apk), and hands the file to Android's installer, which asks
  // once to confirm. Refused before downloading: a build that isn't newer, or one signed with a
  // different key (Android would fail it, and only an uninstall gets past that).
  const digest = (v) => String(v ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase();
  let pending = null;
  async function checkUpdate() {
    if (!ApkUpdate) { say('apkstatus', { text: 'This build can’t update itself. Install the current one by hand once; after that it can.' }); return null; }
    try {
      const installed = await ApkUpdate.currentVersion();
      const here = `${installed.versionName} (${installed.versionCode})`;
      const r = await fetch('/api/admin/app-apk', { cache: 'no-store' });
      if (r.status === 404) { say('apkstatus', { text: `App ${here}. No newer build published.` }); return null; }
      if (!r.ok) throw new Error(`the server answered ${r.status}`);
      const m = await r.json();
      if (m.versionCode <= installed.versionCode) { say('apkstatus', { text: `App ${here}, the current build.` }); return null; }
      if (digest(m.signerSha256) && digest(installed.signerSha256) && digest(m.signerSha256) !== digest(installed.signerSha256)) {
        say('apkstatus', { text: `Build ${m.versionName} is signed with a different key than this app, so Android can’t update it in place. Uninstall, then install it by hand once.` });
        return null;
      }
      pending = { m, installed };
      const size = `${(m.size / 1048576).toFixed(1)} MB`;
      say('apkstatus', installed.canInstall
        ? { text: `Update ready: ${m.versionName} (this phone has ${here}). ${size}.`, action: 'Install' }
        : { text: `Update ready: ${m.versionName}. First, let Steadfast Code install apps (Android asks once).`, action: 'Allow installs' });
      return pending;
    } catch (e) { say('apkstatus', { text: `Couldn’t check for an update: ${e.message}` }); return null; }
  }
  async function installUpdate() {
    if (!pending) return;
    if (!pending.installed.canInstall) { await ApkUpdate.openInstallPermissionSettings(); return; }
    try {
      say('apkstatus', { text: 'Downloading the update…' });
      // A fresh link: the one from the check may be past its ten minutes.
      const r = await fetch('/api/admin/app-apk', { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status === 404 ? 'the build is no longer published' : `the server answered ${r.status}`);
      const m = await r.json();
      if (!m.url) throw new Error('the server gave no download link');
      const file = await Filesystem.downloadFile({ url: m.url, path: 'steadfast-code.apk', directory: 'CACHE' });
      say('apkstatus', { text: 'Handing it to Android…' });
      await ApkUpdate.installApk({ path: file.path, sha256: m.sha256 });
    } catch (e) { say('apkstatus', { text: `The update didn’t install: ${e.message}`, action: 'Try again' }); }
  }
  if (ApkUpdate && !window.__apkWired) {
    window.__apkWired = true;
    ApkUpdate.addListener('apkInstallStatus', (s) => say('apkstatus', { text: s.outcome === 'failed' ? `The update didn’t install: ${s.message}` : s.message, ...(s.outcome === 'failed' ? { action: 'Try again' } : {}) }));
    // Back from Android's "install unknown apps" screen (or anywhere else): look again.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  }
  window.__apk = { check: checkUpdate, install: installUpdate };

  // ---- the tab bar and the menu (2026-11-05), only in the app; in a browser the header stays as it
  // is. The main pages are a tab bar along the bottom, with simple line icons drawn here. The top bar
  // holds only ☰, the title and the bell (Daniel, 2026-12-10); ☰ opens Settings: every other admin
  // page, the theme, the app's own settings (build and updates, notifications) and sign out. ----

  // The tab bar is these five pages and only these five (Daniel, 2026-12-10). A new admin page goes
  // in the header's nav like the rest, and in the app it lands in Settings → Pages on its own; it
  // never joins this list. test/admin-nav.test.js holds it to these five.
  const TAB_BAR = ['/admin', '/admin/leads', '/admin/inbox', '/admin/care', '/admin/usage'];
  const ICONS = {
    '/admin': 'M9 3.5h6a1 1 0 0 1 1 1V6H8V4.5a1 1 0 0 1 1-1zM8 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H16M8.5 11h7M8.5 14.5h7M8.5 18h4',
    '/admin/leads': 'M15.5 20v-1.2a3.8 3.8 0 0 0-3.8-3.8H7.3a3.8 3.8 0 0 0-3.8 3.8V20M9.5 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M20.5 20v-1.2a3.8 3.8 0 0 0-2.8-3.66M15 4.65a3.5 3.5 0 0 1 0 6.7',
    '/admin/inbox': 'M20 15a2 2 0 0 1-2 2H8l-4 3.5V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2zM8 9h8M8 12.5h5',
    '/admin/care': 'M12 3 19.5 6v5.5c0 4.6-3.2 8.4-7.5 9.5-4.3-1.1-7.5-4.9-7.5-9.5V6zM8.8 12.2l2.3 2.3 4.2-4.6',
    '/admin/usage': 'M4 20h16M7 16.5V12M12 16.5V7M17 16.5V9.5',
  };
  function buildTabs() {
    const links = TAB_BAR.map((href) => document.querySelector(`.admin-head nav a[href="${href}"]`)).filter(Boolean);
    if (!links.length || document.getElementById('apptabs')) return;
    const bar = document.createElement('nav');
    bar.id = 'apptabs'; bar.className = 'apptabs'; bar.setAttribute('aria-label', 'Pages');
    bar.innerHTML = links.map((a) => { const href = a.getAttribute('href'); return `<a href="${href}"${a.getAttribute('aria-current') ? ' aria-current="page"' : ''}><span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[href] || ''}"/></svg>${href === '/admin/inbox' ? '<span class="badge-n" id="inboxcount" hidden></span>' : ''}</span><span class="lb">${a.textContent}</span></a>`; }).join('');
    document.body.appendChild(bar);
    // The page makes room for the bar's real height (safe-area inset included), not a guess.
    const fit = () => { if (bar.offsetHeight) document.documentElement.style.setProperty('--tabs-h', bar.offsetHeight + 'px'); };
    fit(); addEventListener('resize', fit);
    // While a message is being typed, the bar steps aside for the keyboard, as on the client portal.
    document.addEventListener('focusin', (e) => { if (e.target.closest?.('.composer')) document.documentElement.classList.add('typing'); });
    document.addEventListener('focusout', (e) => { if (e.target.closest?.('.composer')) document.documentElement.classList.remove('typing'); });
    // Unread client messages, on the Inbox tab from any page.
    const count = async () => {
      try { const d = await (await fetch('/api/admin/inbox', { cache: 'no-store' })).json(); const n = d.unread || 0; const el = document.getElementById('inboxcount'); el.hidden = !n; el.textContent = n > 9 ? '9+' : String(n); } catch {}
    };
    count();
    setInterval(() => { if (document.visibilityState === 'visible') count(); }, 30000);
  }
  function buildMenu() {
    const head = document.querySelector('.admin-head .in');
    if (!head || document.getElementById('appmenu')) return;
    const st = document.createElement('style');
    st.textContent = `html.in-app .admin-head nav{display:none}
      .apptabs{position:fixed;left:0;right:0;bottom:0;z-index:40;display:grid;grid-template-columns:repeat(${TAB_BAR.length},1fr);background:var(--card);border-top:1px solid var(--line);padding:6px 0 calc(6px + env(safe-area-inset-bottom))}
      .apptabs a{display:grid;justify-items:center;gap:2px;padding:4px 0;color:var(--muted);text-decoration:none;font-size:.72rem;font-weight:600}
      .apptabs a[aria-current="page"]{color:var(--accent)}
      .apptabs .ic{position:relative;line-height:0}
      .apptabs svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
      .apptabs .badge-n{position:absolute;top:-4px;right:-9px;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border-radius:8px;background:var(--bad,#d33);color:var(--on-accent,#fff);font-size:.65rem;line-height:16px;text-align:center}
      html.in-app body{box-sizing:border-box;padding-bottom:var(--tabs-h,64px)}
      html.in-app footer.bar{bottom:var(--tabs-h,64px)}
      html.in-app.typing .apptabs{display:none}
      html.in-app.typing body{padding-bottom:0}
      html.in-app.typing footer.bar{bottom:0}
      .menubtn{font:inherit;font-size:1.35rem;line-height:1;padding:6px 12px;border-radius:10px;background:none;border:1px solid var(--line);color:var(--ink)}
      html.in-app .admin-head .in{justify-content:flex-start;flex-wrap:nowrap}
      html.in-app .admin-head .mark{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .appmenu{position:fixed;inset:0;z-index:50;visibility:hidden}.appmenu.open{visibility:visible}
      .appmenu .shade{position:absolute;inset:0;background:rgb(0 0 0/.45);opacity:0;transition:opacity .2s}.appmenu.open .shade{opacity:1}
      .appmenu .panel{position:absolute;top:0;left:0;bottom:0;width:min(330px,88vw);background:var(--card);border-right:1px solid var(--line);overflow-y:auto;transform:translateX(-100%);transition:transform .2s;padding:0 0 24px}
      .appmenu.open .panel{transform:none}
      .appmenu .top{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line)}
      .appmenu .top b{font-size:1.05rem}.appmenu .top button{font-size:1.3rem;line-height:1;padding:4px 10px}
      .appmenu h3{margin:14px 16px 6px;font-size:.78rem;letter-spacing:.05em;text-transform:uppercase;color:var(--muted)}
      .appmenu .set{margin:0 16px 10px;padding:12px;border:1px solid var(--line);border-radius:12px;display:grid;gap:8px}
      .appmenu .set p{margin:0;font-size:.92rem}.appmenu .set .row{display:flex;gap:8px;flex-wrap:wrap}
      .appmenu .set button{font-size:.88rem;padding:6px 12px}
      .appmenu .pages{margin:0 16px 10px;border:1px solid var(--line);border-radius:12px;overflow:hidden}
      .appmenu .pages a{display:block;padding:12px;color:var(--ink);text-decoration:none;font-weight:600;border-top:1px solid var(--line)}
      .appmenu .pages a:first-child{border-top:0}
      .appmenu .pages a[aria-current="page"]{color:var(--accent)}
      .appmenu .out{display:block;margin:16px;color:var(--muted)}`;
    document.head.appendChild(st);
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'menubtn'; btn.setAttribute('aria-label', 'Settings'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'appmenu');
    btn.textContent = '☰';
    // First in the top bar, then the title; the bell (tools.js) goes at the other end.
    head.prepend(btn);
    // Every admin page that isn't a tab, such as Complaints, in the order the header lists them.
    const morePages = [...document.querySelectorAll('.admin-head nav a')].filter((a) => !TAB_BAR.includes(a.getAttribute('href')));
    const pagesHtml = morePages.map((a) => `<a href="${a.getAttribute('href')}"${a.getAttribute('aria-current') ? ' aria-current="page"' : ''}>${a.textContent}</a>`).join('');
    const m = document.createElement('div');
    m.id = 'appmenu'; m.className = 'appmenu';
    m.innerHTML = `<div class="shade" data-close></div><div class="panel" role="dialog" aria-modal="true" aria-label="Menu">
      <div class="top"><b>Settings</b><button type="button" data-close aria-label="Close menu">×</button></div>
      ${pagesHtml ? `<h3>Pages</h3><nav class="pages" aria-label="More pages">${pagesHtml}</nav>` : ''}
      <h3>Display</h3><div class="set"><p>Light, dark, or whatever the phone is set to.</p><div class="row" id="m-theme"></div></div>
      <h3>App</h3><div class="set"><p id="m-apk">Checking for an update…</p><div class="row"><button type="button" id="m-apkgo" hidden></button><button type="button" id="m-apkcheck">Check for updates</button></div></div>
      <h3>Notifications</h3><div class="set"><p id="m-push">Checking…</p><div class="row"><button type="button" id="m-pushtest">Send a test</button></div></div>
      <a class="out" href="/cdn-cgi/access/logout">Sign out</a></div>`;
    document.body.appendChild(m);
    const open = (on) => { m.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on)); if (on) { m.querySelector('[data-close]').focus?.(); checkUpdate(); } };
    btn.addEventListener('click', () => open(true));
    m.querySelectorAll('[data-close]').forEach((x) => x.addEventListener('click', () => open(false)));
    addEventListener('keydown', (e) => { if (e.key === 'Escape') open(false); });
    const apk = (d) => { if (!d) return; m.querySelector('#m-apk').textContent = d.text; const go = m.querySelector('#m-apkgo'); go.hidden = !d.action; if (d.action) go.textContent = d.action; };
    const push = (t) => { if (t) m.querySelector('#m-push').textContent = t; };
    apk(window.__apkstatus); push(window.__pushstatus);
    document.addEventListener('apkstatus', (e) => apk(e.detail));
    document.addEventListener('pushstatus', (e) => push(e.detail));
    m.querySelector('#m-apkgo').addEventListener('click', () => installUpdate());
    m.querySelector('#m-apkcheck').addEventListener('click', () => { apk({ text: 'Checking…' }); checkUpdate(); });
    m.querySelector('#m-pushtest').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try { const r = await fetch('/api/admin/devices/test', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); push(r.ok ? 'Test sent: it should arrive in a few seconds.' : 'Couldn’t send a test.'); } catch { push('Couldn’t send a test.'); }
      e.target.disabled = false;
    });
  }
  const build = () => { buildMenu(); buildTabs(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();

  registerPush().catch(() => say('pushstatus', 'Couldn’t register for notifications.'));
  // A banner once per app start (not on every page) when there's an update to take.
  checkUpdate().then((p) => {
    let shown = false; try { shown = sessionStorage.getItem('apkBanner') === String(p?.m.versionCode); } catch {}
    if (p && !shown) {
      try { sessionStorage.setItem('apkBanner', String(p.m.versionCode)); } catch {}
      banner('App update ready', `Version ${p.m.versionName}. Tap to install.`, () => installUpdate());
    }
  });
})();
