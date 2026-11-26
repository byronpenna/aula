# Mejoras del Aula Virtual

Última revisión: 2026-11-26, contra el estado real del código (incluyendo trabajo sin commitear al momento de esta revisión: notificaciones, matrícula masiva, pagos de familia y seguimiento temprano, ya completos y con 178/178 tests pasando).

## Prioridad alta

1. **Asistencia por clase.** Ya disponible: el docente toma asistencia por curso y fecha (presente/ausente/tardanza/justificada, con motivo) desde la pestaña "Asistencia" del curso; el historial aparece en la ficha del alumno (Administración > Alumnos) y los conteos por estado se suman al consolidado existente (Reportería), agrupado igual que el resto por curso, grado o año académico. Queda pendiente el mismo alcance para la vista de "Mis hijos" del tutor (hoy el tutor y el propio alumno pueden consultar el historial vía API con el mismo control de acceso que notas/entregas, pero sin pantalla dedicada todavía) y vincular las alertas de ausencias del seguimiento temprano (ítem 11) a este dato real en vez de dejarlas sin fuente.
2. **Centro de notificaciones.** Ya disponible: la bandeja arma el feed (tareas por vencer, notas publicadas, mensajes nuevos, cuotas vencidas), el contador y el estado de lectura (`notifications`, migración `notification_reads`). Queda pendiente el envío real por canal (correo/push): hoy no existe infraestructura de envío (no hay stack de SES/SNS en CDK ni preferencias por canal).
3. **Boleta de notas por período.** Reunir todas las materias del alumno, sus notas publicadas y el promedio según las reglas del colegio, con versión imprimible para las familias. Sigue sin empezar (el modelo de rúbricas/notas ya existe, falta la vista consolidada).
4. **Moderación de mensajes.** Permitir reportar mensajes privados o grupales, con vista de revisión y registro de acciones para los responsables. Sigue sin empezar.
5. **Recuperación de cuentas.** Definir cómo recupera el acceso un alumno sin correo propio, con restablecimiento por personal autorizado y registro de la acción. Sigue sin empezar.
6. **Adjuntos de tareas/entregas y escaneo de archivos.** No solo falta el escaneo: hoy no existe ningún mecanismo de adjuntos en tareas ni entregas (ni presigned upload/download). Es prerrequisito antes de poder "escanear" nada.
7. **Drift de esquema en `content.news_posts`.** `alembic check` detecta que esta tabla no está cubierta por ninguna migración (solo existe vía `create_all` en tests); si ese módulo está en uso real, una migración futura contra la RDS real puede fallar o perder datos. Confirmar si el módulo `public_site`/`news_posts` está en producción y, si lo está, generar la migración que falta.

## Mejoras operativas

8. **Matrícula masiva y cierre de año.** Disponible en Academia: plantilla CSV, vista previa/aplicación en dos pasos, traslados, cierre de matrícula con historial de traspasos (migración de unicidad por enrolamiento *activo*).
9. **Autoservicio de pagos para familias.** Disponible en Mis hijos: consulta de cuotas, saldos, vencimientos y comprobantes imprimibles, con validación correcta del vínculo tutor-alumno activo por fecha.
10. **Exportación de reportes.** Descargar en Excel o CSV los datos filtrados de notas, entregas, actividad y saldos, con fecha de corte y los permisos vigentes. Sigue sin empezar.
11. **Seguimiento temprano.** Disponible en Reportería: umbrales para tareas vencidas, entregas tardías y bajo rendimiento, con la actividad como contexto. La asistencia (ítem 1) ya existe como dato real; falta sumar un umbral de ausencias/tardanzas a este reporte para que también dispare una alerta, igual que ya hacen entregas y notas.
12. **Despliegues y recuperación.** El dispatcher real de outbox/SQS sigue siendo un placeholder explícito en `infra/lib/async-stack.ts` (responde `not_implemented_yet`); el runner de migraciones sigue siendo un Lambda manual, no un pipeline de CodeBuild; las pruebas E2E Playwright (`tests/e2e/`) y de carga k6 (`tests/load/`) siguen siendo solo specs de referencia, sin Playwright instalado en el repo ni ejecución real.
13. **Vigilancia de dependencias.** No hay Dependabot, `npm audit` ni `pip-audit` configurados en ningún workflow de CI, en ninguna de las tres superficies de dependencias (backend Python, frontend npm, infra npm).
14. **Cliente TS generado (`packages/contracts`).** Los scripts (`export-openapi`, `generate-types`, `generate`) existen pero nunca se ejecutaron en este repo: no hay `openapi.json` ni carpeta `generated/`. El contrato entre backend y frontend sigue sin una fuente única generada.

