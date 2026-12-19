// Entry point: login check, top bar and the routes (#/...).
import { session } from './api.js';
import { app, can, h, pageHead, show } from './ui.js';
import { showLogin } from './views/login.js';
import { resetFilters, showList } from './views/list.js';
import { showCreate, showEdit } from './views/form.js';
import { showVerify } from './views/verify.js';
import { showDetail } from './views/detail.js';
import { showLogs } from './views/logs.js';

// [pattern, view, permission needed]
const ROUTES = [
  [/^\/outbounds$/, showList],
  [/^\/outbounds\/create$/, showCreate, 'create'],
  [/^\/outbounds\/(\d+)$/, showDetail],
  [/^\/outbounds\/(\d+)\/edit$/, showEdit, 'edit'],
  [/^\/outbounds\/(\d+)\/verify$/, showVerify, 'verify'],
  [/^\/activity-log$/, showLogs, 'logs'],
];

function logOut() {
  session.clear();
  history.replaceState(null, '', location.pathname);
  render();
}

function renderTopbar(path) {
  const topbar = document.getElementById('topbar');
  const current = session.get();
  topbar.hidden = !current;
  if (!current) return;
  const link = (href, text, active) => h('a', { href: `#${href}`, 'aria-current': active ? 'page' : null }, text);
  topbar.replaceChildren(
    h('strong', {}, 'Outbound Management'),
    h('nav', { 'aria-label': 'Main' },
      link('/outbounds', 'Transactions', path.startsWith('/outbounds')),
      can('logs') && link('/activity-log', 'Activity log', path === '/activity-log')),
    h('div', { class: 'user' },
      h('span', {}, current.user.username, h('small', {}, current.user.role)),
      h('button', { class: 'btn', type: 'button', onclick: logOut }, 'Log out')));
}

function render() {
  const path = location.hash.slice(1) || '/outbounds';
  renderTopbar(path);
  document.getElementById('popup').close();
  if (!session.get()) {
    resetFilters(); // the next user starts with the full list
    return showLogin(render);
  }

  for (const [pattern, view, permission] of ROUTES) {
    const match = path.match(pattern);
    if (!match) continue;
    if (permission && !can(permission)) {
      return show(pageHead('Not permitted', 'Your role cannot open this page.'),
        h('a', { class: 'btn btn-outline', href: '#/outbounds' }, 'Back to transactions'));
    }
    app.replaceChildren();
    window.scrollTo(0, 0);
    return view(...match.slice(1));
  }
  location.hash = '#/outbounds';
}

window.addEventListener('hashchange', render);
window.addEventListener('session-expired', render);
render();
