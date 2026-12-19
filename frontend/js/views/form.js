// CREATE and EDIT OUTBOUND TRANSACTION
import { api } from '../api.js';
import { errorPopup, facts, formatNumber, h, isOpen, pageHead, popup, show, today } from '../ui.js';
import { resetFilters } from './list.js';

const LABELS = {
  itemId: 'Item',
  quantity: 'Quantity',
  destination: 'Destination',
  referenceNo: 'Reference number',
  outboundDate: 'Outbound date',
  notes: 'Notes',
};

// Builds the form used by both screens. onSubmit receives the entered data.
function buildForm({ itemField, values, quantityHint, submitText, onSubmit }) {
  const inputs = {
    itemId: itemField,
    quantity: h('input', { type: 'number', min: 1, step: 1, inputmode: 'numeric', value: values.quantity }),
    destination: h('input', { maxlength: 255, value: values.destination }),
    referenceNo: h('input', { maxlength: 50, value: values.referenceNo }),
    outboundDate: h('input', { type: 'date', value: values.outboundDate }),
    notes: h('textarea', { maxlength: 500, value: values.notes }),
  };
  const errors = {};

  function mark(name, message) {
    if (!inputs[name]) return;
    inputs[name].setAttribute('aria-invalid', message ? 'true' : 'false');
    errors[name].textContent = message || '';
    errors[name].hidden = !message;
  }

  // Shows the fields named in a 400 or 409 answer, and moves to the first one.
  function markFrom({ missingFields = [], invalidFields = [], field, message }) {
    for (const name of missingFields) mark(name, 'This field is mandatory');
    for (const problem of invalidFields) mark(problem.field, `${LABELS[problem.field]} ${problem.message}`);
    if (field) mark(field, message);
    const first = Object.keys(inputs).find((name) => inputs[name].getAttribute('aria-invalid') === 'true');
    if (first) inputs[first].focus();
  }

  function read() {
    const value = (name) => inputs[name].value.trim();
    return {
      itemId: value('itemId'),
      quantity: value('quantity') === '' ? null : Number(value('quantity')),
      destination: value('destination'),
      referenceNo: value('referenceNo'),
      outboundDate: value('outboundDate'),
      notes: value('notes'),
    };
  }

  const field = (name, { wide, hint } = {}) => {
    const input = inputs[name];
    input.id = name;
    input.setAttribute('aria-describedby', `${name}-error`);
    input.addEventListener('input', () => mark(name, null));
    errors[name] = h('p', { class: 'field-error', id: `${name}-error`, hidden: true });
    return h('div', { class: wide ? 'wide' : null },
      h('label', { for: name }, LABELS[name], name !== 'notes' && h('span', { class: 'required' }, ' *')),
      input, hint, errors[name]);
  };

  const submit = h('button', { class: 'btn btn-primary' }, submitText);
  async function onsubmit(event) {
    event.preventDefault();
    if (submit.disabled) return;
    Object.keys(inputs).forEach((name) => mark(name, null));
    submit.disabled = true;
    try {
      await onSubmit(read());
    } finally {
      submit.disabled = false;
    }
  }

  // novalidate: the Validation Service decides, and its answer is shown in a pop-up.
  const form = h('form', { class: 'card card-pad narrow', novalidate: true, onsubmit },
    h('div', { class: 'form-grid' },
      field('itemId', { wide: true }),
      field('quantity', { hint: quantityHint }),
      field('outboundDate'),
      field('destination'),
      field('referenceNo'),
      field('notes', { wide: true })),
    h('p', { class: 'hint form-note' }, 'Fields marked with * are mandatory.'),
    h('div', { class: 'actions' }, submit, h('a', { class: 'btn btn-subtle', href: '#/outbounds' }, 'Cancel')));

  return { form, inputs, mark, markFrom };
}

// Pop-ups for the failures both screens share. The form stays on the page behind
// the pop-up, so everything the user typed is kept.
async function showFailure(err, formApi, { missingTitle, quantity, currentQuantity = 0 }) {
  const { status, body } = err;

  if (status === 400) {
    // Alternative flow 1: empty data
    const isMissing = body.missingFields?.length > 0;
    const text = isMissing
      ? `Fill in: ${body.missingFields.map((name) => LABELS[name]).join(', ')}.`
      : body.invalidFields?.map((problem) => `${LABELS[problem.field]} ${problem.message}.`).join(' ') || body.message;
    await popup('error', isMissing ? missingTitle : 'Check the entered data', h('p', {}, text), 'Back to form');
    formApi.markFrom(body);
  } else if (status === 409 && body.code === 'INSUFFICIENT_STOCK') {
    // Alternative flow 2: insufficient stock
    const maximum = body.available + currentQuantity;
    await popup('error', 'Insufficient stock quantity',
      facts([['Requested', formatNumber(quantity)], ['Available', formatNumber(maximum)]]), 'Back to form');
    formApi.mark('quantity', `Maximum available: ${formatNumber(maximum)}`);
    formApi.inputs.quantity.focus();
  } else if (status === 409) {
    const title = body.code === 'DUPLICATE_REFERENCE' ? 'Reference number already used' : 'The transaction was not saved';
    await popup('error', title, h('p', {}, body.message), 'Back to form');
    formApi.markFrom(body);
  } else {
    await errorPopup('The transaction was not saved', err);
  }
}

