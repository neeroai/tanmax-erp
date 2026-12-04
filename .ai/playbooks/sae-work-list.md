# SAE work list and Send to SAE

Last tested: 2026-12-04
Routes: /x/sales/sae, /x/sales-order/<id> (header action «Enviar a SAE»)

## Prerequisites
- The company has an active `saeSource` (the demo datasets have none: insert one for the test and delete it after).
- A Confirmed sales order. For the success path its customer needs a `saeKey` row (recordType 'customer').

## Steps
### 1. Work list
Open /x/sales/sae. Rows: customers SAE lacks, approved quotes, released orders.
### 2. Capture a key
Click the first «Capturar clave de SAE» button, fill `input[name="saeKey"]` (spaces are kept), click the dialog's submit button. A key the copy lacks shows inline: «La copia de SAE aún no tiene ese documento…».
### 3. Send to SAE
On the order page wait for hydration (a few seconds after networkidle) before clicking «Enviar a SAE». Customer not in SAE → toast «Primero registra al cliente en SAE». Customer with a key → toast «El pedido está en la lista de envío a SAE» and the order appears on /x/sales/sae.

## Selector Notes
- Toasts: `[data-sonner-toast]`.
- The dialog: `getByRole("dialog")`.

## Common Failures
- Clicking «Enviar a SAE» right after load sends nothing: the page was not hydrated yet.
- Without a VPS Chrome, use Playwright with the cached headless shell (`~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell`).
