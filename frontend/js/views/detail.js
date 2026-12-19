// VIEW OUTBOUND TRANSACTION (detail)
import { api } from '../api.js';
import { badge, can, facts, formatDate, formatDateTime, formatNumber, h, isOpen, pageHead, show } from '../ui.js';

export async function showDetail(id) {
  const back = h('a', { class: 'btn btn-subtle', href: '#/outbounds' }, 'Back to transactions');
  let t;
  try {
    t = await api.getTransaction(id);
  } catch (err) {
    return show(pageHead('Unable to load outbound transaction.', err.message), back);
  }
  const item = await api.getStock(t.itemId).catch(() => null);
  const open = isOpen(t);

  show(
    pageHead(t.transactionNo, `Reference ${t.referenceNo}`, badge(t.status)),
    h('div', { class: 'card card-pad stack' },
      facts([
        ['Item', item ? `${item.itemName} (${t.itemId})` : t.itemId],
        ['Quantity', `${formatNumber(t.quantity)} ${item?.unit || ''}`],
        ['Destination', t.destination],
        ['Outbound date', formatDate(t.outboundDate)],
        ['Created', `${formatDateTime(t.createdAt)} by ${t.createdByUsername}`],
        ['Notes', t.notes],
        t.verifiedQuantity !== null && ['Verified quantity', formatNumber(t.verifiedQuantity)],
        t.confirmedAt && ['Confirmed', `${formatDateTime(t.confirmedAt)} by ${t.confirmedBy}`],
        t.overrideReason && ['Override reason', t.overrideReason],
        t.reviewReason && ['Review reason', t.reviewReason],
        t.cancelReason && ['Cancelled because', t.cancelReason],
      ]),
      h('div', { class: 'actions' },
        open && can('edit') && h('a', { class: 'btn btn-outline', href: `#/outbounds/${id}/edit` }, 'Edit'),
        open && can('verify') && (t.status === 'Needs Review'
          ? h('a', { class: 'btn btn-danger', href: `#/outbounds/${id}/verify` }, 'Review')
          : h('a', { class: 'btn btn-primary', href: `#/outbounds/${id}/verify` }, 'Verify')),
        back)));
}
