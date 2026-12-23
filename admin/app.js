import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail, setPersistence, inMemoryPersistence,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc, collection, query, orderBy, limit,
  onSnapshot, serverTimestamp, Timestamp, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
import { getStorage, ref as sref, uploadBytesResumable, getDownloadURL } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-storage.js';
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js';
import { firebaseConfig, FUNCTIONS_REGION, SEED_PROJECTS, SEED_TEMPLATES, STUDIOS } from './config.js';
import { initStudio } from './ms.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
const fns = getFunctions(app, FUNCTIONS_REGION);
const call = (name, data) => httpsCallable(fns, name, { timeout: 560000 })(data).then((r) => r.data);

// ---------------------------------------------------------------- platforms

const xLength = (t) => [...t.replace(/https?:\/\/\S+/g, 'x'.repeat(23))].length;
const PLATFORMS = {
  facebook: { label: 'Facebook', app: 'meta', limit: 63206, maxImages: 10 },
  instagram: { label: 'Instagram', app: 'meta', limit: 2200, maxImages: 10, needs: 'media' },
  threads: { label: 'Threads', app: 'threads', limit: 500, maxImages: 20 },
  linkedin: { label: 'LinkedIn', app: 'linkedin', limit: 3000, maxImages: 20 },
  x: { label: 'X', app: 'x', limit: 280, maxImages: 4, count: xLength },
  tiktok: { label: 'TikTok', app: 'tiktok', limit: 2200, needs: 'video' },
  youtube: { label: 'YouTube', app: 'google', limit: 5000, needs: 'video', title: true },
};
const PKEYS = Object.keys(PLATFORMS);

const APPS = {
  meta: {
    label: 'Meta: Facebook + Instagram',
    console: 'https://developers.facebook.com/apps',
    notes: [
      'Create a Business-type app and add the "Facebook Login for Business" and "Instagram" (Instagram API with Facebook Login) products.',
      'Permissions: pages_show_list, pages_read_engagement, pages_manage_posts, business_management, instagram_basic, instagram_content_publish.',
      'Add the redirect URI below under Facebook Login → Settings → Valid OAuth Redirect URIs.',
      'While the app is in Development mode only you (app admins/testers) can connect. Publishing for real needs App Review.',
    ],
  },
  threads: {
    label: 'Threads',
    console: 'https://developers.facebook.com/apps',
    notes: [
      'Create an app with the "Access the Threads API" use case. Use the Threads App ID and Threads App Secret.',
      'Permissions: threads_basic, threads_content_publish. Add the redirect URI below as a Redirect Callback URL.',
      'Add your Threads account as a tester (App roles → Threads Testers) and accept the invite in Threads settings.',
    ],
  },
  linkedin: {
    label: 'LinkedIn',
    console: 'https://www.linkedin.com/developers/apps',
    notes: [
      'Add the products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn" (posts to a personal profile).',
      'To post as a company page, request "Community Management API", then tick "Company pages" here.',
      'Add the redirect URI below under Auth → Authorized redirect URLs. Tokens last 60 days; you will be reminded to reconnect.',
    ],
    orgs: true,
  },
  x: {
    label: 'X (Twitter)',
    console: 'https://developer.x.com/en/portal/dashboard',
    notes: [
      'Needs an X API plan that allows posting. In the app, set up User authentication: OAuth 2.0, type "Web App", permissions "Read and write".',
      'Add the redirect URI below as the Callback URI. Use the OAuth 2.0 Client ID and Client Secret.',
    ],
  },
  tiktok: {
    label: 'TikTok',
    console: 'https://developers.tiktok.com/apps',
    notes: [
      'Add the "Login Kit" and "Content Posting API" products (enable Direct Post). Scopes: user.info.basic, video.publish.',
      'Add the redirect URI below. Use the Client key and Client secret.',
      'Until TikTok audits the app, videos post as private ("only me").',
    ],
  },
  google: {
    label: 'Google: YouTube',
    console: 'https://console.cloud.google.com/apis/credentials',
    notes: [
      'In a Google Cloud project, enable "YouTube Data API v3" and set up the OAuth consent screen (add yourself as a test user).',
      'Create an OAuth client ID of type "Web application" and add the redirect URI below.',
      'Until Google audits the project, uploads are locked to private.',
    ],
  },
};

function problems(key, text, media, title) {
  const p = PLATFORMS[key];
  const out = [];
  const n = (p.count || ((t) => [...t].length))(text);
  if (n > p.limit) out.push(`${n - p.limit} characters over the ${p.limit} limit`);
  const imgs = media.filter((m) => m.type === 'image').length;
  const vids = media.filter((m) => m.type === 'video').length;
  if (p.needs === 'media' && !media.length) out.push('needs an image or video');
  if (p.needs === 'video' && !vids) out.push('needs a video');
  if (vids > 1 && key !== 'instagram' && key !== 'threads') out.push('only one video is supported');
  if (vids && imgs && !['instagram', 'threads'].includes(key)) out.push('can’t mix a video with images (the video is used)');
  if (p.maxImages && imgs > p.maxImages) out.push(`at most ${p.maxImages} images (extra ones are skipped)`);
  if (p.title && !title && !text.trim()) out.push('needs a title');
  if (!text.trim() && !media.length) out.push('post is empty');
  return out;
}

// ---------------------------------------------------------------- helpers

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const view = $('#app');
let cleanup = [];
let timer;
function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(timer);
  timer = setTimeout(() => (t.className = 'toast'), bad ? 7000 : 3500);
}
const errMsg = (e) => (e?.message || String(e)).replace(/^Firebase: /, '');
const toDate = (v) => (v?.toDate ? v.toDate() : typeof v === 'number' ? new Date(v) : v ? new Date(v) : null);
const fmt = (v) => {
  const d = toDate(v);
  return d ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '-';
};
const localInput = (d) => {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 16);
};
function crumbs(items) {
  $('#crumbs').innerHTML = items.map(([t, h]) => (h ? `<a href="${h}">${esc(t)}</a>` : `<span>${esc(t)}</span>`)).join('<span>/</span>');
}
const projects = {};
async function project(pid) {
  if (me?.seat) {
    const x = me.seat.brands.find((y) => y.id === pid);
    if (!x) throw new Error('Project not found');
    return { id: pid, name: x.name, studio: true };
  }
  if (!projects[pid]) {
    const s = await getDoc(doc(db, 'projects', pid));
    if (!s.exists()) throw new Error('Project not found');
    projects[pid] = { id: pid, ...s.data() };
  }
  return projects[pid];
}

/** Render a template caption: fill {{fields}}, drop lines left empty, tidy blank lines. */
function renderTemplate(pattern, values) {
  return String(pattern || '')
    .split('\n')
    .map((line) => {
      const hadVars = /\{\{\s*\w+\s*\}\}/.test(line);
      const out = line.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => values[k] ?? '').replace(/[ \t]+$/g, '').replace(/^[ \t]+/, '');
      return hadVars && !out.trim() ? null : out;
    })
    .filter((l) => l !== null)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------- marketing studio (ms.js)

