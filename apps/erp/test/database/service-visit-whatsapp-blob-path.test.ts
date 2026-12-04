// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { isWhatsappAttachmentBlobPath } from "../../app/modules/service/service.visit-whatsapp-blob-path";

it("binds Meta and Bird blob URLs to their exact source account, message and filename", () => {
  const check = (path: string, account = '123456789', message = 'wamid.a+b', filename = 'foto de obra.jpg') =>
    isWhatsappAttachmentBlobPath(`https://blob.invalid${path}`, account, message, filename);
  expect(check('/inbox/whatsapp/123456789/wamid.a_b/foto_de_obra.jpg')).toBe(true);
  expect(check('/inbox/whatsapp/123456789/bird-m-1/0-foto_de_obra.jpg', '123456789', 'bird-m-1')).toBe(true);
  expect(check('/inbox/whatsapp/123456789/bird-m-1/12-foto_de_obra.jpg', '123456789', 'bird-m-1')).toBe(true);
  for (const path of [
    '/other/123456789/wamid.a_b/foto_de_obra.jpg',
    '/inbox/whatsapp/999999999/wamid.a_b/foto_de_obra.jpg',
    '/inbox/whatsapp/123456789/wamid.other/foto_de_obra.jpg',
    '/inbox/whatsapp/123456789/wamid.a_b/other.jpg',
    '/inbox/whatsapp/123456789/wamid.a_b/%66oto_de_obra.jpg',
    '/inbox/whatsapp/123456789/wamid.a_b/%252e%252e/foto_de_obra.jpg',
    '/inbox/whatsapp/123456789/other/../wamid.a_b/foto_de_obra.jpg',
    '/inbox/whatsapp/123456789/wamid.a_b/foto_de_obra.jpg?token=not-allowed'
  ]) expect(check(path)).toBe(false);
  expect(isWhatsappAttachmentBlobPath('https://blob.invalid:8443/inbox/whatsapp/123456789/wamid.a_b/foto_de_obra.jpg', '123456789', 'wamid.a+b', 'foto de obra.jpg')).toBe(false);
});
