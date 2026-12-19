// Small helpers to build the page and show messages.
import { session } from './api.js';

// h('p', { class: 'muted' }, 'text', child) creates an element. Text is always
// inserted as text, never as HTML, so user input cannot inject markup.
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'value') element.value = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return element;
}

export const app = document.getElementById('app');
export const show = (...content) => app.replaceChildren(...content);

// Shows a pop-up and resolves when the user closes it.
export function popup(kind, title, body, buttonText = 'OK') {
  const dialog = document.getElementById('popup');
  dialog.className = `popup ${kind}`;
  document.getElementById('popup-title').textContent = title;
  document.getElementById('popup-body').replaceChildren(...[body].flat().filter(Boolean));
  document.getElementById('popup-button').textContent = buttonText;
  if (!dialog.open) dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }));
}

// The pop-up for an unexpected error, with the ID to find it in the server log.
export function errorPopup(title, err) {
  if (err.status === 401) return Promise.resolve(); // the login screen is already showing
  return popup('error', title, [
    h('p', {}, err.message),
    err.correlationId && h('p', { class: 'hint' }, 'Correlation ID: ', h('span', { class: 'mono' }, err.correlationId)),
  ]);
}

export function facts(entries) {
  return h('dl', { class: 'facts' }, entries.filter(Boolean).map(([name, value]) =>
    h('div', {}, h('dt', {}, name), h('dd', {}, value ?? '–'))));
}

const BADGES = { Queued: 'queued', 'Needs Review': 'review', Confirmed: 'confirmed', Match: 'match', Mismatch: 'mismatch' };
export const badge = (text) => h('span', { class: `badge badge-${BADGES[text] || 'neutral'}` }, text);

export const formatNumber = (value) => new Intl.NumberFormat('en-US').format(value);
export const formatDate = (date) => new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${date}T00:00:00Z`));
export const formatDateTime = (value) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
export function today() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export const pageHead = (title, subtitle, ...actions) => h('div', { class: 'page-head' },
  h('div', {}, h('h1', {}, title), subtitle && h('p', { class: 'muted' }, subtitle)),
  actions.length > 0 && h('div', { class: 'actions' }, actions));

// What each role may do. This only decides which buttons are shown; the API
// Gateway enforces the same rules on every request.
const PERMISSIONS = {
  'Warehouse Staff': ['create', 'edit'],
  'Warehouse Supervisor': ['edit', 'verify'],
  Administrator: ['logs'],
  'Super Admin': ['create', 'edit', 'verify', 'logs'],
};
export const can = (action) => Boolean(PERMISSIONS[session.get()?.user.role]?.includes(action));

export const isOpen = (transaction) => ['Queued', 'Needs Review'].includes(transaction.status);