/** Upload a file to the project's media folder (allowed by the storage rules); returns its path. */
function uploadMedia(pid, file) {
  const path = `projects/${pid}/media/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${file.name.replace(/[^\w.-]/g, '_')}`;
  return new Promise((resolve, reject) => {
    uploadBytesResumable(sref(storage, path), file, { contentType: file.type }).on('state_changed', null, reject, () => resolve(path));
  });
}
// ---------------------------------------------------------------- phone app + notifications
// The admin installs as an app (manifest + sw.js). Notifications use standard Web Push; on iPhone
// they work once Kedo is added to the home screen and opened from there.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('service worker', e));
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.open) location.href = e.data.open; });
}
const isApprover = (pid) => isAdmin() || me?.projects?.[pid]?.studio === 'executive';
const anyApprover = () => isAdmin() || Object.values(me?.projects || {}).some((r) => r?.studio === 'executive');
const push = {
  supported: () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  standalone: () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true,
  ios: () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
  async current() {
    if (!push.supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  },
  async enable() {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') throw new Error('Notifications were not allowed. You can allow them in this browser\'s settings for kedo.im.');
    const { publicKey } = await call('studio', { action: 'push.key' });
    const reg = await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(publicKey.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    await call('studio', { action: 'push.subscribe', subscription: sub.toJSON(), ua: navigator.userAgent });
    return call('studio', { action: 'push.test' });
  },
  async disable() {
    const sub = await push.current();
    if (!sub) return;
    await call('studio', { action: 'push.unsubscribe', endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  },
  badge(n) {
    waitingN = Math.max(0, Number(n) || 0);
    drawTabbar();
    try {
      if (waitingN > 0) navigator.setAppBadge?.(waitingN);
      else navigator.clearAppBadge?.();
    } catch {}
  },
};

// ---------------------------------------------------------------- phone navigation
// A bottom tab bar and a "More" sheet; CSS shows them on narrow screens only (desktop keeps the header).
let waitingN = 0;
let studioBrands = []; // [{ id, name }] Marketing Studio brands this person works in
const tabbar = Object.assign(document.createElement('nav'), { className: 'tabbar', hidden: true });
const sheet = Object.assign(document.createElement('div'), { className: 'sheet', hidden: true });
document.body.append(tabbar, sheet);
const svg = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  home: svg('<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/>'),
  check: svg('<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m8 12.5 3 3 5-6"/>'),
  board: svg('<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>'),
  more: svg('<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>'),
  book: svg('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>'),
  image: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 17-5-5-9 8"/>'),
  bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
};
const studioHome = () => {
  const last = localStorage.getItem('kedo.studio');
  return studioBrands.find((b) => b.id === last)?.id || studioBrands[0]?.id || null;
};
function drawTabbar() {
  if (!me) {
    tabbar.hidden = true;
    return;
  }
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const tab = new URLSearchParams(qs || '').get('tab');
  let items;
  let on;
  if (me.seat) {
    const b = me.seat.brands[0]?.id;
    items = [['work', `#/p/${b}/ms?tab=work`, 'My work', ICON.board], ['brand', `#/p/${b}/ms?tab=brand`, 'Brand', ICON.book], ['library', `#/p/${b}/ms?tab=library`, 'Library', ICON.image], ['inbox', `#/p/${b}/ms?tab=inbox`, 'Inbox', ICON.bell]];
    on = /\/ms\/c\//.test(path) ? 'work' : tab || 'work';
  } else {
    items = [['home', '#/', 'Home', ICON.home]];
    if (anyApprover()) items.push(['approvals', '#/approvals', 'Approvals', ICON.check]);
    const sh = studioHome();
    if (sh) items.push(['studio', `#/p/${sh}/ms?tab=board`, 'Studio', ICON.board]);
    on = path === '/approvals' || (/\/ms$/.test(path) && (!tab || tab === 'approvals')) ? 'approvals' : /\/ms(\/|$)/.test(path) ? 'studio' : !path || path === '/' ? 'home' : '';
  }
  tabbar.innerHTML = `${items.map(([k, href, label, icon]) => `<a href="${href}" class="${k === on ? 'on' : ''}">${icon}<span>${label}</span>${k === 'approvals' && waitingN ? `<b>${waitingN > 99 ? '99+' : waitingN}</b>` : ''}</a>`).join('')}
    <button type="button" data-more>${ICON.more}<span>More</span></button>`;
  tabbar.hidden = false;
  tabbar.querySelector('[data-more]').onclick = openSheet;
}
function closeSheet() {
  sheet.hidden = true;
  document.body.classList.remove('sheet-open');
}
function openSheet() {
  const email = auth.currentUser?.email || '';
  sheet.innerHTML = `<div class="sheet-bg" data-close></div>
    <div class="sheet-panel" role="dialog" aria-label="Menu">
      <div class="sheet-who"><b>${esc(me.name || email)}</b><span class="muted small">${esc(email)}${me.seat ? ' · agent sign-in' : ''}</span></div>
      ${!me.seat && anyApprover() ? '<div id="sheetPush"></div>' : ''}
      <div class="sheet-links">
        ${me.seat ? '' : '<a href="#/">Projects</a>'}
        ${!me.seat && anyApprover() ? '<a href="#/approvals">Approvals</a>' : ''}
        ${studioBrands.map((b) => `<a href="#/p/${esc(b.id)}/ms">${esc(b.name)}: Marketing Studio</a>`).join('')}
        ${isAdmin() ? '<a href="#/team">Team</a><a href="#/settings">Settings</a>' : ''}
        <button type="button" class="danger" data-signout>Sign out</button>
      </div>
      <button type="button" class="btn ghost" data-close style="width:100%;justify-content:center">Close</button>
    </div>`;
  sheet.hidden = false;
  document.body.classList.add('sheet-open');
  sheet.querySelectorAll('[data-close], .sheet-links a').forEach((x) => x.addEventListener('click', closeSheet));
  sheet.querySelector('[data-signout]').onclick = () => {
    closeSheet();
    signOutNow();
  };
  notifyPanel(sheet.querySelector('#sheetPush'));
}
async function signOutNow() {
  // This device stops getting this person's notifications when they sign out.
  if (!me?.seat) await push.disable().catch(() => {});
  signOut(auth);
}
/** Which Marketing Studio brands this person works in (for the tab bar and the menu). */
async function loadStudioBrands() {
  if (me?.seat) {
    studioBrands = me.seat.brands.map((b) => ({ id: b.id, name: b.name }));
    return;
  }
  let docs;
  if (isAdmin()) docs = (await getDocs(collection(db, 'projects'))).docs;
  else docs = (await Promise.all(Object.keys(me.projects).map((id) => getDoc(doc(db, 'projects', id)).catch(() => null)))).filter((d) => d?.exists());
  studioBrands = docs.filter((d) => d.get('studio')).sort((a, b) => (a.get('order') || 0) - (b.get('order') || 0)).map((d) => ({ id: d.id, name: d.get('name') || d.id }));
}
async function refreshWaiting() {
  if (!me || me.seat) return;
  const mine = studioBrands.filter((b) => isApprover(b.id));
  if (!mine.length) return;
  const counts = await waitingCounts(mine);
  push.badge(counts.reduce((a, c) => a + c.n, 0));
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshWaiting().catch(() => {});
});

/** The "notifications on this device" panel, drawn into [el]. */
async function notifyPanel(el) {
  if (!el) return;
  const draw = (html) => (el.innerHTML = `<div class="banner info ms-push">${html}</div>`);
  if (!push.supported()) {
    if (push.ios() && !push.standalone()) {
      return draw('<b>Get approval alerts on your iPhone:</b> in Safari tap <b>Share</b> → <b>Add to Home Screen</b>, open Kedo from the home screen, sign in once, then turn notifications on here.');
    }
    return draw('This browser can\'t show notifications. Kedo still emails you when something needs your approval.');
  }
  if (Notification.permission === 'denied') return draw('Notifications are blocked for kedo.im in this browser\'s settings. Allow them there, then come back.');
  const sub = await push.current().catch(() => null);
  if (sub) {
    draw('<span>Notifications are on for this device.</span> <button class="btn sm ghost" data-ptest>Send a test</button> <button class="btn sm ghost" data-poff>Turn off</button>');
  } else {
    draw('<span><b>Get a notification on this device</b> when something needs your approval, a question comes in or a post fails.</span> <button class="btn sm primary" data-pon>Turn on notifications</button>');
  }
  const b = (sel, fn) => {
    const x = el.querySelector(sel);
    if (!x) return;
    x.onclick = async () => {
      x.disabled = true;
      try {
        await fn();
      } catch (e) {
        toast(errMsg(e), true);
      }
      notifyPanel(el);
    };
  };
  b('[data-pon]', async () => {
    const r = await push.enable();
    toast(r.sent ? 'Notifications are on. A test is on its way.' : 'Notifications are on.');
  });
  b('[data-ptest]', async () => {
    const r = await call('studio', { action: 'push.test' });
    toast(r.sent ? 'Test sent.' : 'No device got it; turn notifications off and on again.', !r.sent);
  });
  b('[data-poff]', async () => {
    await push.disable();
    toast('Notifications are off for this device.');
  });
}

const MS = initStudio({
  $, $$, esc, view, toast, errMsg, fmt, crumbs, project, call, isAdmin: () => isAdmin(), onCleanup: (f) => cleanup.push(f),
  PLATFORMS, PKEYS, uploadMedia, seat: () => me?.seat || null, notifyPanel, badge: push.badge, isApprover,
});

// ---------------------------------------------------------------- router

const routes = [
  [/^\/?$/, viewProjects],
  [/^\/settings$/, viewSettings],
  [/^\/network$/, () => (location.hash = '#/p/alke-network/network')],
  [/^\/p\/([\w-]+)$/, viewProject],
  [/^\/p\/([\w-]+)\/templates$/, viewTemplates],
  [/^\/p\/([\w-]+)\/studio$/, viewStudio],
  [/^\/p\/([\w-]+)\/ms$/, (pid, q) => {
    localStorage.setItem('kedo.studio', pid);
    return MS.viewMS(pid, q);
  }],
  [/^\/p\/([\w-]+)\/ms\/c\/([\w-]+)$/, (pid, id) => MS.viewItem(pid, id)],
  [/^\/p\/([\w-]+)\/templates\/([\w-]+)\/edit$/, viewTemplateEdit],
  [/^\/p\/([\w-]+)\/compose\/([\w-]+)$/, (pid, tid, q) => viewCompose(pid, { tid }, q)],
  [/^\/p\/([\w-]+)\/posts\/([\w-]+)\/edit$/, (pid, postId, q) => viewCompose(pid, { postId }, q)],
  [/^\/p\/([\w-]+)\/posts$/, viewPosts],
  [/^\/p\/([\w-]+)\/accounts$/, viewAccounts],
  [/^\/p\/([\w-]+)\/log$/, viewLog],
  [/^\/p\/(alke-network)\/network$/, viewNetwork],
  [/^\/p\/(alke-network)\/reports$/, viewReports],
  [/^\/team$/, viewTeam],
  [/^\/p\/(alke-network)\/app$/, viewAlkeApp],
  [/^\/alke-app$/, () => { location.hash = '#/p/alke-network/app'; }],
  [/^\/approvals$/, viewApprovals],
];
// Who is signed in: admins (admins/{uid}) see everything; team members
// (members/{uid}) see their projects, and in each only what their roles allow.
let me = null;
const REPORT_PROJECT = 'alke-network';
const isAdmin = () => !!me?.admin;
const inProject = (pid) => isAdmin() || !!me?.projects?.[pid];
const canMedia = (pid) => isAdmin() || me?.projects?.[pid]?.media === true;
const isLead = () => isAdmin() || me?.projects?.[REPORT_PROJECT]?.lead === true;
/** May [me] open [path]? (The rules and functions check again; this only keeps the screens honest.) */
function allowed(path) {
  if (me?.seat) {
    // An agent sign-in (seat) sees only its brands' Marketing Studio.
    const s = path.match(/^\/p\/([\w-]+)\/ms(?:\/c\/[\w-]+)?$/);
    return !!s && me.seat.brands.some((x) => x.id === s[1]);
  }
  if (/^\/(settings|team|alke-app)$/.test(path)) return isAdmin();
  if (path === '/p/alke-network/app') return isAdmin();
  if (path === '/approvals') return true;
  const m = path.match(/^\/p\/([\w-]+)(?:\/([\w-]+))?/);
  if (!m) return true;
  const [, pid, sub] = m;
  if (!sub) return inProject(pid);
  if (sub === 'network' || sub === 'ms') return inProject(pid);
  if (sub === 'reports') return pid === REPORT_PROJECT && isLead();
  return canMedia(pid);
}

async function route() {
  drawTabbar();
  cleanup.forEach((f) => f());
  cleanup = [];
  document.body.classList.remove('wide');
  if (!auth.currentUser || !me) return viewLogin();
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const q = new URLSearchParams(qs || '');
  if (!allowed(path)) {
    const home = me.seat ? `#/p/${me.seat.brands[0]?.id}/ms` : '#/';
    if (location.hash !== home) location.hash = home;
    else view.innerHTML = '<div class="banner bad">Nothing to open here.</div>';
    return;
  }
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      try {
        await fn(...m.slice(1), q);
      } catch (e) {
        console.error(e);
        view.innerHTML = `<div class="banner bad">${esc(errMsg(e))}</div><a class="btn" href="#/">Back to projects</a>`;
      }
      window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', route);

onAuthStateChanged(auth, async (user) => {
  me = null;
  if (user) {
    let admin = null;
    let member = null;
    try {
      admin = await getDoc(doc(db, 'admins', user.uid));
    } catch {}
    try {
      member = await getDoc(doc(db, 'members', user.uid));
    } catch {}
    const m = member?.exists() && member.get('active') !== false ? member.data() : null;
    if (admin?.exists()) me = { admin: true, name: admin.get('name') || '', projects: {} };
    else if (m && Object.keys(m.projects || {}).length) me = { admin: false, name: m.name || '', projects: m.projects };
    else {
      // An AI agent's browser sign-in? Its session is kept in memory only (gone when the tab closes).
      try {
        const seat = await call('studio', { action: 'seat.me' });
        if (seat?.seat && seat.brands?.length) {
          await setPersistence(auth, inMemoryPersistence).catch(() => {});
          me = { admin: false, seat, name: seat.name, projects: {} };
        }
      } catch (e) {
        if (/sign in again|switched off/i.test(e.message || '')) toast(e.message, true);
      }
    }
    if (!me) {
      await signOut(auth);
      toast('This account has no access yet. Ask an admin to add you to the team.', true);
      return;
    }
    $('#who').innerHTML = `<span>${esc(me.name || user.email)}</span>${me.seat ? '<span class="chip accent" title="An AI agent working in the browser. Approving is not possible here.">Agent</span>' : ''}${isAdmin() ? '<a class="btn sm ghost" href="#/team">Team</a><a class="btn sm ghost" href="#/settings">Settings</a>' : ''}<button class="btn sm ghost" id="out">Sign out</button>`;
    $('#out').onclick = signOutNow;
    await loadStudioBrands().catch(() => {});
    refreshWaiting().catch(() => {});
    if (isAdmin()) await seed();
  } else {
    $('#who').innerHTML = '';
    studioBrands = [];
    closeSheet();
  }
  route();
});

async function seed() {
  const existing = await getDocs(collection(db, 'projects'));
  const have = new Set(existing.docs.map((d) => d.id));
  const missing = SEED_PROJECTS.filter((p) => !have.has(p.id));
  if (!missing.length) return;
  const b = writeBatch(db);
  for (const { id, ...p } of missing) {
    b.set(doc(db, 'projects', id), { ...p, createdAt: serverTimestamp() });
    for (const { id: tid, ...t } of SEED_TEMPLATES[id] || []) {
      b.set(doc(db, 'projects', id, 'templates', tid), { ...t, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    }
  }
  await b.commit();
}

// ---------------------------------------------------------------- views

function viewLogin() {
  crumbs([]);
  view.innerHTML = `
  <form class="login card" id="f">
    <h1>Sign in</h1>
    <p class="lede">Kedo: the team's place for the projects Kedo runs.</p>
    <label class="f"><span>Email</span><input type="email" name="email" autocomplete="username" required></label>
    <label class="f"><span>Password</span><input type="password" name="password" autocomplete="current-password" required></label>
    <p class="small muted">New to the team? Use <b>Forgot password?</b> with your email to set your password. You stay signed in on this device until you sign out.</p>
    <p class="err" id="err"></p>
    <div class="spread"><button class="btn ghost sm" type="button" id="reset">Forgot password?</button><button class="btn primary">Sign in</button></div>
  </form>`;
  const f = $('#f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    $('#err').textContent = '';
    try {
      await signInWithEmailAndPassword(auth, f.email.value.trim(), f.password.value);
    } catch (er) {
      $('#err').textContent = /invalid|wrong|not-found/.test(er.code || '') ? 'Wrong email or password.' : errMsg(er);
    }
  };
  $('#reset').onclick = async () => {
    if (!f.email.value) return ($('#err').textContent = 'Enter your email first.');
    try {
      await sendPasswordResetEmail(auth, f.email.value.trim());
      toast('Password reset email sent.');
    } catch (er) {
      $('#err').textContent = errMsg(er);
    }
  };
}

async function viewProjects() {
  crumbs([['Projects']]);
  let docs;
  if (isAdmin()) docs = (await getDocs(query(collection(db, 'projects'), orderBy('order')))).docs;
  else {
    docs = (await Promise.all(Object.keys(me.projects).map((id) => getDoc(doc(db, 'projects', id)).catch(() => null))))
      .filter((d) => d?.exists())
      .sort((a, b) => (a.get('order') || 0) - (b.get('order') || 0));
    if (docs.length === 1) {
      location.hash = `#/p/${docs[0].id}`;
      return;
    }
  }
  view.innerHTML = `
    <div id="waiting"></div>
    <h1>Projects</h1>
    <p class="lede">The networks Kedo runs. Open one to see what you work on there.</p>
    <div class="grid">${docs
      .map((d) => {
        const p = d.data();
        projects[d.id] = { id: d.id, ...p };
        return `<a class="card" href="#/p/${d.id}"><div class="eyebrow">Project</div><h3><span class="swatch" style="background:${esc(p.color || '#C46A3B')}"></span>${esc(p.name)}</h3><p class="mono small">${esc(p.url || '')}</p></a>`;
      })
      .join('')}</div>`;
  waitingBanner($('#waiting'), docs.filter((d) => d.get('studio') && isApprover(d.id)).map((d) => ({ id: d.id, name: d.get('name') })));
}

/** How many items wait for approval in each of [brands] ({ id, name }). */
async function waitingCounts(brands) {
  return Promise.all(brands.map(async (b) => {
    try {
      const r = await call('studio', { brandId: b.id, action: 'tool', tool: 'list_assignments', args: { stage: 'SUBMITTED', limit: 200 } });
      return { ...b, n: (r.items || []).length };
    } catch {
      return { ...b, n: 0 };
    }
  }));
}

async function waitingBanner(el, brands) {
  if (!el || !brands.length) return;
  const counts = await waitingCounts(brands);
  const total = counts.reduce((a, c) => a + c.n, 0);
  push.badge(total);
  if (!total) return;
  el.innerHTML = `<a class="banner ok ms-waiting" href="${counts.filter((c) => c.n).length === 1 ? `#/p/${counts.find((c) => c.n).id}/ms?tab=approvals` : '#/approvals'}"><b>${total} waiting for your approval</b><span>${counts.filter((c) => c.n).map((c) => `${esc(c.name)}: ${c.n}`).join(' · ')}</span><span class="btn sm primary">Review</span></a>`;
}

/** #/approvals: the one place to approve, across brands (straight to the brand when there's one). */
async function viewApprovals() {
  crumbs([['Projects', '#/'], ['Approvals']]);
  let brands;
  if (isAdmin()) brands = (await getDocs(query(collection(db, 'projects'), orderBy('order')))).docs.filter((d) => d.get('studio')).map((d) => ({ id: d.id, name: d.get('name') }));
  else brands = (await Promise.all(Object.keys(me.projects).filter(isApprover).map((id) => getDoc(doc(db, 'projects', id)).catch(() => null)))).filter((d) => d?.exists() && d.get('studio')).map((d) => ({ id: d.id, name: d.get('name') }));
  if (brands.length === 1) {
    location.replace(`#/p/${brands[0].id}/ms?tab=approvals`);
    return;
  }
  view.innerHTML = `<h1>Approvals</h1><div id="pushBox"></div><div id="ap"><p class="muted">Loading…</p></div>`;
  notifyPanel($('#pushBox'));
  if (!brands.length) {
    $('#ap').innerHTML = '<div class="empty">You don\'t approve for any project yet.</div>';
    return;
  }
  const counts = await waitingCounts(brands);
  push.badge(counts.reduce((a, c) => a + c.n, 0));
  $('#ap').innerHTML = `<div class="list">${counts.map((c) => `<a class="ms-row" href="#/p/${c.id}/ms?tab=approvals"><span></span><span class="t">${esc(c.name)}</span><span class="chip ${c.n ? 'accent' : ''}">${c.n} waiting</span><span></span></a>`).join('')}</div>`;
}

async function viewProject(pid) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name]]);
  view.innerHTML = `
    <h1><span class="swatch" style="background:${esc(p.color)}"></span>${esc(p.name)}</h1>
    <p class="lede">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : ''}</p>
    <div class="grid">
      ${p.studio ? `<a class="card" href="#/p/${pid}/ms"><div class="eyebrow">AI team</div><h3>Marketing Studio</h3><p>Campaigns, creative and approvals with Claude, GPT Dot and Muse. <span class="stat" id="nRev">·</span> waiting for review</p></a>` : ''}
      ${canMedia(pid) ? `<a class="card" href="#/p/${pid}/templates"><div class="eyebrow">Create</div><h3>Social media post templates</h3><p>Write a post from a template and schedule it for every connected platform.</p></a>
      <a class="card" href="#/p/${pid}/posts"><div class="eyebrow">Queue</div><h3>Scheduled &amp; published posts</h3><p><span class="stat" id="nSched">·</span> scheduled</p></a>
      <a class="card" href="#/p/${pid}/accounts"><div class="eyebrow">Platforms</div><h3>Connected accounts</h3><p><span class="stat" id="nAcc">·</span> of ${PKEYS.length} connected</p></a>` : ''}
      ${pid === REPORT_PROJECT && isLead() ? `<a class="card" href="#/p/${pid}/reports"><div class="eyebrow">Team</div><h3>Reports</h3><p>Report what your team did: ${esc(leadTypesText())}. It goes into the Alke Network activity log.</p></a>` : ''}
      ${pid === REPORT_PROJECT && isAdmin() ? `<a class="card" href="#/p/${pid}/app"><div class="eyebrow">Admins</div><h3>Manage ALKÉ app</h3><p>App updates for Android and iPhone, the Chats posting rule, and the Follow list on Home.</p></a>` : ''}
      ${pid === REPORT_PROJECT ? `<a class="card" href="#/p/${pid}/network"><div class="eyebrow">${canMedia(pid) ? 'Material for posts' : 'Across the network'}</div><h3>Network activity</h3><p>What happened across the Alke Network: launches, releases, decisions, team reports.</p></a>` : ''}
      ${canMedia(pid) ? `<a class="card" href="#/p/${pid}/log"><div class="eyebrow">Feedback</div><h3>Activity log</h3><p>What was posted, where, and anything that failed.</p></a>` : ''}
    </div>`;
  if (p.studio) call('studio', { brandId: pid, action: 'dashboard' }).then((d) => { const el = $('#nRev'); if (el) el.textContent = d.approvals.length; }).catch(() => { const el = $('#nRev'); if (el) el.textContent = '-'; });
  if (!canMedia(pid)) return;
  cleanup.push(
    onSnapshot(collection(db, 'projects', pid, 'posts'), (s) => {
      const el = $('#nSched');
      if (el) el.textContent = s.docs.filter((d) => d.get('status') === 'scheduled').length;
    }),
    onSnapshot(collection(db, 'projects', pid, 'accounts'), (s) => {
      const el = $('#nAcc');
      if (el) el.textContent = s.docs.filter((d) => d.get('status') === 'connected').length;
    }),
  );
}