## Mejoras de uso

15. **Inicio según el rol.** Mostrar al alumno qué vence pronto, al docente qué le falta revisar y al tutor las novedades de cada hijo.
16. **Recursos por unidad o semana.** Ordenar materiales en una secuencia y vincular cada unidad con tareas y evaluaciones.
17. **Filtros y navegación consistentes.** Conservar el año, grado o curso al volver de una ficha. Unificar los términos Publicaciones, Mensajes del grupo y Mensajes privados.
18. **Errores con una salida clara.** Distinguir desconexión, falta de permiso y error del servidor. Confirmar si una acción quedó guardada y ofrecer reintento cuando corresponda.
19. **Accesibilidad en móvil y con teclado.** Revisar calendarios, diálogos, tablas de notas y menús con teclado, lector de pantalla y pantallas pequeñas.
20. **Cobertura e2e de las features nuevas.** Matrícula masiva, pagos de familia, notificaciones, seguimiento temprano, panel de configuración de curso y creación de período de evaluación no tienen specs de Cypress propios (los dos specs nuevos cubren filtro de año académico y edición de notas, funcionalidad ya existente).
21. **Mantenibilidad del panel de Academia.** `AcademicsAdminPage.tsx` superó las 2800 líneas; candidato a dividir en componentes más chicos antes de seguir agregando funcionalidad ahí.

## Documentación desactualizada o faltante

- **Login real de Cognito ya implementado.** `docs/IMPLEMENTATION_STATUS.md` lo describe todavía como "la brecha más importante" sin empezar, pero el frontend ya tiene el flujo Authorization Code + PKCE completo (`src/lib/cognitoAuth.ts`, `src/lib/session.ts`, `src/routes/LoginPage.tsx`, `src/routes/CallbackPage.tsx`, `src/context/AuthContext.tsx`, dependencia `oidc-client-ts`), activo solo cuando `VITE_COGNITO_DOMAIN`/client id están configurados. Falta corregir ese documento y, sobre todo, **verificar el flujo end-to-end contra un Cognito User Pool real** (esta auditoría no confirmó si ya se probó así contra la cuenta AWS real desplegada).
- **Módulos construidos sin registrar en `IMPLEMENTATION_STATUS.md`:** lector de libros (epub/pdf: `BooksPage`, `BookReaderPage`, `MyBooksPage`, `BooksAdminPage`), administración de usuarios y roles (`AdminUsersPage`, `AdminRolesPage`), administración de tutores (`GuardiansAdminPage`), y una referencia a sincronización de calendario en `MyProfilePage.tsx`. Falta documentar su alcance real.
- **Sin ADR propio pese a decisiones de diseño no triviales:** centro de notificaciones (modelo de lectura/no-lectura, qué eventos entran al feed), seguimiento temprano (umbrales de alerta) y matrícula masiva (formato CSV, semántica de "enrolamiento activo"). Considerar un ADR breve para cada uno antes de que se pierda el contexto de la decisión.
- **Fricción de entorno local:** `tests/conftest.py` asume Postgres en `localhost:5432`; en una máquina con otro Postgres local ya usando ese puerto (como ocurrió en esta auditoría), los tests fallan en silencio hasta apuntar `DATABASE_URL`/`TEST_ADMIN_DATABASE_URL` al puerto real de `aula` (`5433` en docker-compose). Vale documentarlo en el README o en un runbook.
