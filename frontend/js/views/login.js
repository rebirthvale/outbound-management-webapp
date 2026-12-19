// LOGIN
import { api, session } from '../api.js';
import { h, show } from '../ui.js';

const DEMO_ACCOUNTS = [
  ['Warehouse Staff', 'staff', 'Staff@123'],
  ['Supervisor', 'supervisor', 'Supervisor@123'],
  ['Administrator', 'admin', 'Admin@123'],
  ['Super Admin', 'superadmin', 'SuperAdmin@123'],
];

export function showLogin(onSuccess) {
  const username = h('input', { id: 'username', autocomplete: 'username' });
  const password = h('input', { id: 'password', type: 'password', autocomplete: 'current-password' });
  const error = h('p', { class: 'notice notice-error', role: 'alert', hidden: true });
  const submit = h('button', { class: 'btn btn-primary' }, 'Log in');

  async function onsubmit(event) {
    event.preventDefault();
    error.hidden = true;
    submit.disabled = true;
    try {
      const { token, user } = await api.login(username.value, password.value);
      session.set({ token, user });
      onSuccess();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      submit.disabled = false;
    }
  }

  const demoButton = ([role, name, secret]) => h('button', {
    class: 'btn btn-subtle',
    type: 'button',
    onclick: () => {
      username.value = name;
      password.value = secret;
      submit.focus();
    },
  }, role);

  show(h('div', { class: 'card card-pad login' },
    h('h1', {}, 'Outbound Management'),
    h('p', { class: 'muted' }, 'Warehouse Management System'),
    h('form', { onsubmit, novalidate: true },
      h('div', {}, h('label', { for: 'username' }, 'Username'), username),
      h('div', {}, h('label', { for: 'password' }, 'Password'), password),
      error, submit),
    h('div', { class: 'demo' },
      h('p', { class: 'muted' }, 'Demo accounts: choose a role to fill in the form.'),
      h('div', { class: 'grid' }, DEMO_ACCOUNTS.map(demoButton)))));
  username.focus();
}
