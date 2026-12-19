// VERIFY / CONFIRM OUTBOUND
// The queued record and the verified goods are compared in one table, in one card
// (Law of Proximity and Common Region).
import { api } from '../api.js';
import { badge, errorPopup, facts, formatDate, formatNumber, h, isOpen, pageHead, popup, show } from '../ui.js';

export async function showVerify(id) {
  let transaction;
  let stock;
  try {
    transaction = await api.getTransaction(id);
    stock = await api.getStock(transaction.itemId);
  } catch (err) {
    return show(pageHead('Failed to load outbound queue.', err.message),
      h('a', { class: 'btn btn-outline', href: '#/outbounds' }, 'Back to transactions'));
  }
  if (!isOpen(transaction)) return location.replace(`#/outbounds/${id}`); // nothing left to verify

  // --- The comparison table ------------------------------------------------------------
  // The quantity starts empty: the user has to count the goods, not copy the screen.
  const counted = h('input', {
    type: 'number',
    min: 0,
    step: 1,
    inputmode: 'numeric',
    placeholder: 'Count the goods',
    'aria-label': 'Verified quantity',
    oninput: update,
  });
  const quantityResult = h('td', {});
  const quantityRow = h('tr', {},
    h('th', { scope: 'row' }, 'Quantity'),
    h('td', { class: 'num' }, `${formatNumber(transaction.quantity)} ${stock.unit}`),
    h('td', {}, counted),
    quantityResult);

  const checks = [
    ['Item', `${stock.itemName} (${stock.itemId})`],
    ['Destination', transaction.destination],
    ['Reference number', transaction.referenceNo],
  ].map(([name, value]) => {
    const box = h('input', { type: 'checkbox', 'aria-label': `${name} is the same on the goods`, onchange: update });
    const result = h('td', {});
    const row = h('tr', {},
      h('th', { scope: 'row' }, name),
      h('td', {}, value),
      h('td', {}, h('label', { class: 'check' }, box, 'Same on the goods')),
      result);
    return { box, result, row };
  });

  // --- Reason and actions ----------------------------------------------------------------
  const reason = h('textarea', { id: 'reason', maxlength: 500, oninput: () => setReasonError('') });
  const reasonMark = h('span', { class: 'required' }, ' *');
  const reasonError = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const guidance = h('p', { class: 'guidance', 'aria-live': 'polite' });
  const actions = h('div', { class: 'actions' });
  const confirmButton = h('button', { type: 'button', onclick: () => send('confirm') });
  const reviewButton = h('button', { type: 'button', onclick: () => send('review') }, 'Flag for review');
  const back = h('a', { class: 'btn btn-subtle', href: '#/outbounds' }, 'Back');

  function readState() {
    const quantity = counted.value.trim() === '' ? null : Number(counted.value);
    const valid = quantity !== null && Number.isInteger(quantity) && quantity >= 0;
    return {
      quantity,
      valid,
      matches: valid && quantity === transaction.quantity,
      differs: valid && quantity !== transaction.quantity,
      allChecked: checks.every(({ box }) => box.checked),
    };
  }

  function update() {
    const { quantity, valid, matches, differs, allChecked } = readState();
    quantityResult.replaceChildren(badge(matches ? 'Match' : differs ? 'Mismatch' : 'Not checked'));
    quantityRow.className = differs ? 'differs' : '';
    for (const { box, result } of checks) result.replaceChildren(badge(box.checked ? 'Match' : 'Not checked'));

    // Von Restorff effect: the safe action is the one solid blue button. That is
    // confirming when all matches, and flagging when the quantity differs.
    // Overriding a mismatch is then the red outlined button.
    confirmButton.textContent = differs ? 'Confirm with override' : 'Confirm outbound';
    confirmButton.className = `btn ${differs ? 'btn-danger' : 'btn-primary'}`;
    confirmButton.disabled = !valid || quantity === 0 || !allChecked;
    reviewButton.className = `btn ${differs ? 'btn-primary' : 'btn-danger'}`;
    reviewButton.disabled = !valid;
    actions.replaceChildren(...(differs ? [reviewButton, confirmButton, back] : [confirmButton, reviewButton, back]));

    reasonMark.hidden = !differs;
    if (differs) {
      const difference = quantity - transaction.quantity;
      guidance.textContent = `The count is ${formatNumber(Math.abs(difference))} ${stock.unit} ${difference > 0 ? 'more' : 'less'} `
        + 'than the record. Flag it for review. To accept the difference, check every detail and give an override reason.';
    } else if (matches && allChecked) {
      guidance.textContent = 'Everything matches. The transaction can be confirmed.';
    } else {
      guidance.textContent = 'Count the goods and check each detail. If a detail is different on the goods, '
        + 'leave it unchecked and flag the transaction for review.';
    }
  }

  function setReasonError(message) {
    reasonError.textContent = message;
    reasonError.hidden = !message;
    reason.setAttribute('aria-invalid', message ? 'true' : 'false');
  }

  async function send(action) {
    const { quantity, differs } = readState();
    const text = reason.value.trim();
    if (!text && (differs || action === 'review')) {
      setReasonError(action === 'review'
        ? 'Explain what has to be reviewed.'
        : 'Explain why the different quantity is accepted.');
      reason.focus();
      return;
    }
    confirmButton.disabled = true;
    reviewButton.disabled = true;
    try {
      if (action === 'confirm') {
        await api.confirm(id, { verifiedQuantity: quantity, ...(differs && { overrideReason: text }) });
        await popup('success', 'Transaction confirmed successfully.', h('p', {}, `${transaction.transactionNo} is confirmed.`));
      } else {
        await api.flagForReview(id, { verifiedQuantity: quantity, reason: text });
        await popup('success', 'Flagged for review',
          h('p', {}, `${transaction.transactionNo} now needs review. Use Edit to correct it.`));
      }
      location.hash = '#/outbounds';
    } catch (err) {
      await errorPopup('The transaction was not saved', err);
      update();
    }
  }

  // --- The page ------------------------------------------------------------------------------
  show(
    pageHead(`Verify ${transaction.transactionNo}`, 'Compare the picked goods with the queued record.', badge(transaction.status)),
    h('div', { class: 'card verify' },
      transaction.reviewReason && h('section', {}, h('p', { class: 'notice' },
        h('strong', {}, 'Flagged for review: '),
        `${transaction.reviewReason} (counted: ${formatNumber(transaction.verifiedQuantity)})`)),
      h('section', {}, facts([
        ['Outbound date', formatDate(transaction.outboundDate)],
        ['Created by', transaction.createdByUsername],
        ['Location', stock.location],
        ['Stock after this outbound', `${formatNumber(stock.available)} ${stock.unit}`],
        transaction.notes && ['Notes', transaction.notes],
      ])),
      h('section', { class: 'flush table-scroll' }, h('table', { class: 'compare' },
        h('thead', {}, h('tr', {},
          ['Detail', 'Queued record', 'Verified goods', 'Result'].map((text) => h('th', { scope: 'col' }, text)))),
        h('tbody', {}, quantityRow, checks.map(({ row }) => row)))),
      h('section', {},
        h('label', { for: 'reason' }, 'Discrepancy / override reason', reasonMark),
        reason, reasonError, guidance, actions)));
  update();
  counted.focus();
}
