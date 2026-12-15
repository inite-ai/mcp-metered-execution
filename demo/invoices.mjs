// Test ledger in USDC cents. Posted payments reduce the amount due.
// The buyer purchases a balance lookup. Item and payment history stay local.
const invoices = new Map([
  ['INV-1042', { items: [9500, 3000], posted: [8000, 3000] }],
  ['INV-1043', { items: [4150], posted: [4150] }],
]);
const sum = values => values.reduce((a, b) => a + b, 0);
const decimal = cents => (cents / 100).toFixed(2);
export const purchaseRequest = { name: 'invoice_balance', arguments: { invoiceId: 'INV-1042' } };

export const statusTool = 'invoice_status';

function dueCents(invoiceId) {
  const row = invoices.get(invoiceId);
  if (!row) throw Error('Unknown invoice');
  return sum(row.items) - sum(row.posted);
}

export function invoiceStatus(invoiceId) {
  const status = dueCents(invoiceId) > 0 ? 'open' : 'paid';
  return {
    content: [{ type: /** @type {const} */ ('text'), text: `Invoice ${invoiceId} · ${status}` }],
    structuredContent: { invoiceId, status },
  };
}

export function invoiceBalance(invoiceId) {
  const amountDue = decimal(dueCents(invoiceId));
  const currency = 'USDC';
  const text = `Invoice ${invoiceId} · ${amountDue} ${currency} due`;
  return {
    content: [{ type: /** @type {const} */ ('text'), text }],
    structuredContent: { invoiceId, amountDue, currency },
  };
}
