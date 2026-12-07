import { createServer, type Socket } from 'node:net';

// Synthetic loopback-only SMTP receiver. No HTTP app or external delivery is started.
export async function localSmtp() {
  const messages: string[] = [], commands: string[] = [], sockets = new Set<Socket>();
  let rejectNext = false;
  const server = createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.setEncoding('utf8'); socket.write('220 synthetic.local ESMTP\r\n');
    let buffer = '', data = false, message = '';
    socket.on('data', chunk => {
      buffer += chunk;
      while (buffer.includes('\r\n')) {
        const end = buffer.indexOf('\r\n'), line = buffer.slice(0, end); buffer = buffer.slice(end + 2);
        if (data) {
          if (line !== '.') { message += line.replace(/^\.\./, '.') + '\r\n'; continue; }
          messages.push(message); message = ''; data = false;
          socket.write(rejectNext ? '451 synthetic retry\r\n' : '250 accepted locally\r\n'); rejectNext = false;
        } else if (/^(EHLO|HELO)/.test(line)) { commands.push(line); socket.write('250-synthetic.local\r\n250 8BITMIME\r\n'); }
        else if (/^(MAIL FROM|RCPT TO|RSET)/.test(line)) socket.write('250 OK\r\n');
        else if (line === 'DATA') { data = true; socket.write('354 send message\r\n'); }
        else if (line === 'QUIT') socket.end('221 bye\r\n');
        else { commands.push(line); socket.write('502 unsupported\r\n'); }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return {
    messages, commands, port: (server.address() as { port: number }).port,
    rejectNext: () => { rejectNext = true; },
    close: async () => { for (const socket of sockets) socket.destroy(); await new Promise<void>(resolve => server.close(() => resolve())); },
  };
}
export function mailText(message: string) {
  const split = message.indexOf('\r\n\r\n'), headers = message.slice(0, split), body = message.slice(split + 4);
  if (/Content-Transfer-Encoding: base64/i.test(headers)) return Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8');
  return body.replace(/=\r\n/g, '').replace(/=([A-F0-9]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