async function viewTemplates(pid) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Post templates']]);
  const snap = await getDocs(query(collection(db, 'projects', pid, 'templates'), orderBy('name')));
  const studio = STUDIOS[pid];
  view.innerHTML = `
    <div class="spread"><div><h1>Social media post templates</h1><p class="lede">Pick a template to create a post.</p></div>
      <div class="row"><a class="btn" href="#/p/${pid}/compose/blank">Blank post</a><a class="btn" href="#/p/${pid}/templates/new/edit">New text template</a></div></div>
    ${studio ? `<a class="card" href="#/p/${pid}/studio" style="margin-bottom:16px;border-color:rgba(196,106,59,.5)"><div class="eyebrow">Post studio</div><h3>${esc(studio.name)}</h3><p>${esc(studio.description)}</p><p style="margin-top:12px"><span class="btn primary sm">Open studio</span></p></a>` : ''}
    ${snap.empty && !studio ? '<div class="empty">No templates yet.</div>' : ''}
    ${!snap.empty && studio ? '<h2>Text templates</h2>' : ''}
    <div class="grid">${snap.docs
      .map((d) => {
        const t = d.data();
        return `<div class="card"><div class="eyebrow">Template</div><h3>${esc(t.name)}</h3><p>${esc(t.description || '')}</p>
          <p class="mono small" style="white-space:pre-wrap;margin-top:10px;color:var(--muted)">${esc((t.caption || '').slice(0, 160))}</p>
          <div class="row" style="margin-top:14px"><a class="btn primary sm" href="#/p/${pid}/compose/${d.id}">Use template</a><a class="btn ghost sm" href="#/p/${pid}/templates/${d.id}/edit">Edit</a></div></div>`;
      })
      .join('')}</div>`;
}

async function viewTemplateEdit(pid, tid) {
  const p = await project(pid);
  const isNew = tid === 'new';
  const t = isNew ? { name: '', fields: [], caption: '', platforms: [] } : (await getDoc(doc(db, 'projects', pid, 'templates', tid))).data();
  if (!t) throw new Error('Template not found');
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Post templates', `#/p/${pid}/templates`], [isNew ? 'New' : t.name]]);
  const fieldsText = (t.fields || []).map((f) => `${f.key} | ${f.label} | ${f.type || 'text'}${f.placeholder ? ` | ${f.placeholder}` : ''}`).join('\n');
  view.innerHTML = `
    <h1>${isNew ? 'New template' : 'Edit template'}</h1>
    <form id="f" class="section">
      <label class="f"><span>Name</span><input type="text" name="name" value="${esc(t.name)}" required></label>
      <label class="f"><span>Description</span><input type="text" name="description" value="${esc(t.description || '')}"></label>
      <label class="f"><span>Fields, one per line: key | Label | type (text, textarea, url) | placeholder</span>
        <textarea name="fields" class="mono" placeholder="headline | Headline | text">${esc(fieldsText)}</textarea></label>
      <label class="f"><span>Caption. Use {{key}} for fields. Lines whose fields are empty are dropped.</span>
        <textarea name="caption" class="caption">${esc(t.caption || '')}</textarea></label>
      <label class="f"><span>Video title (YouTube), optional. Can use {{key}}.</span><input type="text" name="title" value="${esc(t.title || '')}"></label>
      <div class="f"><span class="mono small muted">Platforms selected by default</span>
        <div class="row" style="margin-top:6px">${PKEYS.map((k) => `<label class="check"><input type="checkbox" name="pf" value="${k}" ${(t.platforms || []).includes(k) ? 'checked' : ''}>${PLATFORMS[k].label}</label>`).join('')}</div></div>
      <div class="actions">${isNew ? '' : '<button type="button" class="btn danger ghost" id="del">Delete</button>'}<a class="btn ghost" href="#/p/${pid}/templates">Cancel</a><button class="btn primary">Save template</button></div>
    </form>`;
  const f = $('#f');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const fields = f.fields.value
      .split('\n')
      .map((l) => l.split('|').map((s) => s.trim()))
      .filter((a) => a[0])
      .map(([key, label, type, placeholder]) => ({ key: key.replace(/\W/g, ''), label: label || key, type: ['text', 'textarea', 'url'].includes(type) ? type : 'text', ...(placeholder ? { placeholder } : {}) }));
    const data = {
      name: f.name.value.trim(), description: f.description.value.trim(), fields, caption: f.caption.value, title: f.title.value.trim(),
      platforms: $$('input[name=pf]:checked', f).map((i) => i.value), updatedAt: serverTimestamp(),
    };
    if (isNew) await addDoc(collection(db, 'projects', pid, 'templates'), { ...data, createdAt: serverTimestamp() });
    else await updateDoc(doc(db, 'projects', pid, 'templates', tid), data);
    toast('Template saved.');
    location.hash = `#/p/${pid}/templates`;
  };
  if (!isNew) {
    $('#del').onclick = async () => {
      await deleteDoc(doc(db, 'projects', pid, 'templates', tid));
      toast('Template deleted.');
      location.hash = `#/p/${pid}/templates`;
    };
  }
}

// ---------------------------------------------------------------- studio

let fromStudio = null; // payload handed from a studio iframe to the composer

async function viewStudio(pid) {
  const p = await project(pid);
  const studio = STUDIOS[pid];
  if (!studio) throw new Error('This project has no post studio yet.');
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Post templates', `#/p/${pid}/templates`], [studio.name]]);
  document.body.classList.add('wide');
  view.innerHTML = `
    <div class="banner info small studio-tip">Design the post, then press <b>Schedule in Kedo</b> (image or all slides) or <b>Video → Kedo</b> in the Export bar. Captions, hashtag and first reply come with it.</div>
    <iframe class="studio" id="studio" src="${esc(studio.src)}" title="${esc(studio.name)}"></iframe>`;
  const frame = $('#studio');
  const onMsg = (e) => {
    if (e.origin !== location.origin || e.source !== frame.contentWindow) return;
    if (e.data?.type !== 'kedo:studio-post') return;
    fromStudio = e.data;
    location.hash = `#/p/${pid}/compose/studio`;
  };
  window.addEventListener('message', onMsg);
  cleanup.push(() => window.removeEventListener('message', onMsg));
}

// ---------------------------------------------------------------- composer