const showLoadError = (err) => show(
  pageHead('Unable to load outbound transaction.', err.message),
  h('a', { class: 'btn btn-outline', href: '#/outbounds' }, 'Back to transactions'));

// --- Create ---------------------------------------------------------------------------
export async function showCreate() {
  const itemField = h('select', {});
  async function loadItems() {
    const { data } = await api.listItems();
    const selected = itemField.value;
    itemField.replaceChildren(
      h('option', { value: '' }, 'Select an item'),
      ...data.map((item) => h('option', { value: item.itemId },
        `${item.itemId} · ${item.itemName} (${formatNumber(item.available)} ${item.unit} available)`)));
    itemField.value = selected;
  }
  try {
    await loadItems();
  } catch (err) {
    return showLoadError(err);
  }

  // The same data sent twice (a double click, or a retry after a lost connection)
  // uses the same key, so the server creates only one transaction.
  let lastData;
  let idempotencyKey;

  const formApi = buildForm({
    itemField,
    values: { outboundDate: today() },
    submitText: 'Create outbound',
    async onSubmit(data) {
      const serialized = JSON.stringify(data);
      if (serialized !== lastData) {
        lastData = serialized;
        idempotencyKey = crypto.randomUUID();
      }
      try {
        const created = await api.createOutbound(data, idempotencyKey); // 201
        await popup('success', 'Outbound transaction created', [
          h('p', {}, 'The stock was deducted and the transaction is queued for verification.'),
          facts([
            ['Transaction number', created.transactionNo],
            ['X-Correlation-Id', h('span', { class: 'mono' }, created.correlationId)],
          ]),
        ], 'View transactions');
        resetFilters(); // so that the new transaction is visible in the list
        location.hash = '#/outbounds';
      } catch (err) {
        await showFailure(err, formApi, { missingTitle: 'All Attributes Are Mandatory', quantity: data.quantity });
        loadItems().catch(() => {}); // the stock may have changed meanwhile
      }
    },
  });
  show(pageHead('Create outbound transaction'), formApi.form);
  itemField.focus();
}

// --- Edit -------------------------------------------------------------------------------
export async function showEdit(id) {
  let transaction;
  let stock;
  try {
    transaction = await api.getTransaction(id);
    stock = await api.getStock(transaction.itemId);
  } catch (err) {
    return showLoadError(err);
  }

  const head = pageHead(`Edit ${transaction.transactionNo}`);
  if (!isOpen(transaction)) {
    return show(head, h('div', { class: 'stack' },
      h('p', { class: 'notice' }, `This transaction is ${transaction.status} and can no longer be edited.`),
      h('a', { class: 'btn btn-outline', href: `#/outbounds/${id}` }, 'View transaction')));
  }

  const missingTitle = 'All fields marked with * must be filled.';
  const formApi = buildForm({
    itemField: h('input', { readonly: true, value: `${stock.itemId} · ${stock.itemName}` }),
    values: transaction,
    quantityHint: h('p', { class: 'hint' }, `Up to ${formatNumber(stock.available + transaction.quantity)} ${stock.unit} possible`),
    submitText: 'Save',
    async onSubmit({ itemId, ...data }) { // the item cannot be changed, so it is not sent
      const missingFields = ['quantity', 'destination', 'referenceNo', 'outboundDate']
        .filter((name) => data[name] === null || data[name] === '');
      if (missingFields.length) {
        return showFailure({ status: 400, body: { missingFields } }, formApi, { missingTitle });
      }
      try {
        await api.editOutbound(id, { ...data, version: transaction.version });
        await popup('success', 'Outbound Transaction Updated Successfully', h('p', {}, `${transaction.transactionNo} was saved.`));
        location.hash = '#/outbounds';
      } catch (err) {
        await showFailure(err, formApi, { missingTitle, quantity: data.quantity, currentQuantity: transaction.quantity });
      }
    },
  });

  show(head, h('div', { class: 'stack' },
    transaction.status === 'Needs Review' && h('p', { class: 'notice narrow' },
      h('strong', {}, 'Needs review: '),
      `${transaction.reviewReason} (counted: ${formatNumber(transaction.verifiedQuantity)}). Saving sends it back to the queue.`),
    formApi.form));
  formApi.inputs.quantity.focus();
}
