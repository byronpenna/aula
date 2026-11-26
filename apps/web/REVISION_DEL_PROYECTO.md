# Aula Virtual Linares · Inventario y guía de mejoras

**Revisión del repositorio local · 26 de noviembre de 2026.** Incluye el aula, la web pública, la API, PostgreSQL, los contratos, la infraestructura, la automatización y las pruebas. Se consideraron también los archivos en desarrollo del árbol de trabajo. «Existe» significa que se encontró implementación local. El despliegue, el estado actual de AWS y la ejecución de las suites requieren verificación independiente. Todas las instrucciones de este documento son para trabajo futuro.

## Por dónde empezar

1. **Antes del siguiente despliegue**, validar en un ambiente de pruebas el acceso por colegio, las migraciones y la recuperación desde una copia. Un error aquí afecta a todos los módulos.
2. **Antes de habilitar archivos y cobros para familias**, verificar la descarga de archivos autorizados, el escaneo y la conciliación de operaciones repetidas o interrumpidas.
3. **Como siguiente entrega académica**, terminar la asistencia desde el curso hasta la ficha del alumno. El servidor ya tiene el contrato. Después se pueden incorporar ausencias al seguimiento temprano.
4. **Antes de emitir boletas**, acordar la escala, el redondeo, las ponderaciones y el tratamiento de notas pendientes. Después implementar la vista imprimible sobre los datos publicados.
5. **En cada entrega**, incluir una prueba de aceptación del flujo completo y registrar el ambiente, la revisión del código y el resultado.

## Inventario y acciones por área

Las rutas de código escritas entre comillas invertidas son relativas a la raíz del monorepo. Las cifras sugeridas para pruebas son ejemplos; las reglas de negocio que requieren decisión del colegio se indican expresamente.

### Identidad y administración

| Área y capacidad existente | Qué mejorar o completar | Cómo hacerlo y cómo comprobarlo |
|---|---|---|
| Acceso local y Cognito con PKCE. El aula y el administrador de noticias tienen clientes propios. | Verificar el recorrido real en cada aplicación. Los documentos históricos describen estados diferentes. | En pruebas, configurar dominio, autoridad, cliente, URL de API y callback de cada aplicación. Entrar, recargar, salir y probar una sesión vencida. Verificar que la membresía del colegio sea la esperada. |
| Usuarios, roles, catálogo de permisos, membresías y auditoría. | Revisar la correspondencia entre navegación y permisos efectivos, especialmente coordinación, finanzas y personas con más de un colegio. | Crear datos ficticios en dos colegios. Cambiar de colegio con un listado abierto. Comprobar menús, conteos, caché, permisos de escritura y rechazo de acceso fuera del alcance. Conservar la protección del último administrador. |
| Fichas de alumnos y tutores, fotos, vínculos, historial y creación o asociación de cuentas. | Completar el procedimiento de recuperación cuando el alumno no tiene correo. | Acordar quién verifica la identidad, quién puede restablecer acceso, la vigencia del mecanismo temporal y el canal de entrega. Registrar actor y resultado. Probar que un tutor con vínculo vencido pierde acceso. |
| Panel administrativo con indicadores y navegación por permisos. Tablas académicas con edición, estados y acciones de fila. | Extender las mejoras de edición a los flujos que aún difieren y simplificar el módulo de Academia. | Separar por entidad desde `apps/web/src/routes/AcademicsAdminPage.tsx`. Mantener rutas, pestañas y filtro de año. Probar a 320, 390 y 1440 px con nombres largos, teclado, edición inválida, cancelación, guardado lento y retorno de foco. |

### Academia y aprendizaje

