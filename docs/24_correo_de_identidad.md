# Activar el correo de identidad

El worker de correo de identidad entrega recuperaciones de cuenta y, cuando se habilitan, invitaciones de personal. Los dos flujos usan enlaces de un solo uso y una cola cifrada en PostgreSQL. El correo no envía avisos de asistencia ni permite omitir MFA.

## Invitaciones de personal

1. Aplicar la migración `056_staff_invitation_delivery` con `npm run db:migrate` antes de actualizar el worker.
2. Configurar `APP_URL` con el origen HTTPS público, el remitente institucional autenticado y las credenciales SMTP de la tabla de abajo. En Brevo, completar la verificación de la cuenta y usar una clave SMTP dedicada como `SMTP_PASSWORD`.
3. Poner `STAFF_INVITATION_MAIL_ENABLED=true` junto con `IDENTITY_MAIL_ENABLED=true` en la aplicación y en el worker. Reiniciar ambos y probar con un destinatario controlado. Confirmar que el enlace recibido abre el dominio público y que una segunda activación con el mismo enlace se rechaza.

La invitación y su correo se guardan juntos antes de confirmar la emisión. El worker verifica que siga vigente, sin usar y sin anular antes de enviarla. El aviso «Invitación emitida» confirma el registro, mientras que la recepción se comprueba en el correo. Con la opción apagada, el administrador conserva el enlace que aparece al emitir. Para desactivar envíos, apagar la opción en ambos procesos y conservar la migración y su historial.

## Puesta en marcha en el entorno autorizado

1. Aplicar la migración `044_identity_recovery_delivery` con `npm run db:migrate`. No sobrescribir las conexiones de base de datos existentes con las credenciales de ejemplo.
2. Completar las variables privadas de `.env.local` indicadas debajo. No subir ese archivo, copiar secretos al chat ni usar variables `NEXT_PUBLIC_*`. El remitente y las credenciales deben estar autorizados para el destino SMTP.
3. Iniciar la aplicación con su configuración habitual y mantener un worker activo. Next carga `.env.local`; para el worker puede cargarse explícitamente con Node:

   ```sh
   node --env-file=.env.local --import tsx tools/identity_mail_worker.ts
   ```

   Si el gestor de procesos ya proporciona las variables, usar `npm run identity:mail:worker`. Aplicación y worker deben compartir la misma base, origen canónico y clave de cola. Reiniciar ambos después de cambiar la configuración. En producción, el proceso/scheduler del entorno debe mantener el worker; el servidor web no reemplaza ese proceso.
4. Solicitar recuperación desde el acceso integrado. La API devuelve 202 genérico después de persistir la solicitud; esto confirma aceptación, no llegada a la bandeja del usuario. El worker informa solo conteos saneados. Verificar la entrega externa únicamente con una cuenta y destinatario de prueba autorizados.

## Variables privadas

| Variable | Valor requerido |
|---|---|
| `IDENTITY_MAIL_ENABLED` | `true` para activar recuperación y el worker de correo. |
| `STAFF_INVITATION_MAIL_ENABLED` | `true` para encolar y entregar invitaciones de personal; apagado por defecto. |
| `IDENTITY_MAIL_KEY` | Secreto aleatorio dedicado de 32 bytes codificados en base64; no reutilizar la clave de sesión. |
| `APP_URL` | Origen HTTPS canónico, sin usuario, contraseña, ruta, query o fragmento. HTTP solo para loopback fuera de producción. |
| `SMTP_HOST` | Host o IP del servidor autorizado, sin esquema, puerto añadido o credenciales. |
| `SMTP_PORT` | Puerto entero de 1 a 65535; habitual 587 o 465, según el servidor. |
| `SMTP_TLS_MODE` | `starttls` exige STARTTLS; `implicit` inicia TLS inmediatamente. `local` permite SMTP sin TLS exclusivamente en loopback y fuera de producción. |
| `SMTP_FROM` | Una dirección remitente válida autorizada por el servidor, sin cabeceras añadidas. |
| `SMTP_USER`, `SMTP_PASSWORD` | Ambos o ninguno; sin credenciales solo sirve un relay que autorice ese acceso. No se desactiva la validación de certificados. |