async function viewCompose(pid, { tid, postId }, q) {
  const p = await project(pid);
  const accSnap = await getDocs(collection(db, 'projects', pid, 'accounts'));
  const connected = new Set(accSnap.docs.filter((d) => d.get('status') === 'connected').map((d) => d.id));
  const accName = Object.fromEntries(accSnap.docs.map((d) => [d.id, d.get('name')]));

  let post = null;
  let tpl = { name: 'Blank post', fields: [], caption: '', platforms: [] };
  if (postId) {
    post = (await getDoc(doc(db, 'projects', pid, 'posts', postId))).data();
    if (!post) throw new Error('Post not found');
    tid = post.templateId || 'blank';
  }
  let sp = null;
  if (tid === 'studio') {
    sp = fromStudio;
    fromStudio = null;
    if (!sp) {
      location.hash = `#/p/${pid}/studio`;
      return;
    }
    tpl = { name: `Post Studio · ${sp.template}`, fields: [], caption: '', platforms: [] };
  } else if (tid && tid !== 'blank') {
    const t = (await getDoc(doc(db, 'projects', pid, 'templates', tid))).data();
    if (t) tpl = t;
  }
  const duplicate = !!(post && q.get('duplicate'));
  const locked = !duplicate && post && ['publishing', 'published'].includes(post.status);
  const S = {
    values: { ...(post?.fields || {}) },
    text: post?.text ?? renderTemplate(tpl.caption, {}),
    textEdited: !!post,
    title: post?.title ?? '',
    titleEdited: !!post?.title,
    overrides: { ...(post?.overrides || {}) },
    media: [...(post?.media || [])],
    platforms: new Set(post?.platforms || (tpl.platforms || []).filter((k) => connected.has(k))),
    when: post?.scheduledAt ? 'later' : 'now',
    at: post?.scheduledAt ? toDate(post.scheduledAt) : new Date(Date.now() + 3600000),
    video: [...(post?.videoMedia || [])],
    up: { media: 0, video: 0 },
    firstReply: post?.firstReply ?? '',
  };
  if (sp) {
    const c = sp.captions || {};
    const isVideo = sp.media?.length && sp.media.every((m) => m.type.startsWith('video'));
    S.text = c.instagram || c.linkedin || c.x || '';
    S.textEdited = true;
    S.title = sp.template;
    S.titleEdited = true;
    S.overrides = {};
    if (c.x) S.overrides.x = c.x;
    if (c.x && [...c.x].length <= 500) S.overrides.threads = c.x;
    if (c.linkedin) S.overrides.linkedin = c.linkedin;
    S.firstReply = sp.reply || '';
    const wanted = ['facebook', 'instagram', 'threads', 'linkedin', 'x', ...(isVideo ? ['tiktok', 'youtube'] : [])];
    S.platforms = new Set(wanted.filter((k) => connected.has(k)));
  }
  if (duplicate) {
    post = null;
    postId = null;
    if (S.at < new Date()) S.at = new Date(Date.now() + 3600000);
  }

  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Post templates', `#/p/${pid}/templates`], [postId ? 'Edit post' : tpl.name]]);
  view.innerHTML = `
    <div class="spread"><div><h1>${postId ? 'Edit post' : 'New post'}</h1><p class="lede">${esc(tpl.name)}${post?.status ? ` · <span class="chip">${esc(post.status)}</span>` : ''}</p></div></div>
    ${sp ? `<div class="banner ${sp.check?.length ? 'info' : 'ok'}">From the Post Studio. Captions for X, Instagram and LinkedIn are filled in; Threads uses the X caption and Facebook uses the Instagram caption.${
      sp.check?.length ? `<br><b>Hard lines to review:</b><ul class="notes">${sp.check.map((c) => `<li>${esc(c.where)}: ${esc(c.msg)}</li>`).join('')}</ul>` : ' Hard lines clear.'
    }</div>` : ''}
    ${locked ? `<div class="banner info">This post is ${esc(post.status)} and can’t be edited. <a href="#/p/${pid}/posts/${postId}/edit?duplicate=1">Duplicate it</a> instead.</div>` : ''}
    <div class="compose">
      <div>
        ${tpl.fields?.length ? `<div class="section"><h3>Template fields</h3>${tpl.fields
          .map((f) => {
            const v = esc(S.values[f.key] || '');
            const ph = esc(f.placeholder || '');
            return `<label class="f"><span>${esc(f.label)}</span>${
              f.type === 'textarea'
                ? `<textarea data-field="${f.key}" placeholder="${ph}">${v}</textarea>`
                : `<input type="${f.type === 'url' ? 'url' : 'text'}" data-field="${f.key}" value="${v}" placeholder="${ph}">`
            }</label>`;
          })
          .join('')}</div>` : ''}
        <div class="section">
          <div class="spread"><h3>Caption</h3>${tpl.caption ? '<button class="btn ghost sm" id="regen" type="button">Rebuild from template</button>' : ''}</div>
          <textarea class="caption" id="text" placeholder="What do you want to say?">${esc(S.text)}</textarea>
          <label class="f" style="margin-top:12px"><span>First reply: posted as a reply/comment right after the post (put links here). YouTube adds it to the description; TikTok skips it.</span><textarea id="reply" style="min-height:60px">${esc(S.firstReply)}</textarea></label>
          <label class="f"><span>Title (YouTube; also used as the post name in the queue)</span><input type="text" id="title" value="${esc(S.title)}"></label>
        </div>
        <div class="section">
          <h3>Images &amp; video</h3>
          <div class="media" id="media"></div>
          <input type="file" id="file" accept="image/*,video/*" multiple class="hidden">
          <p class="muted small" style="margin:10px 0 0">Goes to every platform. Instagram needs media. X takes up to 4 images or 1 video.</p>
        </div>
        <div class="section">
          <h3>Video for TikTok &amp; YouTube</h3>
          <div class="media" id="vmedia"></div>
          <input type="file" id="vfile" accept="video/*" class="hidden">
          <p class="muted small" style="margin:10px 0 0">Optional. When a video is here, TikTok and YouTube post it, with the caption, title and first reply above, and the other platforms keep the images. Without it, TikTok and YouTube use the shared media (they need a video). Use MP4.</p>
        </div>
        <div class="section">
          <h3>Platforms</h3>
          <div class="row" id="pfs">${PKEYS.map((k) => {
            const on = connected.has(k);
            return `<label class="check ${on ? '' : 'off'}" title="${on ? esc(accName[k] || '') : 'Not connected'}"><input type="checkbox" value="${k}" ${S.platforms.has(k) ? 'checked' : ''} ${on ? '' : 'disabled'}>${PLATFORMS[k].label}</label>`;
          }).join('')}</div>
          ${connected.size < PKEYS.length ? `<p class="muted small" style="margin:10px 0 0">Greyed-out platforms aren’t connected. <a href="#/p/${pid}/accounts">Connect accounts</a></p>` : ''}
        </div>
        <div class="section">
          <h3>When</h3>
          <div class="row"><div class="seg" id="when"><button type="button" data-w="now">Post now</button><button type="button" data-w="later">Schedule</button></div>
          <input type="datetime-local" id="at" style="max-width:260px" value="${localInput(S.at)}">
          <span class="muted small" id="tz">${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}</span></div>
        </div>
        <div class="actions">
          <button class="btn ghost" id="draft" type="button">Save draft</button>
          <button class="btn primary" id="go" type="button"></button>
        </div>
      </div>
      <aside class="previews" id="pv"></aside>
    </div>`;

  const textEl = $('#text');
  const titleEl = $('#title');
  const rebuild = () => {
    S.text = renderTemplate(tpl.caption, S.values);
    textEl.value = S.text;
    if (!S.titleEdited && tpl.title) titleEl.value = S.title = renderTemplate(tpl.title, S.values);
  };
  $$('[data-field]').forEach((el) =>
    el.addEventListener('input', () => {
      S.values[el.dataset.field] = el.value;
      if (!S.textEdited) rebuild();
      else if (!S.titleEdited && tpl.title) titleEl.value = S.title = renderTemplate(tpl.title, S.values);
      renderPreviews();
    }),
  );
  if (!post) rebuild();
  textEl.addEventListener('input', () => {
    S.text = textEl.value;
    S.textEdited = true;
    renderPreviews();
  });
  $('#reply').addEventListener('input', (e) => {
    S.firstReply = e.target.value;
    renderPreviews();
  });
  titleEl.addEventListener('input', () => {
    S.title = titleEl.value;
    S.titleEdited = true;
    renderPreviews();
  });
  $('#regen')?.addEventListener('click', () => {
    S.textEdited = false;
    rebuild();
    renderPreviews();
  });
  $$('#pfs input').forEach((i) =>
    i.addEventListener('change', () => {
      i.checked ? S.platforms.add(i.value) : S.platforms.delete(i.value);
      renderPreviews();
    }),
  );
  const atEl = $('#at');
  const setWhen = (w) => {
    S.when = w;
    $$('#when button').forEach((b) => b.classList.toggle('on', b.dataset.w === w));
    atEl.classList.toggle('hidden', w === 'now');
    $('#tz').classList.toggle('hidden', w === 'now');
    $('#go').textContent = w === 'now' ? 'Publish now' : 'Schedule post';
  };
  $$('#when button').forEach((b) => (b.onclick = () => setWhen(b.dataset.w)));
  setWhen(S.when);
  atEl.addEventListener('change', () => (S.at = new Date(atEl.value)));

  // media: the shared slot, plus a video slot that TikTok and YouTube use when it's filled
  function mediaSlot(key, box, fileEl, dropLabel, single) {
    const render = () => {
      box.innerHTML =
        S[key]
          .map((m, i) => `<div class="thumb">${m.type === 'video' ? `<video src="${esc(m.url)}" muted></video>` : `<img src="${esc(m.url)}" alt="">`}${locked ? '' : `<button type="button" data-rm="${i}" aria-label="Remove">×</button>`}</div>`)
          .join('') +
        Array.from({ length: S.up[key] }, () => `<div class="thumb"><div class="bar up" style="width:0%"></div></div>`).join('') +
        (locked || (single && S[key].length + S.up[key] >= 1) ? '' : `<div class="drop">${dropLabel}</div>`);
      $$('[data-rm]', box).forEach((b) => (b.onclick = () => { S[key].splice(+b.dataset.rm, 1); render(); renderPreviews(); }));
      const drop = $('.drop', box);
      if (drop) {
        drop.onclick = () => fileEl.click();
        drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
        drop.ondragleave = () => drop.classList.remove('over');
        drop.ondrop = (e) => { e.preventDefault(); upload([...e.dataTransfer.files]); };
      }
    };
    async function upload(files) {
      files = files.filter((f) => (single ? /^video\//.test(f.type) : /^(image|video)\//.test(f.type)));
      if (single) files = files.slice(0, 1);
      if (!files.length) return toast(single ? 'This slot takes a video file.' : 'Pick an image or video file.', true);
      S.up[key] += files.length;
      render();
      await Promise.all(
        files.map(async (file) => {
          try {
            const path = `projects/${pid}/media/${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${file.name.replace(/[^\w.-]/g, '_')}`;
            const task = uploadBytesResumable(sref(storage, path), file, { contentType: file.type });
            task.on('state_changed', (st) => {
              const pct = (st.bytesTransferred / st.totalBytes) * 100;
              $$('.bar.up', box).forEach((bar) => (bar.style.width = `${Math.max(parseFloat(bar.style.width) || 0, pct)}%`));
            });
            await task;
            const url = await getDownloadURL(task.snapshot.ref);
            S[key].push({ path, url, type: file.type.startsWith('video') ? 'video' : 'image', contentType: file.type, size: file.size, name: file.name });
          } catch (e) {
            toast(`Upload failed: ${errMsg(e)}`, true);
          } finally {
            S.up[key]--;
            render();
            renderPreviews();
          }
        }),
      );
    }
    fileEl.onchange = () => { upload([...fileEl.files]); fileEl.value = ''; };
    render();
    return upload;
  }
  const uploadMain = mediaSlot('media', $('#media'), $('#file'), '+ Add<br>image / video', false);
  const uploadVideo = mediaSlot('video', $('#vmedia'), $('#vfile'), '+ Add<br>video', true);
  if (sp?.media?.length) {
    const files = sp.media.map((m) => new File([m.blob], m.name, { type: m.type }));
    // A studio video goes to the video slot; images go to the shared slot.
    if (files.every((f) => f.type.startsWith('video'))) uploadVideo(files);
    else uploadMain(files);
  }

  // previews
  const mediaFor = (k) => (['tiktok', 'youtube'].includes(k) && S.video.length ? S.video : S.media);
  function renderPreviews() {
    const keys = PKEYS.filter((k) => S.platforms.has(k));
    $('#pv').innerHTML = keys.length
      ? keys
          .map((k) => {
            const pl = PLATFORMS[k];
            const text = S.overrides[k] ?? S.text;
            const probs = problems(k, text, mediaFor(k), S.title);
            const n = (pl.count || ((t) => [...t].length))(text);
            return `<div class="pv ${probs.length ? 'bad' : ''}">
            <div class="head"><span>${pl.label}${accName[k] ? ` · ${esc(accName[k])}` : ''}</span><span class="count ${n > pl.limit ? 'over' : ''}">${n}/${pl.limit}</span></div>
            ${S.overrides[k] !== undefined ? `<textarea data-ovr="${k}">${esc(text)}</textarea>` : `<div class="body">${esc(text) || '<span class="muted">(no text)</span>'}</div>`}
            ${S.firstReply.trim() && k !== 'tiktok' ? `<div class="small muted" style="margin-top:8px;white-space:pre-wrap">↳ ${k === 'youtube' ? 'in description' : 'first reply'}: ${esc(S.firstReply.trim())}</div>` : ''}
            ${probs.length ? `<ul class="probs">${probs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
            <div class="ovr">${locked ? '' : S.overrides[k] !== undefined ? `<button class="btn ghost sm" data-unovr="${k}" type="button">Use main caption</button>` : `<button class="btn ghost sm" data-doovr="${k}" type="button">Customize for ${pl.label}</button>`}</div>
            </div>`;
          })
          .join('')
      : '<div class="empty">Select at least one platform to see previews.</div>';
    $$('[data-doovr]').forEach((b) => (b.onclick = () => { S.overrides[b.dataset.doovr] = S.text; renderPreviews(); }));
    $$('[data-unovr]').forEach((b) => (b.onclick = () => { delete S.overrides[b.dataset.unovr]; renderPreviews(); }));
    $$('[data-ovr]').forEach((t) =>
      t.addEventListener('input', () => {
        S.overrides[t.dataset.ovr] = t.value;
        const card = t.closest('.pv');
        const pl = PLATFORMS[t.dataset.ovr];
        const n = (pl.count || ((s) => [...s].length))(t.value);
        const c = $('.count', card);
        c.textContent = `${n}/${pl.limit}`;
        c.classList.toggle('over', n > pl.limit);
      }),
    );
    $$('[data-ovr]').forEach((t) => t.addEventListener('blur', renderPreviews));
  }
  renderPreviews();

  if (locked) {
    $$('input, textarea, #draft, #go, #regen, #when button', view).forEach((el) => (el.disabled = true));
    return;
  }

  async function save(status) {
    if (S.up.media || S.up.video) throw new Error('Wait for uploads to finish.');
    const data = {
      templateId: tid && !['blank', 'studio'].includes(tid) ? tid : null,
      templateName: tpl.name,
      fields: S.values,
      text: S.text,
      firstReply: S.firstReply.trim(),
      title: S.title.trim(),
      overrides: Object.fromEntries(Object.entries(S.overrides).filter(([k]) => S.platforms.has(k))),
      media: S.media,
      videoMedia: S.video,
      platforms: PKEYS.filter((k) => S.platforms.has(k)),
      status,
      scheduledAt: status === 'scheduled' ? Timestamp.fromDate(S.at) : null,
      updatedAt: serverTimestamp(),
    };
    if (postId) {
      const cur = (await getDoc(doc(db, 'projects', pid, 'posts', postId))).data();
      if (['publishing', 'published'].includes(cur?.status)) throw new Error(`This post is already ${cur.status}.`);
      await updateDoc(doc(db, 'projects', pid, 'posts', postId), data);
      return postId;
    }
    const r = await addDoc(collection(db, 'projects', pid, 'posts'), { ...data, results: {}, createdAt: serverTimestamp(), createdBy: auth.currentUser.email });
    postId = r.id;
    return r.id;
  }
  const blockers = () => {
    if (!S.platforms.size) return 'Pick at least one platform.';
    const bad = [...S.platforms].map((k) => [k, problems(k, S.overrides[k] ?? S.text, mediaFor(k), S.title).filter((x) => !/skipped|is used/.test(x))]).filter(([, p]) => p.length);
    return bad.length ? `Fix first: ${bad.map(([k, p]) => `${PLATFORMS[k].label} ${p[0]}`).join('; ')}` : null;
  };
  const busy = (on) => ['#draft', '#go'].forEach((s) => ($(s).disabled = on));

  $('#draft').onclick = async () => {
    busy(true);
    try {
      await save('draft');
      toast('Draft saved.');
      location.hash = `#/p/${pid}/posts`;
    } catch (e) {
      toast(errMsg(e), true);
    }
    busy(false);
  };
  $('#go').onclick = async () => {
    const b = blockers();
    if (b) return toast(b, true);
    busy(true);
    try {
      if (S.when === 'later') {
        if (!(S.at > new Date())) throw new Error('Pick a time in the future.');
        await save('scheduled');
        toast(`Scheduled for ${fmt(S.at)}.`);
        location.hash = `#/p/${pid}/posts`;
      } else {
        const id = await save('draft');
        $('#go').textContent = 'Publishing…';
        const r = await call('publishNow', { projectId: pid, postId: id });
        toast(r.status === 'published' ? 'Published everywhere.' : r.status === 'partial' ? 'Some platforms failed. See the queue.' : 'Publishing failed. See the queue.', r.status !== 'published');
        location.hash = `#/p/${pid}/posts`;
      }
    } catch (e) {
      toast(errMsg(e), true);
      setWhen(S.when);
    }
    busy(false);
  };
}

// ---------------------------------------------------------------- queue

async function viewPosts(pid) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Posts']]);
  view.innerHTML = `
    <div class="spread"><div><h1>Posts</h1><p class="lede">Scheduled posts go out automatically at their time (checked every minute).</p></div>
    <a class="btn primary" href="#/p/${pid}/templates">New post</a></div>
    <div id="lists"><p class="muted">Loading…</p></div>`;
  const unsub = onSnapshot(query(collection(db, 'projects', pid, 'posts'), orderBy('createdAt', 'desc'), limit(300)), (snap) => {
    const posts = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const by = (s) => posts.filter((x) => s.includes(x.status));
    const sched = by(['scheduled']).sort((a, b) => toDate(a.scheduledAt) - toDate(b.scheduledAt));
    const hist = by(['published', 'partial', 'failed']).sort((a, b) => (toDate(b.publishedAt) || 0) - (toDate(a.publishedAt) || 0));
    const sec = (title, list, emptyText) =>
      `<h2>${title} <span class="muted mono small">${list.length}</span></h2>${list.length ? `<div class="list">${list.map(item).join('')}</div>` : `<div class="empty">${emptyText}</div>`}`;
    $('#lists').innerHTML =
      (by(['publishing']).length ? sec('Publishing now', by(['publishing']), '') : '') +
      sec('Scheduled', sched, 'Nothing scheduled.') +
      sec('Drafts', by(['draft']), 'No drafts.') +
      sec('History', hist, 'Nothing published yet.');
    bind();
  });
  cleanup.push(unsub);

  function item(x) {
    const m = x.media?.[0];
    const thumb = m ? (m.type === 'video' ? `<video class="mthumb" src="${esc(m.url)}" muted></video>` : `<img class="mthumb" src="${esc(m.url)}" alt="">`) : '<div class="mthumb">TEXT</div>';
    const when =
      x.status === 'scheduled' ? `Scheduled ${fmt(x.scheduledAt)}` : x.status === 'draft' ? `Draft · edited ${fmt(x.updatedAt)}` : x.status === 'publishing' ? 'Publishing…' : `Published ${fmt(x.publishedAt)}`;
    const chips = (x.platforms || [])
      .map((k) => {
        const r = x.results?.[k];
        const label = PLATFORMS[k]?.label || k;
        if (r?.status === 'published') return r.url ? `<a class="chip ok" href="${esc(r.url)}" target="_blank" rel="noopener" title="${esc(r.note || 'Open post')}">✓ ${label} ↗</a>` : `<span class="chip ok" title="${esc(r.note || '')}">✓ ${label}</span>`;
        if (r?.status === 'failed') return `<span class="chip bad" title="${esc(r.error)}">✗ ${label}</span>`;
        return `<span class="chip">${label}</span>`;
      })
      .join('');
    const errs = Object.entries(x.results || {}).filter(([, r]) => r.status === 'failed');
    const acts = [];
    // Marketing Studio posts carry an approved version: they are changed only in the studio.
    if (x.source === 'studio') {
      acts.push(`<a class="btn sm" href="#/p/${pid}/ms/c/${esc(x.contentId)}">Open in studio</a>`);
      if (['failed', 'partial'].includes(x.status)) acts.push(`<button class="btn sm primary" data-now="${x.id}">Retry failed</button>`);
      return `<div class="item">${thumb}<div><div class="meta">${when} · <span class="chip accent">Studio ${esc(x.contentId)} ${esc(x.versionId || '')}</span></div>
      ${x.title ? `<h3>${esc(x.title)}</h3>` : ''}<div class="txt">${esc(x.text)}</div><div class="chips">${chips}</div>
      ${errs.map(([k, r]) => `<div class="small" style="color:var(--bad);margin-top:6px">${esc(PLATFORMS[k]?.label || k)}: ${esc(r.error)}</div>`).join('')}</div>
      <div class="acts">${acts.join('')}</div></div>`;
    }
    if (['draft', 'scheduled', 'failed', 'partial'].includes(x.status)) acts.push(`<a class="btn sm" href="#/p/${pid}/posts/${x.id}/edit">Edit</a>`);
    if (['draft', 'scheduled'].includes(x.status)) acts.push(`<button class="btn sm" data-now="${x.id}">Publish now</button>`);
    if (['failed', 'partial'].includes(x.status)) acts.push(`<button class="btn sm primary" data-now="${x.id}">Retry failed</button>`);
    if (x.status === 'scheduled') acts.push(`<button class="btn sm ghost" data-unsched="${x.id}">Unschedule</button>`);
    if (['published', 'partial', 'failed'].includes(x.status)) acts.push(`<a class="btn sm ghost" href="#/p/${pid}/posts/${x.id}/edit?duplicate=1">Duplicate</a>`);
    if (x.status !== 'publishing') acts.push(`<button class="btn sm ghost danger" data-del="${x.id}">Delete</button>`);
    return `<div class="item">${thumb}<div><div class="meta">${when}${x.templateName ? ` · ${esc(x.templateName)}` : ''}</div>
      ${x.title ? `<h3>${esc(x.title)}</h3>` : ''}<div class="txt">${esc(x.text)}</div><div class="chips">${chips}</div>
      ${errs.map(([k, r]) => `<div class="small" style="color:var(--bad);margin-top:6px">${esc(PLATFORMS[k]?.label || k)}: ${esc(r.error)}</div>`).join('')}</div>
      <div class="acts">${acts.join('')}</div></div>`;
  }
  function bind() {
    $$('[data-now]').forEach((b) =>
      (b.onclick = async () => {
        b.disabled = true;
        b.textContent = 'Publishing…';
        try {
          const r = await call('publishNow', { projectId: pid, postId: b.dataset.now });
          toast(r.status === 'published' ? 'Published.' : 'Some platforms failed.', r.status !== 'published');
        } catch (e) {
          toast(errMsg(e), true);
          b.disabled = false;
        }
      }),
    );
    $$('[data-unsched]').forEach((b) => (b.onclick = () => updateDoc(doc(db, 'projects', pid, 'posts', b.dataset.unsched), { status: 'draft', scheduledAt: null }).then(() => toast('Moved to drafts.'))));
    $$('[data-del]').forEach((b) =>
      (b.onclick = async () => {
        if (b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          b.textContent = 'Click again to delete';
          return;
        }
        await deleteDoc(doc(db, 'projects', pid, 'posts', b.dataset.del));
        toast('Deleted from the queue (already-published posts stay on the platforms).');
      }),
    );
  }
}

// ---------------------------------------------------------------- accounts

async function viewAccounts(pid, q) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Accounts']]);
  let apps = {};
  let appsErr = '';
  try {
    apps = (await call('appConfigStatus')).apps;
  } catch (e) {
    appsErr = errMsg(e);
  }
  const banner = q.get('error') ? `<div class="banner bad">${esc(q.get('error'))}</div>` : q.get('connected') ? `<div class="banner ok">${esc(PLATFORMS[q.get('connected')]?.label || '')} connected.</div>` : '';
  view.innerHTML = `
    <h1>Connected accounts</h1>
    <p class="lede">The ${esc(p.name)} accounts Kedo posts to. Each platform needs its developer app set up once in <a href="#/settings">Settings</a>.</p>
    ${banner}${appsErr ? `<div class="banner bad">Backend not reachable: ${esc(appsErr)}</div>` : ''}
    <div class="grid" id="acc"></div>`;
  const unsub = onSnapshot(collection(db, 'projects', pid, 'accounts'), (snap) => {
    const acc = Object.fromEntries(snap.docs.map((d) => [d.id, d.data()]));
    $('#acc').innerHTML = PKEYS.map((k) => {
      const pl = PLATFORMS[k];
      const a = acc[k];
      const configured = apps[pl.app]?.configured;
      const days = a?.expiresAt && !a.canRefresh ? Math.floor((a.expiresAt - Date.now()) / 86400000) : null;
      const chip = !a ? '<span class="chip">Not connected</span>' : a.status === 'connected' ? '<span class="chip ok">Connected</span>' : a.status === 'choose' ? '<span class="chip warn">Choose account</span>' : `<span class="chip bad">${esc(a.status)}</span>`;
      return `<div class="card">
        <div class="spread"><h3>${pl.label}</h3>${chip}</div>
        ${a?.name ? `<p>${esc(a.name)}</p>` : ''}
        ${days !== null ? `<p class="small ${days < 7 ? '' : 'muted'}" style="${days < 7 ? 'color:var(--warn)' : ''}">Access expires in ${days} days</p>` : ''}
        ${a ? `<p class="small muted mono" style="word-break:break-all">App/client: ${esc(a.clientId || 'not recorded (connected before tracking)')}</p><div class="small mono" id="info-${k}" style="word-break:break-all"></div>` : ''}
        ${a?.status === 'choose' || (a?.choices?.length > 1) ? `<label class="f" style="margin-top:12px"><span>Post as</span><select data-choose="${k}">${a.status === 'choose' ? '<option value="">Choose…</option>' : ''}${a.choices.map((c) => `<option value="${esc(c.id)}" ${c.name === a.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>` : ''}
        <div class="row" style="margin-top:14px">${
          configured
            ? `<button class="btn ${a ? '' : 'primary'} sm" data-connect="${k}">${a ? 'Reconnect' : 'Connect'}</button>${a ? `<button class="btn ghost sm" data-info="${k}">Check</button><button class="btn ghost sm danger" data-disc="${k}">Disconnect</button>` : ''}`
            : `<a class="btn sm" href="#/settings">Set up ${esc(APPS[pl.app].label)} app</a>`
        }</div></div>`;
    }).join('');
    $$('[data-connect]').forEach((b) =>
      (b.onclick = async () => {
        b.disabled = true;
        try {
          const { url } = await call('oauthStart', { projectId: pid, platform: b.dataset.connect, returnTo: location.href.split('#')[0] });
          location.href = url;
        } catch (e) {
          toast(errMsg(e), true);
          b.disabled = false;
        }
      }),
    );
    $$('[data-info]').forEach((b) =>
      (b.onclick = async () => {
        const k = b.dataset.info;
        const el = $(`#info-${k}`);
        b.disabled = true;
        el.textContent = 'Checking…';
        try {
          const r = await call('connectionInfo', { projectId: pid, platform: k });
          const used = r.verifiedClientId || r.recordedClientId;
          const match = used && r.configuredClientId ? (used === r.configuredClientId ? '✓ matches Settings' : '✗ differs from Settings (' + r.configuredClientId + ')') : '';
          el.innerHTML = `${r.verifiedClientId ? `Token issued to: ${esc(r.verifiedClientId)}<br>` : ''}${esc(match)}<br><span class="muted">${esc(r.check || '')}</span>`;
        } catch (e) {
          el.textContent = errMsg(e);
        }
        b.disabled = false;
      }),
    );
    $$('[data-disc]').forEach((b) =>
      (b.onclick = async () => {
        if (b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          b.textContent = 'Click again to disconnect';
          return;
        }
        await call('disconnect', { projectId: pid, platform: b.dataset.disc }).catch((e) => toast(errMsg(e), true));
      }),
    );
    $$('[data-choose]').forEach((s) =>
      (s.onchange = async () => {
        if (!s.value) return;
        try {
          await call('selectTarget', { projectId: pid, platform: s.dataset.choose, targetId: s.value });
          toast('Saved.');
        } catch (e) {
          toast(errMsg(e), true);
        }
      }),
    );
  });
  cleanup.push(unsub);
}

// ---------------------------------------------------------------- log

async function viewLog(pid) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Activity log']]);
  view.innerHTML = `
    <div class="spread"><div><h1>Activity log</h1><p class="lede">Everything Kedo did for ${esc(p.name)}: posts, failures, connections, token warnings.</p></div>
    <select id="flt" style="max-width:200px"><option value="">All platforms</option>${PKEYS.map((k) => `<option value="${k}">${PLATFORMS[k].label}</option>`).join('')}<option value="!error">Errors only</option></select></div>
    <div class="log" id="log"></div>`;
  let rows = [];
  const draw = () => {
    const f = $('#flt').value;
    const list = rows.filter((r) => !f || (f === '!error' ? r.level === 'error' : r.platform === f));
    $('#log').innerHTML = list.length
      ? list
          .map((r) => `<div class="l ${esc(r.level)}"><span class="muted">${fmt(r.at)}</span><span>${esc(PLATFORMS[r.platform]?.label || '·')}</span><span class="m">${esc(r.message)}${r.url ? ` <a href="${esc(r.url)}" target="_blank" rel="noopener">view ↗</a>` : ''}${r.postId ? ` <a class="muted" href="#/p/${pid}/posts/${esc(r.postId)}/edit">post</a>` : ''}</span></div>`)
          .join('')
      : '<div class="empty">Nothing logged yet.</div>';
  };
  $('#flt').onchange = draw;
  cleanup.push(
    onSnapshot(query(collection(db, 'projects', pid, 'logs'), orderBy('at', 'desc'), limit(300)), (snap) => {
      rows = snap.docs.map((d) => d.data());
      draw();
    }),
  );
}

// ---------------------------------------------------------------- network activity

const NET_AREAS = ['network', 'dev', 'team', 'foundation', 'community'];
const NET_STATUS = { live: ['Live', 'ok'], done: ['Done', 'ok'], in_development: ['Coming · in development', 'warn'], planned: ['Coming · planned', 'warn'] };

async function viewNetwork(pid, q) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Network activity']]);
  const days = [7, 30, 90].includes(Number(q.get('days'))) ? Number(q.get('days')) : 7;
  view.innerHTML = `
    <h1>Alke Network activity</h1>
    <p class="lede">Milestones logged across the Alke Network: apps, chain, team, foundation and community. Material for Kedo's posts.</p>
    <div class="banner info small">
      <b>Writing from this log</b>
      <ul class="notes" style="margin:6px 0 0">
        <li>Use only what an entry says. Don't add features, dates, numbers or promises.</li>
        <li><b>Public</b> entries may be posted. <b>Team only</b> entries are background for you: never post or mention them.</li>
        <li><b>Live</b> / <b>Done</b> = available now. <b>Coming</b> = not yet: say it's coming, never that it's out.</li>
        <li>No prices, markets, investment or exchange-listing talk, and no ALKE amounts.</li>
        <li>One entry, or a few related ones, make a post; a week makes a roundup. Nothing new? Don't invent news.</li>
      </ul>
    </div>
    <div class="row" style="margin-bottom:16px">
      <select id="nd" style="max-width:160px">${[7, 30, 90].map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>Last ${d} days</option>`).join('')}</select>
      <select id="na" style="max-width:170px"><option value="">All areas</option>${NET_AREAS.map((a) => `<option value="${a}">${a}</option>`).join('')}</select>
      <select id="np" style="max-width:200px"><option value="">All projects</option></select>
      <select id="nv" style="max-width:190px"><option value="">Public + team only</option><option value="public">Public only</option><option value="team">Team only</option></select>
      <span class="muted small" id="nc"></span>
    </div>
    <div class="list" id="nl"><p class="muted">Loading…</p></div>`;
  $('#nd').onchange = () => (location.hash = `#/p/${pid}/network?days=${$('#nd').value}`);
  let rows;
  try {
    rows = (await call('networkActivity', { action: 'list', days })).entries || [];
  } catch (e) {
    $('#nl').innerHTML = `<div class="banner bad">Couldn't read the activity log: ${esc(errMsg(e))}</div>`;
    return;
  }
  const projs = [...new Set(rows.map((r) => r.project))].sort();
  $('#np').innerHTML += projs.map((p) => `<option value="${esc(p)}">${esc(p)}</option>`).join('');
  const draw = () => {
    const a = $('#na').value, p = $('#np').value, v = $('#nv').value;
    const list = rows.filter((r) => (!a || r.area === a) && (!p || r.project === p) && (!v || (v === 'public') === !!r.public));
    $('#nc').textContent = `${list.length} ${list.length === 1 ? 'entry' : 'entries'}`;
    $('#nl').innerHTML = list.length
      ? list
          .map((r) => {
            const [st, cls] = NET_STATUS[r.status] || [r.status, ''];
            const day = new Date(r.at).toLocaleDateString(undefined, { dateStyle: 'medium' });
            return `<article class="card net" data-public="${r.public ? 'yes' : 'no'}">
              <div class="meta mono small muted">${esc(day)} · ${esc(r.project)} · ${esc(r.area)}${r.kind ? ` · ${esc(REPORT_TYPES[r.kind] || r.kind)}` : ''}${r.byName ? ` · by ${esc(r.byName)}` : ''}</div>
              <h3 style="margin:6px 0 4px">${esc(r.title)}</h3>
              <p>${esc(r.summary)}</p>
              <div class="row" style="gap:6px;margin-top:10px">
                <span class="chip ${cls}">${esc(st)}</span>
                ${r.public ? '<span class="chip ok">Public · may be posted</span>' : '<span class="chip bad">Team only · do not post</span>'}
                ${r.link ? `<a class="chip accent" href="${esc(r.link)}" target="_blank" rel="noopener">link ↗</a>` : ''}
                ${isAdmin() ? `<button class="btn sm ghost" data-pub="${esc(r.id)}" data-to="${r.public ? '' : '1'}">${r.public ? 'Make team only' : 'Make public'}</button>` : ''}
              </div></article>`;
          })
          .join('')
      : '<div class="empty">Nothing logged in this period.</div>';
  };
  ['#na', '#np', '#nv'].forEach((id) => ($(id).onchange = draw));
  $('#nl').onclick = async (e) => {
    const b = e.target.closest('[data-pub]');
    if (!b) return;
    b.disabled = true;
    try {
      await call('reports', { action: 'publish', id: b.dataset.pub, public: !!b.dataset.to });
      const r = rows.find((x) => x.id === b.dataset.pub);
      if (r) r.public = !!b.dataset.to;
      toast(b.dataset.to ? 'Public: Kedo may use it.' : 'Team only now.');
      draw();
    } catch (er) {
      toast(errMsg(er), true);
      b.disabled = false;
    }
  };
  draw();
}