| Área y capacidad existente | Qué mejorar o completar | Cómo hacerlo y cómo comprobarlo |
|---|---|---|
| Años, períodos, grados, materias por grado, secciones, cursos, docentes, modalidad y horarios. | Hacer explícito el alcance de los cambios y conservar el contexto de trabajo. | Mantener el año seleccionado al abrir y cerrar una ficha. Probar dos años con materias del mismo nombre, un curso archivado y cambio de docente. Verificar el acceso posterior de ambos docentes. |
| Matrícula individual, matrícula masiva, vista previa, traslados y cierre. | Cubrir el recorrido masivo en navegador y las recuperaciones tras un corte. | Partir de la plantilla CSV del módulo. Elegir año y sección destino. Ensayar fila duplicada, alumno desconocido y traslado entre secciones. Comparar vista previa, resultado aplicado e historial. Reintentar sobre datos de prueba y verificar que no se dupliquen matrículas. |
| Asistencia. Existen router registrado, modelos, migración y pruebas del servidor. | Conectar la toma de lista en el curso y el historial en la ficha. Definir después el consolidado por período. | Usar el contrato detallado abajo. Probar clase sin lista, lista guardada, corrección y alumno trasladado. Mostrar el estado sin registrar de forma explícita. |
| Tareas, publicación, entregas, revisiones, autosave, vencimientos y revisión por docente. | Mejorar recuperación del borrador y comunicación de conflictos. | Simular dos pestañas, pérdida de red y recarga. Al recibir conflicto de versión, conservar el texto del alumno y ofrecer recuperar la revisión del servidor. Verificar cuál versión se entrega y la hora registrada. |
| Recursos, secciones de materiales, enlaces, archivos, publicaciones y calendario del curso. | Organizar el recorrido por unidad o semana y relacionar el material con tareas y evaluaciones. | Reutilizar las secciones existentes. Definir orden, curso y visibilidad. Probar que el alumno encuentre el material desde la actividad y que los vínculos sigan funcionando al reordenar. |
| Horarios y sincronización con Google Calendar. | Verificar conexión, revocación y reintento sin eventos duplicados. | En una cuenta de prueba conectar, sincronizar dos veces, editar la fecha y desconectar. Contrastar fechas y horas con la zona del colegio. Revisar qué ocurre si caduca la autorización. |
| Evaluaciones con preguntas, intentos, autosave, corrección automática y revisión manual. | Mejorar la recuperación de intentos interrumpidos y la claridad de los resultados pendientes. | Ensayar selección única, múltiple, verdadero/falso y respuesta corta. Recargar a mitad del examen, terminar y revisar una respuesta abierta. Verificar que la nota solo sea visible después de publicarla. |
| Rúbricas, criterios, notas, publicación e historial de revisiones; componentes de captura y consulta. | Añadir boleta por alumno y período con una política de cálculo aprobada. | Reutilizar el módulo `grading` y los reportes. Acordar escala, ponderación, redondeo y ausencia de nota. Probar un cero real, un borrador y una materia sin calificar. Comparar pantalla e impresión con un ejemplo calculado a mano. |

### Comunicación, seguimiento y familias

| Área y capacidad existente | Qué mejorar o completar | Cómo hacerlo y cómo comprobarlo |
|---|---|---|
| Mensajes privados, publicaciones del curso e intercambio de archivos o imágenes según el flujo. | Moderación de mensajes y vocabulario consistente entre conversaciones privadas y de grupo. | Definir motivo de reporte, responsable, estado de revisión y plazo de conservación. Registrar la decisión. Probar que un alumno pueda reportar un mensaje que ve y que solo el responsable autorizado consulte el caso. |
| Bandeja de notificaciones, contador y marcas de lectura. | Entrega opcional por correo o push y preferencias por canal. | Elegir un solo canal inicial, tipos de evento y destinatarios. Implementar deduplicación por evento y usuario. Probar rechazo del proveedor, reintento y desactivación del canal. |
| Inicio por rol, actividad del alumno, fichas de seguimiento y vista de hijos. | Ordenar la portada por la siguiente tarea útil para cada rol. | Alumno: vencimientos próximos. Docente: entregas por revisar. Tutor: novedades por hijo. Reutilizar las consultas autorizadas y probar también el caso de cero pendientes. |
| Reportes individuales, consolidados y seguimiento temprano ya filtran datos. | Añadir exportación de resultados filtrados y, cuando exista asistencia integrada, señal por ausencias. | Reutilizar los filtros y controles de acceso del servidor. Incluir fecha de corte y unidad de cada valor en el archivo. Comparar el total exportado con todas las páginas de la consulta, también con resultado vacío. |
| Planes anuales, cuotas, asignación a alumnos, cobros, consulta familiar y comprobantes imprimibles. | Mejorar conciliación y cobertura de cobros concurrentes, correcciones y permisos familiares. | Usar año, alumno, cuotas seleccionadas, moneda y fecha efectiva. Probar doble clic, interrupción y vuelta a consultar. Comparar saldo anterior, importe aplicado, saldo final y comprobante. Ejecutar con registros ficticios. |

### Biblioteca, archivos y sitio público