El transporte usa Nodemailer 10.2.1 con tipos incluidos y requiere Node >=20. La configuración sigue la [documentación primaria de SMTP de Nodemailer](https://nodemailer.com/smtp): TLS verificado, acceso a archivos/URLs desactivado y logs del protocolo desactivados. Cada envío tiene un límite total de 25 segundos y cierra su socket; el lease es de 60 segundos.

La cola usa AES-256-GCM con IV nuevo y datos autenticados vinculados al ID y versión del mensaje. Se cifra destinatario y token; la tabla de recuperación conserva únicamente el hash del token. No rotar ni perder `IDENTITY_MAIL_KEY` mientras haya mensajes pendientes: hacer primero un drenaje controlado y conservar la clave anterior para las solicitudes pendientes; no se implementa una rotación automática ni se inventan claves de reemplazo.

## Operación y recuperación de errores

```sh
npm run identity:mail:worker -- --help
npm run identity:mail:worker -- --once --limit 20
npm run identity:mail:worker -- --poll-ms 5000
```

`--once` procesa hasta el límite y termina; por defecto el worker consulta cada 5000 ms y procesa como máximo 20 solicitudes por lote. `--limit` acepta 1–100 y `--poll-ms` 1000–60000. Opciones desconocidas o mal formadas fallan antes de conectarse. SIGINT/SIGTERM detienen nuevos claims y permiten terminar el envío en curso.

Cada claim tiene dueño, lease y fencing. La limpieza y la elección omiten filas bloqueadas para no frenar otros mensajes. Preparar token, hash, auditoría y payload de envío es una sola transacción, con máximo de un segundo por espera de lock y cinco segundos por sentencia; SMTP se ejecuta después del commit. Los reintentos conservan token, vencimiento original y Message-ID incluso después de reiniciar el worker. Se permiten seis intentos, con esperas exponenciales desde cinco segundos. Tras estado terminal se borra el payload cifrado; los errores solo guardan clasificaciones, nunca destinatarios, enlaces ni respuestas privadas del servidor.

Las solicitudes de recuperación de cuentas inexistentes o inactivas tienen la misma aceptación pública y se descartan sin correo. Los enlaces de recuperación vencen como máximo a las 24 horas de la solicitud, cambian la contraseña solo tras confirmación y mantienen MFA. Las invitaciones de personal conservan su plazo de 72 horas. No hay cambio por abrir un enlace ni faltas de asistencia derivadas del correo.

SMTP confirma aceptación por el servidor, no garantiza bandeja de entrada. Si acepta el mensaje y el proceso cae antes de registrar el resultado, puede haber una entrega repetida: se ofrece entrega **al menos una vez**, con el mismo enlace de un solo uso. Un worker antiguo no puede confirmar ni modificar una entrega tras perder lease/fence, pero no puede retirar un mensaje que el SMTP ya aceptó.

## Comprobación local sin correo externo

```sh
npm test -- tests/unit/identity-mail-config.test.ts tests/unit/identity-mail-cli.test.ts tests/integration/identity-mail-st02.test.ts tests/integration/identity-mail-invariants-st02.test.ts
```

La prueba usa PostgreSQL real y un receptor SMTP efímero en `127.0.0.1`, con cuentas sintéticas. Cubre recepción y uso del enlace, respuesta genérica, payload cifrado, reintento estable, claims concurrentes, fencing, vencimiento y worker CLI. No prueba credenciales de producción ni entrega externa. No arranca el servidor web completo ni abre navegador.

Evidencia y aceptación de la tarea: [T-UX-02-I](../control/evidencias/T-UX-02-I.md). No se declara aprobación visual a partir de estas comprobaciones.