// ---------------------------------------------------------------- reports (leads)

const REPORT_TYPES = { foundation: 'Foundation', community: 'Community activity', ambassadors: 'Ambassador activity', team: 'Team activity' };
const REPORT_STATUS = { done: 'Done', live: 'Live (available now)', in_development: 'In development (coming)', planned: 'Planned (coming)' };
const leadTypes = () => (isAdmin() ? Object.keys(REPORT_TYPES) : me?.projects?.[REPORT_PROJECT]?.reports || []);
const leadTypesText = () => leadTypes().map((t) => REPORT_TYPES[t]?.toLowerCase()).join(', ');
const today = () => localInput(new Date()).slice(0, 10);

async function viewReports(pid, q) {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Reports']]);
  const types = leadTypes();
  const days = [7, 30, 90].includes(Number(q.get('days'))) ? Number(q.get('days')) : 30;
  view.innerHTML = `
    <h1>Team reports</h1>
    <p class="lede">What your team did, in a few plain lines. Each report goes into the Alke Network activity log, signed with your name; Kedo and the team read it there.</p>
    <form class="card" id="rf" style="margin-bottom:24px">
      <input type="hidden" name="rid">
      <div class="row" style="align-items:flex-end">
        <label class="f" style="flex:1;min-width:200px"><span>Type of report</span><select name="type">${types.map((t) => `<option value="${t}">${esc(REPORT_TYPES[t])}</option>`).join('')}</select></label>
        <label class="f" style="flex:1;min-width:200px"><span>Status</span><select name="status">${Object.entries(REPORT_STATUS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        <label class="f" style="width:170px"><span>Date</span><input type="date" name="at" required></label>
      </div>
      <label class="f"><span>Title: one plain line</span><input type="text" name="title" maxlength="120" required placeholder="e.g. Ambassadors held their first meetup in Accra"></label>
      <label class="f"><span>Summary: 1–3 sentences on what happened, for people who weren't there</span><textarea name="summary" rows="3" maxlength="600" required></textarea></label>
      <label class="f"><span>Link (optional, https://)</span><input type="url" name="link" placeholder="https://"></label>
      <p class="small muted">No names of members, emails, wallet addresses or IDs; no price or investment talk. Figures, money or coin (budgets, treasury, cash on hand), are fine while the report is team only, not when it's shared with the community. The log refuses most of these.</p>
      <div class="spread">
        <label class="check"><input type="checkbox" name="pub">May be shared with the community (Kedo may post about it)</label>
        <div class="row"><button type="button" class="btn ghost" id="rcancel" hidden>Cancel edit</button><button class="btn primary" id="rsave">Add report</button></div>
      </div>
    </form>
    <div class="spread"><h2 style="margin:0">Team reports</h2>
      <select id="rd" style="max-width:160px">${[7, 30, 90].map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>Last ${d} days</option>`).join('')}</select></div>
    <p class="small muted">You can change or remove your own reports for 7 days.</p>
    <div class="list" id="rl"><p class="muted">Loading…</p></div>`;
  const f = $('#rf');
  const el = (n) => f.elements.namedItem(n);
  el('at').value = today();
  $('#rd').onchange = () => (location.hash = `#/p/${pid}/reports?days=${$('#rd').value}`);
  let rows = [];
  const reset = () => {
    f.reset();
    el('rid').value = '';
    el('at').value = today();
    $('#rsave').textContent = 'Add report';
    $('#rcancel').hidden = true;
  };
  $('#rcancel').onclick = reset;
  const load = async () => {
    try {
      rows = (await call('reports', { action: 'list', days })).entries || [];
    } catch (e) {
      $('#rl').innerHTML = `<div class="banner bad">${esc(errMsg(e))}</div>`;
      return;
    }
    $('#rl').innerHTML = rows.length
      ? rows
          .map((r) => {
            const day = new Date(r.at).toLocaleDateString(undefined, { dateStyle: 'medium' });
            return `<article class="card">
              <div class="meta mono small muted">${esc(day)} · ${esc(REPORT_TYPES[r.kind] || r.kind || r.area)} · by ${esc(r.mine ? 'you' : r.byName || 'team')}</div>
              <h3 style="margin:6px 0 4px">${esc(r.title)}</h3>
              <p>${esc(r.summary)}</p>
              <div class="row" style="gap:6px;margin-top:10px">
                <span class="chip">${esc(REPORT_STATUS[r.status] || r.status)}</span>
                ${r.public ? '<span class="chip ok">Public</span>' : '<span class="chip">Team only</span>'}
                ${r.link ? `<a class="chip accent" href="${esc(r.link)}" target="_blank" rel="noopener">link ↗</a>` : ''}
                ${r.editable ? `<button class="btn sm ghost" data-edit="${esc(r.id)}">Edit</button><button class="btn sm ghost danger" data-del="${esc(r.id)}">Remove</button>` : ''}
              </div></article>`;
          })
          .join('')
      : '<div class="empty">No team reports in this period yet.</div>';
  };
  $('#rl').onclick = async (e) => {
    const ed = e.target.closest('[data-edit]');
    const del = e.target.closest('[data-del]');
    if (ed) {
      const r = rows.find((x) => x.id === ed.dataset.edit);
      if (!r) return;
      el('rid').value = r.id;
      if (types.includes(r.kind)) el('type').value = r.kind;
      el('status').value = r.status in REPORT_STATUS ? r.status : 'done';
      el('at').value = r.at.slice(0, 10);
      el('title').value = r.title;
      el('summary').value = r.summary;
      el('link').value = r.link || '';
      el('pub').checked = !!r.public;
      $('#rsave').textContent = 'Save changes';
      $('#rcancel').hidden = false;
      window.scrollTo(0, 0);
    }
    if (del) {
      if (del.dataset.sure !== '1') {
        del.dataset.sure = '1';
        del.textContent = 'Sure? Remove';
        return;
      }
      del.disabled = true;
      try {
        await call('reports', { action: 'remove', id: del.dataset.del });
        toast('Removed.');
        load();
      } catch (er) {
        toast(errMsg(er), true);
        del.disabled = false;
      }
    }
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#rsave');
    btn.disabled = true;
    const id = el('rid').value;
    const data = { type: el('type').value, status: el('status').value, at: el('at').value, title: el('title').value, summary: el('summary').value, link: el('link').value.trim(), public: el('pub').checked };
    try {
      if (id) await call('reports', { action: 'edit', id, ...data });
      else await call('reports', { action: 'add', ...data });
      toast(id ? 'Saved.' : 'Added to the activity log.');
      reset();
      load();
    } catch (er) {
      toast(errMsg(er), true);
    } finally {
      btn.disabled = false;
    }
  };
  load();
}