| Área y capacidad existente | Qué mejorar o completar | Cómo hacerlo y cómo comprobarlo |
|---|---|---|
| Catálogo de libros, versiones PDF/EPUB, compras, biblioteca personal, progreso y anotaciones. Integración Wompi para compras de libros. | Verificar compra y entrega de acceso extremo a extremo. Revisar la experiencia de lectura en móvil y al cambiar de versión. | En el entorno de prueba del proveedor simular pago aprobado, pendiente y evento repetido. Conciliar referencia, monto y moneda. Verificar un solo derecho de acceso, restauración del progreso y comportamiento de anotaciones en la versión correspondiente. |
| Adjuntos de tareas y entregas, materiales, fotos, descarga y notas sobre archivos. | Sustituir la validación local de tipo y tamaño por un flujo de escaneo verificable antes de servir descargas. | En `apps/api/app/modules/files`, mantener la autorización por recurso y el límite actual de 5 MiB donde aplica. Definir estados pendiente, aceptado, rechazado y fallo temporal. Probar archivo permitido, sobredimensionado y rechazo simulado del escáner. Una descarga pendiente debe seguir bloqueada al reintentar. |
| Web pública Next.js con portada, contacto, oferta académica y páginas por bachillerato. | Revisar exactitud de oferta/contacto, navegación móvil, imágenes y accesibilidad. | Partir de `apps/public_web/lib/bachilleratos.ts` y sus páginas. Abrir cada especialidad directamente y desde el índice. Comprobar títulos, texto alternativo, enlaces a contacto y al aula, y resultado del build público. |
| Noticias públicas y administrador de contenido con autenticación independiente. | Verificar publicación y consistencia del esquema entre migraciones, modelo y base real. | Crear una base de prueba vacía y aplicar todo el historial. Comparar `content.news_posts` con el modelo. Probar una noticia en borrador y luego publicada desde una sesión pública. Investigar cualquier diferencia antes de generar otra migración. |

### Ingeniería y operación

| Área y capacidad existente | Qué mejorar o completar | Cómo hacerlo y cómo comprobarlo |
|---|---|---|
| FastAPI modular, PostgreSQL, Alembic, pruebas por dominio, aislamiento por colegio y registros de auditoría. | Controlar evolución del esquema y rendimiento con datos representativos. | Probar tanto una base vacía como una copia anonimizada de la revisión anterior. Comparar claves, índices e historial tras migrar. Medir listados y reportes con año, curso y volumen conocidos antes de añadir índices o paginación. |
| Scripts de OpenAPI y generación de tipos TS. El aula mantiene tipos manuales. | Incorporar generación reproducible y detección de cambios incompatibles. | En `packages/contracts`, instalar las dependencias declaradas y ejecutar `npm run generate` con el entorno Python de la API disponible. Comparar campos opcionales y estados. Migrar un módulo cliente por entrega y comprobar su build. |
| Infraestructura CDK para red, datos, identidad, API, colas y observabilidad. Hosting del aula documentado en Amplify. | Verificar configuración por ambiente, restauración y coste operativo. | Inventariar ambiente, región, retención, opciones de respaldo y alarmas. Acordar con el colegio pérdida máxima de datos y tiempo de recuperación. Restaurar en un ambiente separado, comprobar matrículas y notas y registrar tiempos reales. |
| Topología asíncrona y cola de mensajes fallidos. El handler desplegable de AsyncStack es provisional. | Conectar un consumidor real antes de depender de la cola para avisos o reportes. | Implementar primero un tipo de evento, con identificador estable, control de duplicados, reintentos y alarma. Forzar un fallo en pruebas y recuperar el mensaje desde la cola de fallos una sola vez. |
| Runner de migraciones Lambda, scripts locales, ADR y runbooks parciales. | Hacer repetibles preparación, despliegue, comprobación posterior y recuperación. | Registrar versión del código y revisión Alembic esperada. En pruebas comprobar salud de API, conexión a DB, login y consulta autorizada después del despliegue. Documentar cómo volver a una aplicación compatible con el esquema. |
| CI para backend, aula e infraestructura; Cypress para flujos del aula; referencias Playwright y k6. | Añadir build del sitio público, recorridos críticos del navegador, revisión de dependencias y medición de carga. | Priorizar matrícula masiva, pago familiar, notificaciones y asistencia. Separar pruebas con datos simulados de las que usan servicios reales. Para carga acordar usuarios concurrentes, duración, latencia p95 y tasa de error aceptable antes de medir. |
| Documentación de arquitectura, decisiones, supuestos y pendientes con fechas diferentes. | Mantener un único estado por funcionalidad y distinguir implementación, verificación y despliegue. | Para cada entrega registrar ruta o módulo, prueba, ambiente, fecha y responsable. Revisar periódicamente si archivos de distribución y listados locales deben formar parte del repositorio; usar datos ficticios en documentación. |

