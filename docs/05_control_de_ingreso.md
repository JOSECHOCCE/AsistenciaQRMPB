# 05. Control de ingreso al colegio

## 1. Propósito e independencia

Registrar la llegada, no la salida ni permanencia continua. Se habilita por turno y día lectivo. No requiere sesión de aula abierta; tampoco produce presencia o ausencia de aula. La falta de registro se muestra como `NO_ENTRY`, nunca se convierte automáticamente en `ABSENT` de aula.

## 2. Registro ordinario

1. Operador autorizado elige punto y turno permitidos; inicia contexto de escaneo.
2. La cámara decodifica QR localmente; no transmite video. Envía token mediante POST HTTPS.
3. Servidor verifica cuenta, permiso, jornada, matrícula, carnet activo y alumno. La matrícula determina turno; no aceptar cualquier alumno por seleccionar tarde/mañana.
4. Crea preview propio de 30 s (DT configurable) con ficha mínima, foto privada, alumno, contexto, hora y vencimiento. El QR por sí solo no registra.
5. La ficha se congela mientras el operador verifica identidad y confirma. Otras lecturas no la reemplazan.
6. Confirmar revalida permiso, matrícula, token y TTL; guarda ingreso, evento, consumo de preview e idempotencia en una transacción. Éxito visible solo después del commit.
7. Libera para siguiente alumno; limpia foto/datos después de 10 s de inactividad del resultado. Sonido de detección distinto del guardado.

Puntualidad usa la hora de observación del QR recibida por servidor si el preview sigue vigente; no el reloj del dispositivo. El límite de puntualidad es exclusivo: `observed_at < late_from`. Horas reales por turno pendientes de configurar.

## 3. Unicidad y límites

Un ingreso ordinario por `(school_id, student_id, school_day, shift_id)`. Cinco dispositivos concurrentes no crean cinco entradas. Un replay de la misma operación devuelve su resultado; otra operación devuelve conflicto de ya registrado con información mínima autorizada.

Un preview consumido se reconcilia aunque ya haya vencido: devuelve el ingreso existente. Cancelación, revocación, confirmación y cierre compiten mediante bloqueos coherentes. TTL exacto: confirmar en `expires_at` está vencido.

## 4. Cierre general

A la hora configurada de cierre del control de puerta del turno se dejan de crear previews ordinarios. Los previos pueden confirmarse hasta vencer (máximo 30 s bajo DT inicial). El estado pasa OPEN→CLOSING→CLOSED; un job recuperable finaliza después de esa ventana. Al cerrar, los estudiantes esperados sin ingreso confirmado se identifican automáticamente como `NO_ENTRY` o «falta de ingreso» (DEC-16). Mientras el control está abierto, la falta de registro es provisional. No crea ausencias de aula. Si hubo indisponibilidad, calidad REQUIRES_REVIEW; las faltas de datos de puerta no se comunican como ausencias.

No depende de un navegador abierto. Después del cierre del turno de hoy, ADMIN y el personal de Puerta con alcance en ese turno y punto pueden registrar una tardanza directamente con la hora de llegada y el motivo. El ingreso, la auditoría y el evento se guardan en la misma operación. La hora de llegada y la hora del registro quedan separadas. Las correcciones de ingresos existentes y de jornadas anteriores se tramitan mediante revisión administrativa.

## 5. Sin carnet, identidad dudosa y contingencia

Usuario con `gate.scan` puede buscar dentro de su ámbito (código exacto o nombre acotado), verificar foto y documentar motivo. Genera preview manual; no acepta nombre libre como identidad. Si falta foto/no coincide, solicitud administrativa de verificación adicional. Una caída de internet no crea cola offline ni éxito local; se usa protocolo institucional en papel y posterior carga administrativa identificada como contingencia.

Ante timeout, conservar clave de operación no sensible en memoria y consultar resultado por esa clave conocida. Si se perdió la pestaña, consultar ingreso vigente por estudiante/día antes de repetir. No deducir rollback porque la respuesta se perdió.

## 6. Justificación y reporte

Llegada tarde justificada sigue LATE; se añade motivo y estado de justificación. NO_ENTRY se calcula desde padrón esperado, calendario y registros, con calidad de jornada visible; DEC-16 no admite exenciones individuales en nuevas jornadas. Correcciones invalidan/rectifican el registro, mantienen eventos y respetan unicidad. El carnet impreso puede mostrar nombre/foto: token opaco no vuelve anónimo al carnet físico.