// ---------------------------------------------------------------- team (admins)

// ---------------------------------------------------------------- the ALKÉ Network app (admins)
// Its update screen, Chats posting rule and Home's Follow list, kept in the
// app's own project; changed through the `alkeApp` function (alke_app.js).
const SOCIAL_PLATFORMS = ['x', 'youtube', 'instagram', 'threads', 'tiktok', 'telegram', 'facebook', 'discord', 'linkedin', 'whatsapp', 'reddit', 'github', 'medium', 'web'];
// One field per account: the username (the name, @handle and link follow from it), or a link
// where there's no username (Discord / WhatsApp invites, a website). Saved as the app reads it:
// { platform, name, handle, url } (app_config/socials, social_links_service.dart).
const SOCIAL = {
  x: { label: 'X', url: 'https://x.com/{u}', at: '@' },
  youtube: { label: 'YouTube', url: 'https://www.youtube.com/@{u}', at: '@' },
  instagram: { label: 'Instagram', url: 'https://www.instagram.com/{u}', at: '@' },
  threads: { label: 'Threads', url: 'https://www.threads.net/@{u}', at: '@' },
  tiktok: { label: 'TikTok', url: 'https://www.tiktok.com/@{u}', at: '@' },
  telegram: { label: 'Telegram', url: 'https://t.me/{u}', at: '@' },
  facebook: { label: 'Facebook', url: 'https://www.facebook.com/{u}', at: '' },
  linkedin: { label: 'LinkedIn', url: 'https://www.linkedin.com/company/{u}', at: '' },
  reddit: { label: 'Reddit', url: 'https://www.reddit.com/r/{u}', at: 'r/' },
  github: { label: 'GitHub', url: 'https://github.com/{u}', at: '' },
  medium: { label: 'Medium', url: 'https://medium.com/@{u}', at: '@' },
  discord: { label: 'Discord', link: true },
  whatsapp: { label: 'WhatsApp', link: true },
  web: { label: 'Website', link: true },
};
// What the app shows when the saved list is off or empty (SocialLinksService.builtIn).
const SOCIAL_BUILT_IN = [
  { platform: 'x', handle: '@alke_network' }, { platform: 'youtube', handle: '@alkenetwork' },
  { platform: 'instagram', handle: '@alkenetwork' }, { platform: 'threads', handle: '@alkenetwork' },
  { platform: 'tiktok', handle: '@alke4287' },
];
// The one field's value for a saved account: its username, or its link.
function socialField(it) {
  const P = SOCIAL[it.platform] || SOCIAL.web;
  if (P.link) return it.url || '';
  const h = String(it.handle || '').replace(/^@|^r\//, '');
  return h || String(it.url || '').replace(/\/+$/, '').split('/').pop().replace(/^@/, '');
}
// The account to save from a platform and what was typed: a username, an @handle or a whole link.
function socialItem(platform, raw) {
  const P = SOCIAL[platform] || SOCIAL.web, v = String(raw || '').trim();
  if (!v) return null;
  if (P.link || /^https?:\/\//i.test(v)) {
    const url = v.replace(/^http:\/\//i, 'https://');
    const u = P.link ? '' : url.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop().replace(/^@/, '');
    const host = (() => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return ''; } })();
    return { platform, name: P.label, handle: P.link ? host : P.at + u, url };
  }
  const u = v.replace(/^@|^r\//, '').replace(/\s+/g, '');
  return { platform, name: P.label, handle: P.at + u, url: P.url.replace('{u}', u) };
}
async function viewAlkeApp(pid = 'alke-network') {
  const p = await project(pid);
  crumbs([['Projects', '#/'], [p.name, `#/p/${pid}`], ['Manage ALKÉ app']]);
  view.innerHTML = '<p class="muted">Loading…</p>';
  let data;
  try { data = await call('alkeApp', { action: 'get' }); } catch (er) { view.innerHTML = `<p class="bad">${esc(errMsg(er))}</p>`; return; }
  const v = data.settings.version || {}, st = data.settings.standing || {}, so = data.settings.socials || {};
  const num = (x) => (Number.isInteger(x) ? x : '');
  const saved = so.active === true && Array.isArray(so.items) && so.items.length ? so.items : null;
  const socials = saved || SOCIAL_BUILT_IN;
  // what's known for each platform (the list in use, then the built-in one): picking one fills its account
  const known = {};
  for (const it of [...SOCIAL_BUILT_IN, ...(Array.isArray(so.items) ? so.items : []), ...socials]) known[it.platform] = it;
  const hint = (p) => (SOCIAL[p] || SOCIAL.web).link ? 'https://… (the invite or page link)' : 'username, e.g. alkenetwork';
  const row = (it = {}) => {
    const p = SOCIAL[it.platform] ? it.platform : 'x';
    return `<div class="soc" style="margin:8px 0">
      <div class="row" style="gap:8px">
        <select data-k="platform" style="max-width:150px">${SOCIAL_PLATFORMS.map((k) => `<option value="${k}" ${k === p ? 'selected' : ''}>${SOCIAL[k].label}</option>`).join('')}</select>
        <input type="text" data-k="v" placeholder="${esc(hint(p))}" value="${esc(socialField({ ...it, platform: p }))}" style="flex:1;min-width:180px" autocomplete="off" spellcheck="false">
        <button type="button" class="btn sm ghost danger" data-rm>Remove</button>
      </div>
      <div class="small muted" data-prev style="margin:4px 2px 0"></div></div>`;
  };
  const preview = (r) => {
    const it = socialItem(r.querySelector('[data-k=platform]').value, r.querySelector('[data-k=v]').value);
    r.querySelector('[data-prev]').innerHTML = it ? `Shows as <b>${esc(it.name)}</b> · ${esc(it.handle)} → <a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.url)}</a>` : 'Empty rows are left out.';
  };
  const label = { version: 'App updates', standing: 'Chats posting rule', socials: 'Follow list' };
  view.innerHTML = `
    <h1>Manage ALKÉ app</h1>
    <p class="lede">Settings the app reads live: no new build needed. Every change is saved with your name.</p>

    <form class="card" id="fv" style="margin-bottom:20px">
      <h3>App updates</h3>
      <p class="small muted">Set a platform's build only after you've checked a phone can download it from that store (not in review or TestFlight). The build is the number after + in the version (1.0.13+<b>128</b>).</p>
      <div class="row">
        <label class="f"><span>Android: newest public build</span><input type="number" min="1" name="android" value="${num(v.android)}"></label>
        <label class="f"><span>iPhone: newest public build</span><input type="number" min="1" name="ios" value="${num(v.ios)}"></label>
      </div>
      <label class="check"><input type="checkbox" name="active" ${v.active === true ? 'checked' : ''}> <b>Update screen</b>: phones below these builds must update before using the app</label>
      <label class="check"><input type="checkbox" name="card" ${Number.isInteger(v.androidLatest) || Number.isInteger(v.iosLatest) ? 'checked' : ''}> <b>Home card</b>: "A new version is ready" (Update / Not now) for phones below these builds</label>
      <label class="f"><span>Update screen message</span><input type="text" name="message" maxlength="300" value="${esc(v.message)}"></label>
      <label class="f"><span>What's new (on the Home card, optional)</span><input type="text" name="notes" maxlength="300" value="${esc(v.notes)}"></label>
      <div class="row" style="justify-content:flex-end"><button class="btn primary">Save app updates</button></div>
    </form>

    <form class="card" id="fs" style="margin-bottom:20px">
      <h3>Chats posting rule</h3>
      <p class="small muted">ALKE needed in a person's Main Account to create a group or community, start a direct message, or post in group chats. Replies to a DM someone else started, support chats, chat admins and the team are never held back.</p>
      <div class="row">
        <label class="check"><input type="checkbox" name="active" ${st.active !== false ? 'checked' : ''}> Rule on</label>
        <label class="f"><span>ALKE needed</span><input type="number" min="0" step="any" name="minAlke" value="${typeof st.minAlke === 'number' ? st.minAlke : 5}" style="max-width:140px"></label>
      </div>
      <div class="row" style="justify-content:flex-end"><button class="btn primary">Save posting rule</button></div>
    </form>

    <form class="card" id="fo" style="margin-bottom:20px">
      <h3>Follow ALKÉ Network (Home)</h3>
      <p class="small muted">The social accounts under the roadmap on Home, in this order. For each, pick the platform and type the username; the name and link are filled in for you (check the link under it). Discord, WhatsApp and Website take a link.</p>
      ${saved ? '' : '<div class="banner info small">This is the list the app shows now (built in). Change it and save to use your own.</div>'}
      <div id="socs">${socials.map(row).join('')}</div>
      <div class="row" style="justify-content:space-between"><button type="button" class="btn sm ghost" id="addsoc">Add an account</button><button class="btn primary">Save follow list</button></div>
    </form>

    <h2>Recent changes</h2>
    <div class="list">${(data.history || []).map((h) => `<div class="card small"><b>${esc(label[h.setting] || h.setting)}</b> · ${esc(h.by || '?')} · ${h.at ? esc(fmt(h.at)) : ''}<div class="muted">${esc(Object.entries(h.changes).map(([k, x]) => `${k}: ${x === null ? 'removed' : Array.isArray(x) ? `${x.length} accounts` : x}`).join(' · '))}</div></div>`).join('') || '<p class="muted">No changes yet.</p>'}</div>`;

  const save = async (setting, changes, btn) => {
    btn.disabled = true;
    try { await call('alkeApp', { action: 'set', setting, changes }); toast('Saved. Phones pick it up the next time the app reads it.'); viewAlkeApp(pid); }
    catch (er) { toast(errMsg(er), true); btn.disabled = false; }
  };
  $('#fv').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target, a = f.android.value ? Number(f.android.value) : null, i = f.ios.value ? Number(f.ios.value) : null;
    const card = f.card.checked;
    if (f.active.checked && a == null && i == null) { toast('Set at least one build number before turning on the update screen.', true); return; }
    save('version', { android: a, ios: i, active: f.active.checked, androidLatest: card ? a : null, iosLatest: card ? i : null,
      message: f.message.value, notes: f.notes.value }, f.querySelector('button.primary'));
  });
  $('#fs').addEventListener('submit', (e) => {
    e.preventDefault();
    save('standing', { active: e.target.active.checked, minAlke: Number(e.target.minAlke.value || 0) }, e.target.querySelector('button.primary'));
  });
  const rows = () => [...document.querySelectorAll('#socs .soc')];
  rows().forEach(preview);
  $('#addsoc').addEventListener('click', () => {
    if (rows().length >= 12) { toast('Up to 12 accounts.', true); return; }
    const used = new Set(rows().map((r) => r.querySelector('[data-k=platform]').value));
    const p = SOCIAL_PLATFORMS.find((k) => !used.has(k)) || 'web';
    $('#socs').insertAdjacentHTML('beforeend', row({ platform: p, ...(known[p] || {}) }));
    preview(rows().at(-1)); rows().at(-1).querySelector('[data-k=v]').focus();
  });
  $('#socs').addEventListener('click', (e) => { if (e.target.matches('[data-rm]')) e.target.closest('.soc').remove(); });
  $('#socs').addEventListener('input', (e) => { const r = e.target.closest('.soc'); if (r && e.target.dataset.k === 'v') preview(r); });
  $('#socs').addEventListener('change', (e) => {
    if (e.target.dataset.k !== 'platform') return;
    const r = e.target.closest('.soc'), p = e.target.value, inp = r.querySelector('[data-k=v]');
    inp.placeholder = hint(p);
    inp.value = known[p] ? socialField(known[p]) : (SOCIAL[p].link ? '' : inp.value.replace(/^https?:.*$/i, ''));
    preview(r);
  });
  $('#fo').addEventListener('submit', (e) => {
    e.preventDefault();
    const items = rows().map((r) => socialItem(r.querySelector('[data-k=platform]').value, r.querySelector('[data-k=v]').value)).filter(Boolean);
    const bad = items.find((it) => !/^https:\/\/[^\s/]+\.[^\s]+$/.test(it.url));
    if (bad) { toast(`${bad.name}: that link doesn't look right (it must start with https://).`, true); return; }
    save('socials', { active: items.length > 0, items }, e.target.querySelector('button.primary'));
  });
}

