# 15. Experiencia de uso y diseño aprobado

## 1. Flujo obligatorio

Por instrucción posterior del propietario, las nuevas pantallas se preparan una por una en Figma Make, usando referencias visuales aprobadas y prompts basados en los requisitos reales. Antes de redactar cada prompt, explicar al propietario qué hará la persona usuaria, las opciones y las reglas aplicables. La landing `public/landing/index.html` y las pantallas aprobadas siguen siendo referencias visuales. Cada pantalla conserva su brief, revisión y aprobación explícita; no se requieren MCP ni IDs de Stitch.

Por instrucción posterior del propietario, las comprobaciones visuales, la apertura del navegador y las capturas se realizan solo cuando las solicita explícitamente. No se ejecutan pruebas sobre prototipos: las pruebas enfocadas de comportamiento corresponden a la implementación. Los pasos visuales y sus evidencias indicados en este documento quedan condicionados a esa solicitud; la aprobación humana pendiente no se inventa ni se sustituye por pruebas automáticas.

Por superficie: leer reglas/contratos → recuperar referencias aprobadas → explicar acciones y opciones al propietario → completar brief y prompt → generar/refinar en Figma Make → presentar revisión concreta → obtener aprobación explícita → registrar evidencia → integrar → probar comportamiento y fidelidad durante la implementación → presentar implementación funcional. Móvil se aborda cuando el propietario lo autorice. Cambios visibles repiten aprobación de la revisión afectada. Corrección interna sin cambio visual consulta la referencia aprobada y comprueba fidelidad; no exige rediseño artificial.

La falta de Stitch MCP no bloquea frontend. Si falta la referencia o la aprobación explícita del alcance visible, dejar esa superficie en REVIEW y continuar únicamente trabajo independiente autorizado. No aprobar por silencio. Un conjunto de variantes puede aprobarse de forma explícita, enumerado. No generar una aplicación entera antes de revisar el primer flujo crítico.

## 2. Dirección visual

Aplicación operativa institucional, español de Perú, legibilidad y acciones estables. Primero contexto (puerta/aula, fecha, sección), luego identidad y estado, después acción. No mezclar dos controles con el mismo color sin etiqueta. Evitar tarjetas vacías o gráficos decorativos. Diseño debe permitir escaneo frecuente con celular de prestaciones modestas.

REFERENCIAS de evaluación: móvil 390×844, desktop 1440×900, soporte mínimo 360 px y tablet 768. Objetivos táctiles al menos 24×24 CSS px conforme criterio aplicable y preferencia práctica 44 px en acciones frecuentes. WCAG 2.2 AA como objetivo verificable, no certificación automática: contraste, teclado, foco, etiquetas, anuncios de estado y significado que no dependa solo de color/audio.

## 3. Estados obligatorios

Carga, vacío, error, permisos insuficientes, red interrumpida, sesión expirada, éxito y conflicto de versión. Para cámara: sin permiso, dispositivo no disponible, cámara elegible, enfoque/QR inválido. Para aula: PLANNED, OPEN propio/ajeno, cierre en proceso, CLOSED, revisión, transferencia pendiente, resumen obsoleto. Para familias: día no lectivo, matrícula no iniciada, pendiente, presente, ausencia, revisión, datos actualizados hace X y fallo de consulta.

## 4. Diseño reutilizable

Sistema visual y componentes se aprueban primero; cada pantalla reutiliza versiones aprobadas, con estados específicos. Guardar tokens, navegación, recursos, nombres y referencias reales. Briefs individuales en `prompts/stitch/`. El catálogo de superficies de documento 16 enlaza requisitos y tareas. Un carnet o PDF con diseño visible también requiere referencia y revisión humana aprobadas.

## 5. Evidencia

Registrar tarea, superficie, prompt exacto, referencia y archivo local, revisión, capturas sintéticas, variantes cubiertas, aprobación literal/fecha, commit, pruebas y validación funcional. Conservar IDs de proveedor únicamente como antecedentes cuando existan. Estado inicial de todas las pantallas: SIN_DISENO. No enviar fotos/datos de menores, tokens o claves a servicios de diseño.

## 6. Continuidad de la landing

La landing pública es una entrega acotada de T-UX-00-I; no cierra las variantes de navegación autenticada de ST-00. La aprobación anterior de compacto.html se conserva en control/aprobaciones_stitch.md. Los nombres de archivo y la carpeta prompts/stitch son localizadores históricos, no requisitos de proveedor. El servicio stitch_quality_service conserva su contrato histórico para registros Stitch; no lo utiliza la ruta pública ni acredita por sí solo el nuevo flujo directo. No inventar mcpConnected ni IDs para una referencia local.
