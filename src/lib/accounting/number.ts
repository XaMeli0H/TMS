// The invoice number (Phase 5): INV- and the load's number; an invoice
// issued after a void carries -2, -3 … (its sequence among the load's
// invoices). invoice_create (migration 0010) builds the same; the table's
// check accepts nothing else. Pure.

const LOAD_NUMBER = /^\d{4}-\d{5,}$/;

/** "INV-2611-00012" for sequence 1, "INV-2611-00012-2" for 2. A RangeError for a malformed load number or sequence. */
export function invoiceNumber(loadNumber: string, sequence: number): string {
  if (!LOAD_NUMBER.test(loadNumber)) throw new RangeError(`Invalid load number: ${JSON.stringify(loadNumber)}`);
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError(`Invalid invoice sequence: ${sequence}`);
  return `INV-${loadNumber}${sequence > 1 ? `-${sequence}` : ""}`;
}

/** The sequence of the next invoice of a load that has `invoicesBefore` invoices (all void, or none). */
export function nextInvoiceSequence(invoicesBefore: number): number {
  return Math.max(0, Math.trunc(invoicesBefore)) + 1;
}