async function viewTeam() {
  crumbs([['Projects', '#/'], ['Team']]);
  view.innerHTML = '<p class="muted">Loading…</p>';
  const [res, projSnap] = await Promise.all([call('team', { action: 'members' }), getDocs(query(collection(db, 'projects'), orderBy('order')))]);
  const projs = projSnap.docs.map((d) => ({ id: d.id, name: d.get('name') }));
  const members = res.members || [];
  const roleText = (m) =>
    Object.entries(m.projects || {})
      .map(([pid, r]) => `${projs.find((x) => x.id === pid)?.name || pid}: ${[r.media ? 'Media' : '', r.studio === 'executive' ? 'Approver' : '', r.lead ? `Lead (${(r.reports || []).map((t) => REPORT_TYPES[t]).join(', ')})` : ''].filter(Boolean).join(' + ')}`)
      .join(' · ');
  view.innerHTML = `
    <h1>Team</h1>
    <p class="lede">Who can sign in to Kedo, and what each person sees. <b>Media</b>: a project's posts, templates and accounts. <b>Lead</b>: reports into the Alke Network activity log, of the types you tick.</p>
    <div class="card" style="margin-bottom:20px"><div class="spread"><div><b>Your name on reports</b><p class="small muted" style="margin:2px 0 0">Signs the reports you file as an admin.</p></div>
      <form class="row" id="myn"><input type="text" name="myname" value="${esc(me.name)}" placeholder="Your name" style="max-width:220px"><button class="btn sm">Save</button></form></div></div>
    <form class="card" id="tf" style="margin-bottom:24px">
      <h3 id="tft">Add a person</h3>
      <div class="row">
        <label class="f" style="flex:1;min-width:220px"><span>Email (their login)</span><input type="email" name="email" required></label>
        <label class="f" style="flex:1;min-width:200px"><span>Name (signs their reports)</span><input type="text" name="pname" maxlength="60" required></label>
      </div>
      ${projs
        .map(
          (p) => `<fieldset class="card" style="margin:10px 0;padding:12px" data-p="${esc(p.id)}"><legend class="small">${esc(p.name)}</legend>
          <div class="row"><label class="check"><input type="checkbox" data-r="media">Media (posts, templates, accounts)</label>
          <label class="check"><input type="checkbox" data-r="approver">Approver (Marketing Studio)</label>
          ${p.id === REPORT_PROJECT ? `<label class="check"><input type="checkbox" data-r="lead">Lead (files reports)</label>` : ''}</div>
          ${p.id === REPORT_PROJECT ? `<div class="row small" style="margin-top:8px"><span class="muted">Report types:</span>${Object.entries(REPORT_TYPES).map(([k, v]) => `<label class="check"><input type="checkbox" data-rt="${k}">${esc(v)}</label>`).join('')}</div>` : ''}
        </fieldset>`,
        )
        .join('')}
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn ghost" id="tcancel" hidden>Cancel</button><button class="btn primary" id="tsave">Add and send invite</button></div>
    </form>
    <h2>People</h2>
    <div class="list" id="tl">${
      members.length
        ? members
            .map(
              (m) => `<div class="card spread"><div><b>${esc(m.name)}</b> <span class="muted small">${esc(m.email)}</span><p class="small">${esc(roleText(m))}</p>
              ${m.invitedAt ? `<p class="small muted">Invited ${fmt(m.invitedAt)}</p>` : ''}${m.lastReportAt ? `<p class="small muted">Last report ${fmt(m.lastReportAt)}</p>` : ''}</div>
              <div class="row"><button class="btn sm ghost" data-edit="${esc(m.uid)}">Edit</button><button class="btn sm ghost" data-invite="${esc(m.uid)}">Resend invite</button><button class="btn sm ghost danger" data-del="${esc(m.uid)}">Remove</button></div></div>`,
            )
            .join('')
        : '<div class="empty">No one yet besides the admins.</div>'
    }</div>`;
  const f = $('#tf');
  const el = (n) => f.elements.namedItem(n);
  $('#myn').onsubmit = async (e) => {
    e.preventDefault();
    const name = e.target.elements.namedItem('myname').value.trim();
    try {
      await call('team', { action: 'setMyName', name });
      me.name = name;
      toast('Saved.');
    } catch (er) {
      toast(errMsg(er), true);
    }
  };
  const fill = (m) => {
    f.reset();
    el('email').value = m?.email || '';
    el('email').readOnly = !!m;
    el('pname').value = m?.name || '';
    $$('fieldset[data-p]', f).forEach((fs) => {
      const r = m?.projects?.[fs.dataset.p] || {};
      fs.querySelector('[data-r=media]').checked = !!r.media;
      fs.querySelector('[data-r=approver]').checked = r.studio === 'executive';
      const lead = fs.querySelector('[data-r=lead]');
      if (lead) lead.checked = !!r.lead;
      $$('[data-rt]', fs).forEach((c) => (c.checked = (r.reports || []).includes(c.dataset.rt)));
    });
    $('#tft').textContent = m ? `Edit ${m.name}` : 'Add a person';
    $('#tsave').textContent = m ? 'Save' : 'Add and send invite';
    $('#tcancel').hidden = !m;
  };
  $('#tcancel').onclick = () => fill(null);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const projects = {};
    $$('fieldset[data-p]', f).forEach((fs) => {
      const media = fs.querySelector('[data-r=media]').checked;
      const lead = !!fs.querySelector('[data-r=lead]')?.checked;
      const reports = $$('[data-rt]', fs).filter((c) => c.checked).map((c) => c.dataset.rt);
      const approver = fs.querySelector('[data-r=approver]').checked;
      if (media || lead || approver) projects[fs.dataset.p] = { media, lead, reports, ...(approver ? { studio: 'executive' } : {}) };
    });
    const btn = $('#tsave');
    btn.disabled = true;
    try {
      const email = el('email').value.trim();
      const r = await call('team', { action: 'saveMember', email, name: el('pname').value, projects });
      if (r.invited) toast(`Saved. ${email} got the invite email: how to sign in, and a link to set their password.`);
      else if (r.inviteError) toast(`Saved, but the invite email wasn't sent (${r.inviteError}). Use Resend invite.`, true);
      else toast('Saved.');
      viewTeam();
    } catch (er) {
      toast(errMsg(er), true);
      btn.disabled = false;
    }
  };
  $('#tl').onclick = async (e) => {
    const ed = e.target.closest('[data-edit]');
    const rs = e.target.closest('[data-invite]');
    const del = e.target.closest('[data-del]');
    if (ed) {
      fill(members.find((m) => m.uid === ed.dataset.edit));
      window.scrollTo(0, 0);
    }
    if (rs) {
      rs.disabled = true;
      try {
        await call('team', { action: 'invite', uid: rs.dataset.invite });
        toast('Invite sent again.');
      } catch (er) {
        toast(errMsg(er), true);
      }
      rs.disabled = false;
    }
    if (del) {
      if (del.dataset.sure !== '1') {
        del.dataset.sure = '1';
        del.textContent = 'Sure? Remove';
        return;
      }
      try {
        await call('team', { action: 'removeMember', uid: del.dataset.del });
        toast('Removed: they can no longer sign in.');
        viewTeam();
      } catch (er) {
        toast(errMsg(er), true);
      }
    }
  };
}

