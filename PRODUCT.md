# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Administrador del colegio** (`school_admin`): gestiona catálogo académico (años, periodos, grados, secciones, materias, cursos), matrícula, usuarios y membresías.
- **Docente** (`teacher`): crea/publica tareas, revisa entregas, carga y publica notas por rúbrica.
- **Alumno** (`student`): ve tareas publicadas de sus cursos matriculados, entrega trabajos con autosave y control de versión, consulta notas publicadas.
- **Tutor/acudiente** (`guardian`): con vínculo activo a un alumno, consulta las entregas y notas de ese alumno (no las edita).
- Roles adicionales en el catálogo de permisos pero sin flujo vertical propio todavía: `coordinator`, `finance`.

Contexto: Colegio Coronel Francisco Linares, Apopa, El Salvador — educación integral desde preescolar hasta bachillerato.

## Product Purpose

Monolito modular serverless a medida (FastAPI + Lambda, React, PostgreSQL, AWS CDK) que cubre identidad/permisos, matrícula y académico, y aprendizaje (tareas, entregas, rúbricas de evaluación y notas) para el colegio. Éxito en esta fase: un ciclo completo docente→tarea→alumno→entrega→tutor funcionando de extremo a extremo con datos reales de un colegio real, no solo demo.

## Positioning

A medida en vez de adoptar una plataforma comercial (Google Classroom, Moodle, SIRE, etc.) por costo a largo plazo: evitar licenciamiento recurrente por usuario a medida que crece la matrícula del colegio. La infraestructura (AWS, cuenta propia `861418247819`) y el código quedan bajo control del colegio, sin dependencia de precios o límites de un proveedor externo de software educativo.

## Operating Context

- Entrega real desplegada en AWS (perfil `aula`, cuenta `861418247819`, `us-east-1`): 6 stacks de aplicación activos (network, data, identity, async, api, observability); frontend real en AWS Amplify Hosting (no la pila CloudFront/S3 de `infra/lib/frontend-stack.ts`).
- Desarrollo local vía Docker Compose (Postgres + API) y Vite; login local (`/auth/local/token`) solo con `APP_ENV=local`.
- **Brecha conocida**: el frontend en Amplify no puede iniciar sesión contra la nube real todavía — el flujo Cognito (Authorization Code + PKCE) está pendiente; el adaptador de login local está deshabilitado fuera de `APP_ENV=local` y bloqueado además por el JWT authorizer de API Gateway.
- Flujos académicos reales: matrícula transaccional, publicación de tareas, entrega con autosave/debounce y detección de tardanza por reloj del servidor, consulta de notas por rúbrica (captura/publicación de notas día a día para docente y consulta para alumno/tutor: modelo y endpoints existen, **falta la pantalla**).
- Sitio público institucional separado (`apps/public_web`, Next.js): oferta académica, noticias, admin de contenido — no comparte sesión con el panel `apps/web`.

## Capabilities and Constraints

- Backend: FastAPI (Mangum) sobre Lambda, módulos `identity`/`academics`/`learning`, Alembic, RBAC con catálogo de permisos y `school_id` efectivo derivado de membresía validada en DB (nunca confiado desde header/query).
- Notas: rúbrica por materia-grado-periodo, criterios de puntaje configurable (la escala total la define la suma de los criterios), flujo borrador→publicado, historial inmutable de revisiones.
- Entregas: versión monotónica, concurrencia optimista (409 en conflicto), retry de submit idempotente.
- **Límite conocido del MVP**: al recargar la página se pierde el borrador de entrega no confirmado (token en memoria, sin releer el cuerpo de la revisión del servidor); la interfaz lo advierte explícitamente.
- Escaneo antimalware de archivos: adaptador local ficticio (solo valida tipo/tamaño); sin motor real todavía.
- Escala de notas, moneda (`USD`), zona horaria (`America/El_Salvador`) configurables por colegio, sin valores fijos en código — ver `docs/ASSUMPTIONS.md` para supuestos aún no cerrados con el colegio (MFA, traslados de sección, cobros/mora, procedimiento de recuperación de credenciales para alumnos sin email).
- Stack ya establecido por el código existente: React 19 + TypeScript + Vite + Tailwind v4 + TanStack Query + React Hook Form + Zod (`apps/web`); FastAPI + SQLAlchemy + Alembic (`apps/api`); AWS CDK TypeScript (`infra`).

## Brand Commitments

- Nombre real y vinculante: **Colegio Coronel Francisco Linares** (Apopa, El Salvador). Lema: **"Dios, Patria y Ciencia"**.
- `docs/ASSUMPTIONS.md` y los seeds todavía usan "Colegio Demo" como placeholder ficticio — pendiente de reemplazar por el nombre real en datos de siembra/configuración, pero el nombre y el lema en sí ya son hechos de marca confirmados, no ficticios.
- Tokens de marca ya en uso y tratados como única fuente real: paleta `brand-*`/`accent-*` y tipografías Inter (texto) / Poppins (display) definidas en `apps/public_web/app/globals.css` y copiadas literalmente a `apps/web/src/index.css`. No existe un rojo institucional real; el rojo estándar de Tailwind queda reservado para error/peligro en ambas apps.
- Logo: `apps/web/public/img/logo.jpg` (usado en login y en el header del shell autenticado).

## Evidence on Hand

- Implementación y pruebas reales descritas en `docs/IMPLEMENTATION_STATUS.md` (deploy real a AWS, pruebas de backend 8/8, infra 6/6, E2E manual en navegador con login real docente/tutor).
- Datos de siembra (`scripts/seed.py`) son ficticios/idempotentes: colegio demo, 4 usuarios de prueba, año académico, grado, sección, materia, curso, matrícula, vínculo de tutor, una tarea publicada.
- No hay testimonios, clientes, benchmarks ni precios reales — no inventar ninguno.

## Product Principles

1. Control del colegio sobre sus propios datos e infraestructura por encima de la conveniencia de adoptar una plataforma comercial.
2. Ningún valor de negocio (nombre de colegio, moneda, zona horaria, escala de notas, MFA) queda hardcodeado como si fuera definitivo hasta que el colegio real lo confirme — ver `docs/ASSUMPTIONS.md`.
3. Las brechas reales (login cloud pendiente, pantallas de notas pendientes, límite de autosave) se documentan explícitamente en vez de ocultarse; el trabajo de diseño/UI no debe fingir que ya están resueltas.
4. `school_id` y permisos siempre se derivan y validan en servidor desde la membresía activa, nunca se confían desde el cliente.
5. Un rol (docente, alumno, tutor, admin) solo ve lo que su flujo vertical ya cubre de extremo a extremo; no se diseñan pantallas para datos que el backend todavía no expone.

## Accessibility & Inclusion

Sin requisito de accesibilidad confirmado todavía por el colegio. No se asume un estándar (p. ej. WCAG) hasta que se confirme explícitamente.
