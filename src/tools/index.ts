/** Tool modules. Each `register*` function declares its tools through a scope-gated Registrar. */

import { registerQuotes, registerRecipients, registerWebhooks } from "./account-writes.js";
import { Registrar } from "./common.js";
import { register as registerInvoices } from "./invoices.js";
import { registerBalanceMoves, registerBatch, registerTransfers } from "./money-writes.js";
import { register as registerRead } from "./read.js";

export function registerAll(reg: Registrar): void {
  registerRead(reg);
  registerInvoices(reg);
  registerWebhooks(reg);
  registerRecipients(reg);
  registerQuotes(reg);
  registerTransfers(reg);
  registerBatch(reg);
  registerBalanceMoves(reg);
}
