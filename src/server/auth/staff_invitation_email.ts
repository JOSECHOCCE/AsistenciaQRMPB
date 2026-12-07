import type { RecoveryMail } from './identity_mail_queue.js';

const limaDate = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', day: 'numeric', month: 'long', year: 'numeric',
});
const limaTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Lima', hour: 'numeric', minute: '2-digit', hour12: true,
});

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function staffInvitationMail(message: RecoveryMail, origin: string) {
  const school = message.schoolName || 'Tu colegio';
  const greeting = message.recipientName ? `Hola, ${message.recipientName}.` : 'Hola.';
  const intro = `${school} te invita a activar tu cuenta en AsistenciaQR. Crea tu contraseña para empezar.`;
  const expiry = new Date(message.expiresAt);
  const time = limaTime.format(expiry).replace(/\s*AM$/, ' a. m.').replace(/\s*PM$/, ' p. m.');
  const deadline = `Vence el ${limaDate.format(expiry)} a las ${time}`;
  const terms = 'Hora de Lima · Enlace de un solo uso';
  const footer = 'Si no esperabas esta invitación, puedes ignorar este correo.';
  const crest = new URL('/workspace/school-crest.png', origin);
  const subject = 'Activa tu cuenta de Asistencia Escolar';

  return {
    subject,
    text: `${greeting}\n\n${intro}\n\nActivar mi cuenta\n${message.link}\n\n${deadline}\n${terms}\n\n${footer}`,
    html: `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
  <style>
    @media only screen and (max-width: 600px) {
      .invite-outer { padding-top: 20px !important; padding-bottom: 24px !important; }
      .invite-section { padding-left: 24px !important; padding-right: 24px !important; }
      .invite-header { padding-top: 23px !important; padding-bottom: 22px !important; }
      .invite-body { padding-top: 25px !important; padding-bottom: 26px !important; }
      .invite-title { font-size: 36px !important; line-height: 40px !important; letter-spacing: -.9px !important; }
      .invite-button { display: block !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background:#faf5ef;color:#231a17;font-family:Inter,Arial,sans-serif">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#faf5ef">
    <tr><td align="center" class="invite-outer" style="padding:48px 16px">
      <!--[if mso]><table role="presentation" width="552" align="center"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:552px;background:#fff;border:1px solid #eae0d7;border-radius:14px">
        <tr aria-hidden="true"><td height="5" bgcolor="#7a243a" style="height:5px;font-size:0;line-height:0;border-radius:13px 13px 0 0">&nbsp;</td></tr>
        <tr><td class="invite-section invite-header" style="padding:31px 44px 28px;border-bottom:1px solid #eae0d7">
          <table role="presentation" cellspacing="0" cellpadding="0"><tr>
            <td height="100" valign="middle" style="padding-right:12px">
              <img src="${escapeHtml(crest.href)}" width="48" height="48" alt="" style="display:block;object-fit:contain">
            </td>
            <td valign="middle">
              <div style="font:700 23px/27px Fraunces,Georgia,serif;color:#4a1423">AsistenciaQR</div>
              <div style="font-size:12px;line-height:16px;color:#554640">${escapeHtml(school)}</div>
            </td>
          </tr></table>
        </td></tr>
        <tr><td class="invite-section invite-body" style="padding:33px 44px 34px">
          <h1 class="invite-title" style="margin:0 0 14px;font:700 49px/56px Fraunces,Georgia,serif;letter-spacing:-1.6px;color:#231a17">Activa tu cuenta</h1>
          <p style="margin:0 0 14px;font-size:16px;line-height:24px;font-weight:700">${escapeHtml(greeting)}</p>
          <p style="margin:0 0 25px;font-size:16px;line-height:25px;color:#554640">${escapeHtml(intro)}</p>
          <a class="invite-button" href="${escapeHtml(message.link)}" style="display:inline-block;padding:14px 22px;background:#7a243a;border-radius:8px;color:#fff;font-size:15px;line-height:20px;font-weight:700;text-align:center;text-decoration:none;mso-padding-alt:14px 22px">Activar mi cuenta</a>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:25px"><tr>
            <td style="padding:13px 16px;background:#f8ecef;border-radius:8px">
              <div style="font-size:13px;line-height:19px;font-weight:700;color:#4a1423">${deadline}</div>
              <div style="margin-top:2px;font-size:12px;line-height:18px;color:#554640">${terms}</div>
            </td>
          </tr></table>
        </td></tr>
        <tr><td class="invite-section" style="padding:18px 44px 20px;border-top:1px solid #eae0d7;font-size:12px;line-height:18px;color:#6f5e57">${footer}</td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`,
  };
}