// ---------------------------------------------------------------- settings

async function viewSettings() {
  crumbs([['Projects', '#/'], ['Settings']]);
  view.innerHTML = '<p class="muted">Loading…</p>';
  let st;
  try {
    st = await call('appConfigStatus');
  } catch (e) {
    view.innerHTML = `<h1>Settings</h1><div class="banner bad">Backend not reachable: ${esc(errMsg(e))}. Deploy the Cloud Functions first.</div>`;
    return;
  }
  view.innerHTML = `
    <h1>Platform developer apps</h1>
    <p class="lede">Each platform requires a developer app before Kedo can post for you. Set each one up once; every project uses it.</p>
    <div class="banner info">Redirect URI to register with every platform:<br><code id="ru">${esc(st.redirectUri)}</code> <button class="btn sm ghost" id="cp">Copy</button></div>
    <div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr))">${Object.entries(APPS)
      .map(([k, a]) => {
        const s = st.apps[k] || {};
        return `<form class="card" data-app="${k}">
          <div class="spread"><h3>${esc(a.label)}</h3>${s.configured ? '<span class="chip ok">Set up</span>' : '<span class="chip">Not set up</span>'}</div>
          <ul class="notes">${a.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
          <p class="small"><a href="${a.console}" target="_blank" rel="noopener">Open developer console ↗</a></p>
          <label class="f"><span>Client ID / App ID</span><input type="text" name="clientId" value="${esc(s.clientId)}" autocomplete="off"></label>
          <label class="f"><span>Client secret ${s.configured ? '(saved; leave blank to keep it)' : ''}</span><input type="password" name="clientSecret" autocomplete="new-password"></label>
          ${a.orgs ? `<label class="check" style="margin-bottom:14px"><input type="checkbox" name="orgs" ${s.orgs ? 'checked' : ''}>Company pages (Community Management API approved)</label>` : ''}
          <div class="row" style="justify-content:flex-end"><button class="btn primary sm">Save</button></div></form>`;
      })
      .join('')}</div>`;
  $('#cp').onclick = () => navigator.clipboard.writeText(st.redirectUri).then(() => toast('Copied.'));
  $$('form[data-app]').forEach((f) =>
    (f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await call('saveAppConfig', { app: f.dataset.app, clientId: f.clientId.value, clientSecret: f.clientSecret.value, orgs: f.orgs?.checked });
        toast('Saved.');
        viewSettings();
      } catch (er) {
        toast(errMsg(er), true);
      }
    }),
  );
}