## Parámetros básicos para ejecutar el trabajo

**Entorno local.** Desde la raíz, consultar `docker compose config --services` y, con la base levantada, `docker compose port db 5432`. El Makefile usa el puerto de host 5432 en varios objetivos y el override local observado publica 5433. Configurar `DATABASE_URL` con el puerto efectivo para herramientas del host; la API en Compose usa la red interna. Para pytest usar una base exclusiva de pruebas y revisar `TEST_ADMIN_DATABASE_URL` en el fixture. Ejecutar migraciones o semillas solo después de identificar la base destino.

**Clientes web.** Para el aula revisar `VITE_API_BASE_URL`, `VITE_AUTH_MODE`, `VITE_COGNITO_AUTHORITY`, `VITE_COGNITO_DOMAIN` y `VITE_COGNITO_CLIENT_ID`. Para el sitio público revisar `NEXT_PUBLIC_AULA_URL`, `NEXT_PUBLIC_API_BASE_URL` y el grupo `NEXT_PUBLIC_COGNITO_*` en su configuración. Validar los orígenes de retorno y salida y CORS para el ambiente elegido. Las variables públicas se incorporan al frontend y deben contener solo configuración pública.

**Asistencia.** Con el prefijo configurado de la API, leer `GET /courses/{course_id}/attendance/{session_date}` y guardar mediante `PUT` en la misma ruta. Usar la fecha escolar en formato `YYYY-MM-DD` y la lista de alumnos devuelta por el servidor. Ejemplo del cuerpo: `{"records":[{"student_id":"<UUID del alumno>","status":"late","justification":null}]}`. Estados admitidos: `present`, `absent`, `late`, `justified`. Consultar historial en `GET /students/{student_id}/attendance`. Antes de implementar guardados parciales, comprobar en el servicio cómo trata los registros omitidos.

**Reportes.** En seguimiento temprano ya existen `from_date`, `through_date`, `year_id`, `grade_id`, `course_id`, `signal` y `page`. Sus valores iniciales son dos tareas vencidas, dos entregas tardías, umbral de nota de 70 % y un criterio mínimo, con páginas de 25 casos. Son parámetros de alerta; la política de aprobación y la fórmula de boleta requieren definición académica aparte.

**Verificación por entrega.** Elegir las comprobaciones que correspondan a los archivos afectados. Ejecutar desde la carpeta indicada, con dependencias instaladas y datos de prueba.

| Carpeta | Comprobación | Qué debe demostrar |
|---|---|---|
| `apps/api` | `.venv/bin/pytest tests/test_attendance.py` o el archivo del dominio; `.venv/bin/alembic heads`, `.venv/bin/alembic current` y `.venv/bin/alembic check` en la base de pruebas actualizada | Respuestas correctas, alcance por colegio y coincidencia entre modelos y esquema. |
| `apps/web` | `npm run typecheck`, `npm run lint`, `npm run build` y `npm run cy:run -- --spec cypress/e2e/admin_catalog_edit.cy.ts` para el flujo de edición | Compila y el usuario puede abrir una fila, cancelar, recuperar el foco y guardar. Cypress necesita el aula y la API locales. |
| `apps/public_web` | `npm run build` y navegación por portada, noticias, oferta y administración | Rutas directas funcionales y borradores fuera de la vista pública. |
| `infra` | `npm test` y `npx cdk synth --quiet` | Plantillas generadas y controles de infraestructura válidos antes de plantear un despliegue. |

## Evidencia para continuar la revisión

- Funciones del aula y servicios registrados: [rutas React](src/App.tsx), [registro de routers](../../apps/api/app/main.py) y [pruebas de la API](../../apps/api/tests).
- Diferencias respecto al listado anterior: [asistencia](../../apps/api/app/modules/attendance/router.py), [adjuntos en la tarea](src/routes/AssignmentDetailPage.tsx), [migración de noticias](../../apps/api/alembic/versions/134df864b099_public_site_news.py) y [pendientes históricos](../../docs/MEJORAS_PENDIENTES.md).
- Parámetros y operaciones: [seguimiento temprano](../../apps/api/app/modules/reports/early_followup.py), [contratos](../../packages/contracts/package.json), [CI](../../.github/workflows/ci.yml), [cola y consumidor](../../infra/lib/async-stack.ts) y [comandos locales](../../Makefile).
- Decisiones institucionales todavía relevantes: [supuestos](../../docs/ASSUMPTIONS.md), [decisiones de arquitectura](../../docs/adr) y [estado histórico de implementación](../../docs/IMPLEMENTATION_STATUS.md).
