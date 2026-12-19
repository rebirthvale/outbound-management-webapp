// ACTIVITY LOG: the outbound audit trail, for the Administrator and Super Admin
import { api } from '../api.js';
import { formatDateTime, h, pageHead, show } from '../ui.js';

const ACTIONS = {
  OutboundCreated: 'Created',
  OutboundUpdated: 'Edited',
  OutboundConfirmed: 'Confirmed',
  OutboundFlaggedForReview: 'Flagged for review',
  OutboundRolledBack: 'Rolled back',
};

export async function showLogs() {
  const filters = { action: '', page: 1, limit: 15 };
  const results = h('div', { 'aria-live': 'polite' }, h('p', { class: 'empty muted' }, 'Loading…'));

  const pageButton = (text, page, disabled) => h('button', {
    class: 'btn btn-subtle',
    disabled,
    onclick: () => {
      filters.page = page;
      load();
    },
  }, text);

  const row = (log) => h('tr', {},
    h('td', { class: 'nowrap' }, formatDateTime(log.createdAt)),
    h('td', {}, log.username || log.userId),
    h('td', {}, ACTIONS[log.action] || log.action,
      log.details?.failedStep && h('small', {}, `Failed step: ${log.details.failedStep}`)),
    h('td', { class: 'nowrap' }, log.entityId
      ? h('a', { href: `#/outbounds/${log.entityId}` }, log.details?.transactionNo || log.entityId)
      : log.details?.referenceNo || '–'),
    h('td', { class: 'mono' }, log.correlationId || '–'));

  async function load() {
    try {
      const { data, page, limit, total } = await api.listActivityLogs(filters);
      if (!data.length) return results.replaceChildren(h('p', { class: 'empty muted' }, 'No activity found'));
      results.replaceChildren(
        h('div', { class: 'table-scroll' }, h('table', {},
          h('thead', {}, h('tr', {},
            ['Time', 'User', 'Action', 'Transaction', 'Correlation ID'].map((text) => h('th', { scope: 'col' }, text)))),
          h('tbody', {}, data.map(row)))),
        h('div', { class: 'pager' },
          h('span', { class: 'muted' }, `${(page - 1) * limit + 1}–${(page - 1) * limit + data.length} of ${total}`),
          total > limit && h('div', { class: 'actions' },
            pageButton('Previous', page - 1, page === 1),
            pageButton('Next', page + 1, page * limit >= total))));
    } catch (err) {
      results.replaceChildren(h('div', { class: 'empty', role: 'alert' },
        h('h2', {}, 'Unable to load the activity log.'),
        h('p', { class: 'muted' }, err.message),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-outline', onclick: load }, 'Try again'))));
    }
  }

  const actionField = h('select', {
    id: 'action',
    onchange: (event) => {
      Object.assign(filters, { action: event.target.value, page: 1 });
      load();
    },
  }, h('option', { value: '' }, 'All actions'), Object.entries(ACTIONS).map(([value, text]) => h('option', { value }, text)));

  show(
    pageHead('Activity log', 'Who did what to the outbound transactions'),
    h('div', { class: 'card' },
      h('div', { class: 'filters' }, h('div', {}, h('label', { for: 'action' }, 'Action'), actionField)),
      results));
  await load();
}
