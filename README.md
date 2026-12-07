# AsistenciaQRMPB

Copia de fuentes para colaborar en la documentación del sistema de asistencia escolar.

## Por dónde empezar

- `docs/`: requisitos, reglas y arquitectura.
- `contracts/`: contratos de API y eventos.
- `src/`: implementación de referencia.
- `db/`: esquema y migraciones.
- `tests/`: ejemplos de comportamiento con datos sintéticos.

## Entorno propio

Esta copia no incluye credenciales, base de datos, archivos privados, historial Git, automatizaciones ni configuración del despliegue original. `.env.example` contiene únicamente valores ficticios y campos que cada persona debe configurar para su propio entorno. No proporciona acceso al sistema publicado.

La ejecución requiere Node.js, dependencias del proyecto y una base PostgreSQL propia con los roles y migraciones correspondientes. Los datos y contraseñas de fixtures son exclusivamente sintéticos. Nunca utilices datos reales de estudiantes en pruebas o documentación.

## Colaboración

Documentá los módulos basándote en los contratos y el código. Registrá tus aportes mediante commits y no agregues secretos ni archivos `.env` al repositorio.
