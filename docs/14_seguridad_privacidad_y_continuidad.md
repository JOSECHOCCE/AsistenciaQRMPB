# 14. Seguridad, privacidad y continuidad

## 1. Datos y finalidad

Tratamiento de datos de menores requiere gobierno institucional: responsable, finalidad, fundamento aplicable, aviso, acceso de proveedores, conservación y atención de derechos. Marco de referencia peruano: Ley 29733 y reglamento DS 016-2024-JUS, fuente oficial en documento 21. Este diseño no certifica cumplimiento legal. El colegio valida su aplicación antes de datos reales; no inferir un consentimiento genérico suficiente ni plazos legales inexistentes.

Minimización: código interno, nombre y foto solo para identificación; documento opcional. Sin video, biometría, localización continua o análisis de comportamiento. Sustentos pueden contener datos sensibles; almacenar mínimo indispensable y acceso separado.

## 2. Autorización y autenticación

Deny-by-default por acción/objeto/ámbito/vigencia. Familias autorizadas por vínculo vigente; tutor por sección; registrador por grant y dueño de sesión. No IDs secretos como sustituto de permiso. Revocar roles/grants/cuenta afecta escrituras y nuevas lecturas. ADMIN con MFA; recuperación privilegiada institucional y auditada. Límites de intentos distribuidos y mensajes que no enumeren cuentas; evitar bloquear maliciosamente una cuenta solo por IP compartida escolar.

## 3. QR y medios

Tokens solo en POST HTTPS; no en URL, analytics, localStorage o logs. Fotos/artefactos privados, URLs firmadas cortas o proxy. No datos de menores en Stitch/Engram externo/prompts/capturas públicas. Para la memoria de desarrollo solo IDs de requisitos, decisiones y evidencia técnica saneada.

Validar magic bytes, MIME/extensión, dimensiones, tamaño y decodificación; recodificar quitando EXIF. Rechazar SVG/HTML y contenido incompatible. Escanear adjuntos documentales; si no existe servicio autorizado, admitir solo formatos mínimos con límites y aislamiento, sin ejecución. Deshabilitar macros y fórmulas de importación. CSV exportado neutraliza celdas que puedan ejecutar fórmulas.

## 4. Navegador y API

HTTPS, CSP compatible con cámara y recursos aprobados, escape, consultas parametrizadas, protección CSRF si cookies. Datos personales `Cache-Control: private, no-store`. No service worker que cachee padrones/asistencia/fotos en fase 1. Evitar nombres de alumnos en URLs. Cookies/secretos nunca en bundle. Cuenta de aplicación no puede editar/borrar audit_events. Cifrado de proveedor y backup se verifica en el despliegue, no se presume.

## 5. Amenazas y pruebas

| Amenaza | Control y evidencia |
|---|---|
| Apoderado cambia ID o exportId | Autorización por vínculo en cada acceso, TC de IDOR. |
| Docente selecciona sección ajena | Validación de grant y vigencia en servidor. |
| Copia de carnet | Foto y confirmación, reposición/revocación, sin garantía absoluta. |
| Cambio de ficha antes del clic | Preview congelado y vinculado al usuario/contexto. |
| Doble registro/duplicado job | Unique DB, idempotencia, lease y consumidor deduplicado. |
| Cierre desactualizado | Versión del resumen y bloqueo de sesión. |
| Corregir puerta por ser tutor | Matriz de permisos negativa. |
| Fuga de credenciales | Secret scanning, cuenta mínima y rotación. |
| Ausencias por caída | Pendientes/calidad en revisión; no cierre automático de aula. |
| Autoaprobación encubierta | Autor/decisor separados bajo DT y control server. |

## 6. Retención y derechos

Tabla a aprobar por colegio: categoría, finalidad, plazo, quién autoriza eliminación, excepción por controversia y propagación a copias. Categorías: alumnos/matrículas, asistencia, fotos/carnets, sustentos, auditoría, importaciones/exportaciones, backups. No fijar «365 días legal» sin sustento. Desarrollar dry-run y ejecución autorizada por política; solicitudes del apoderado verifican identidad/vínculo y requieren revisión. No permitir borrado masivo desde rol familiar.

## 7. Contingencia

Sin nube/internet, no confirmación local. Registrar en lista institucional de contingencia protegida y reconciliar por ADMIN con fuente DECLARED_CONTINGENCY. Marcar únicamente los controles, ámbitos y períodos realmente afectados; un incidente de puerta no bloquea automáticamente un aula. Un corte común puede afectar a ambos y debe indicarse expresamente. Distinguir registros confiables de pendientes. No usar ausencia como valor por defecto de un dato desconocido. Respaldos, restauración y responsables en documento 18.
