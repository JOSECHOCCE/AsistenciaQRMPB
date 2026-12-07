import { expect, it } from 'vitest';
import { createSmtpSender } from '../../src/server/auth/identity_mail_sender.js';
import type { RecoveryMail } from '../../src/server/auth/identity_mail_queue.js';
import { localSmtp, mailText } from '../helpers/local_smtp.js';

it('renders the invitation for Gmail with escaped names, a public link and a Lima deadline', async () => {
  const smtp = await localSmtp();
  try {
    const origin = 'https://school.example.test';
    const send = createSmtpSender({
      origin, key: Buffer.alloc(32), host: '127.0.0.1', port: smtp.port,
      tlsMode: 'local', from: 'access@example.test',
    });
    const link = origin + '/access?flow=invitation&lang=es#token=synthetic';
    const invitation: RecoveryMail = {
      id: 'synthetic', to: 'teacher@example.test', token: 'synthetic', link,
      expiresAt: '2026-12-09T04:33:22.885Z', messageId: '<invitation@example.test>',
      invitation: true, recipientName: 'Ana <Prueba>', schoolName: 'Colegio A & B',
    };
    await send(invitation);
    const parts = smtp.messages[0].split(/\r\n--[^\r\n]+\r\n/);
    const plain = mailText(parts.find(part => /^Content-Type: text\/plain/i.test(part))!);
    const html = mailText(parts.find(part => /^Content-Type: text\/html/i.test(part))!);
    expect(html).toContain('src="' + origin + '/workspace/school-crest.png"');
    expect(html).toContain('Hola, Ana &lt;Prueba&gt;.');
    expect(html).toContain('Colegio A &amp; B');
    expect(html).toContain('href="' + link.replace('&', '&amp;') + '"');
    expect(html).toContain('Activar mi cuenta');
    expect(html).toContain('Enlace de un solo uso');
    expect(html.replace(/\s+/g, ' ')).toContain('8 de diciembre de 2026 a las 11:33 p. m.');
    expect(plain).toContain(link);
    expect(plain).toContain('Hola, Ana <Prueba>.');
    expect(plain).toContain('Hora de Lima');

    await send({ ...invitation, invitation: true, recipientName: undefined, schoolName: undefined });
    const unnamed = smtp.messages[1].split(/\r\n--[^\r\n]+\r\n/)
      .find(part => /^Content-Type: text\/html/i.test(part))!;
    expect(mailText(unnamed)).toContain('Hola.');

    const recoveryLink = origin + '/access?flow=reset#token=synthetic';
    await send({ ...invitation, link: recoveryLink, invitation: undefined });
    expect(smtp.messages[2]).not.toContain('Content-Type: text/html');
    expect(mailText(smtp.messages[2])).toContain(recoveryLink);
  } finally {
    await smtp.close();
  }
});
