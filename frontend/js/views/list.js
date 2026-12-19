// VIEW OUTBOUND TRANSACTIONS (list)
import { api } from '../api.js';
import { badge, can, formatDate, formatNumber, h, isOpen, pageHead, show } from '../ui.js';

const STATUSES = ['Queued', 'Needs Review', 'Confirmed', 'Cancelled'];
const NO_FILTERS = { dateFrom: '', dateTo: '', status: '', page: 1 };
// Kept while the user opens a transaction and comes back.
const filters = { ...NO_FILTERS };
export const resetFilters = () => Object.assign(filters, NO_FILTERS);

export async function showList() {
  const results = h('div', { 'aria-live': 'polite' });
  let latest = 0;

  async function load() {
    const request = ++latest; // ignore an old answer that arrives after a newer one
    try {
      // Item names belong to the Inventory Service, so they are looked up there.
      const [transactions, items] = await Promise.all([
        api.listTransactions(filters),
        api.listItems().catch(() => ({ data: [] })),
      ]);
      if (request !== latest) return;
      const names = new Map(items.data.map((item) => [item.itemId, item.itemName]));
      results.replaceChildren(...(transactions.data.length ? table(transactions, names) : [emptyMessage()]));
    } catch (err) {
      if (request !== latest) return;
      results.replaceChildren(h('div', { class: 'empty', role: 'alert' },
        h('h2', {}, 'Unable to load outbound transaction.'),
        h('p', { class: 'muted' }, err.message),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-outline', onclick: load }, 'Try again'))));
    }
  }

  // --- Filters ---------------------------------------------------------------------
  function setFilter(name, value) {
    Object.assign(filters, { [name]: value, page: 1 });
    load();
  }
  const dateField = (name, label) => h('div', {},
    h('label', { for: name }, label),
    h('input', { id: name, type: 'date', value: filters[name], onchange: (event) => setFilter(name, event.target.value) }));
  const statusField = h('select', { id: 'status', onchange: (event) => setFilter('status', event.target.value) },
    h('option', { value: '' }, 'All statuses'),
    STATUSES.map((status) => h('option', { value: status }, status)));
  statusField.value = filters.status;
  const clearFilters = () => {
    resetFilters();
    showList();
  };

  // --- Results ---------------------------------------------------------------------
  const emptyMessage = () => h('div', { class: 'empty' },
    h('h2', {}, 'No Outbound transactions found'),
    h('p', { class: 'muted' }, 'Change or clear the filters to see other transactions.'));

  const pageButton = (text, page, disabled) => h('button', {
    class: 'btn btn-subtle',
    disabled,
    onclick: () => {
      filters.page = page;
      load();
    },
  }, text);

  const column = (text, style) => h('th', { scope: 'col', class: style }, text);

  const table = ({ data, page, limit, total }, names) => [
    h('div', { class: 'table-scroll' }, h('table', {},
      h('thead', {}, h('tr', {},
        column('Transaction'), column('Item'), column('Quantity', 'right'), column('Destination'),
        column('Outbound date'), column('Status'), column('Actions'))),
      h('tbody', {}, data.map((t) => h('tr', {},
        h('td', { class: 'nowrap' }, h('a', { href: `#/outbounds/${t.transactionId}` }, t.transactionNo), h('small', {}, t.referenceNo)),
        h('td', {}, names.get(t.itemId) || t.itemId, h('small', {}, t.itemId)),
        h('td', { class: 'right num' }, formatNumber(t.quantity)),
        h('td', {}, t.destination),
        h('td', { class: 'nowrap' }, formatDate(t.outboundDate)),
        h('td', {}, badge(t.status)),
        h('td', {}, h('div', { class: 'actions' }, rowActions(t)))))))),
    h('div', { class: 'pager' },
      h('span', { class: 'muted' }, `${(page - 1) * limit + 1}–${(page - 1) * limit + data.length} of ${total}`),
      total > limit && h('div', { class: 'actions' },
        pageButton('Previous', page - 1, page === 1),
        pageButton('Next', page + 1, page * limit >= total))),
  ];

  show(
    pageHead('Outbound transactions', 'Goods that leave the warehouse',
      ...(can('create') ? [h('a', { class: 'btn btn-primary', href: '#/outbounds/create' }, 'Create outbound')] : [])),
    h('div', { class: 'card' },
      h('div', { class: 'filters' },
        dateField('dateFrom', 'From date'),
        dateField('dateTo', 'To date'),
        h('div', {}, h('label', { for: 'status' }, 'Status'), statusField),
        h('button', { class: 'btn btn-subtle', type: 'button', onclick: clearFilters }, 'Clear filters')),
      results));
  results.append(h('p', { class: 'empty muted' }, 'Loading…'));
  await load();
}

// Which buttons a row gets depends on its status and on the role of the user.
function rowActions(transaction) {
  const link = (text, style, path = '') => h('a', {
    class: `btn ${style}`,
    href: `#/outbounds/${transaction.transactionId}${path}`,
    'aria-label': `${text} ${transaction.transactionNo}`,
  }, text);

  const buttons = [];
  if (isOpen(transaction)) {
    if (can('edit')) buttons.push(link('Edit', 'btn-outline', '/edit'));
    if (can('verify')) {
      buttons.push(transaction.status === 'Needs Review'
        ? link('Review', 'btn-danger', '/verify')
        : link('Verify', 'btn-primary', '/verify'));
    }
  }
  return buttons.length ? buttons : [link('View', 'btn-subtle')];
}
