"""Catálogo de permisos granulares (sección 6 del documento de arquitectura).

Este módulo es la única fuente de verdad de los códigos de permiso; el seed
(`scripts/seed.py`) los inserta en la tabla `permissions` y arma la matriz
`role_permissions`. Añadir un permiso nuevo aquí y en el seed, nunca solo en un router.
"""

from __future__ import annotations

# Permisos explícitos del documento base.
USERS_MANAGE = "users:manage"
ACADEMICS_MANAGE = "academics:manage"
COURSE_READ = "course:read"
ASSIGNMENT_MANAGE = "assignment:manage"
SUBMISSION_CREATE = "submission:create"
SUBMISSION_GRADE = "submission:grade"
ATTENDANCE_MANAGE = "attendance:manage"
GRADE_PUBLISH = "grade:publish"
# Registrar notas de un alumno por criterio de rúbrica (app/modules/grading):
# separado de GRADE_PUBLISH porque un docente puede cargar notas en borrador sin
# todavía hacerlas visibles a alumnos/tutores (ver grading/service.py).
GRADE_RECORD = "grade:record"
REPORT_READ = "report:read"
BILLING_MANAGE = "billing:manage"

# Extensiones necesarias para la entrega vertical (matrícula), documentadas aquí
# porque el documento base no las enumera explícitamente pero sí exige el flujo.
ENROLLMENT_MANAGE = "enrollment:manage"
GUARDIAN_LINK_MANAGE = "guardian_link:manage"

# Área administrativa del sitio público (apps/public_web/AGENTS admin): un solo
# permiso para todo el módulo `public_site` (noticias hoy, más contenido después),
# igual que el resto del catálogo no separa "crear" de "editar" por recurso.
PUBLIC_SITE_MANAGE = "public_site:manage"

# Fase 3 (Usuarios y roles, sección 6): separados de USERS_MANAGE porque editar la
# matriz de permisos de un rol es una acción distinta y más sensible que
# invitar/desactivar usuarios; auditoría es de solo lectura.
ROLES_MANAGE = "roles:manage"
AUDIT_READ = "audit:read"

# Catálogo de libros digitales (módulo nuevo, independiente de cursos): BOOKS_READ
# es solo para ver el catálogo/precio y la propia biblioteca (comprar no requiere
# permiso especial, cualquiera con BOOKS_READ puede iniciar una compra); BOOKS_MANAGE
# es crear/editar libros, subir el archivo y registrar compras por colecturía.
BOOKS_MANAGE = "books:manage"
BOOKS_READ = "books:read"

# Conducta (app/modules/conduct): CONDUCT_REPORT es registrar faltas de alumnos
# (el docente solo en sus propios cursos); CONDUCT_MANAGE es administrar el
# catálogo de faltas y medidas, ver todos los casos, resolverlos y anularlos.
CONDUCT_REPORT = "conduct:report"
CONDUCT_MANAGE = "conduct:manage"

# Matrícula (app/modules/admissions): llenar la ficha interna, generar enlaces
# públicos para las familias y verificar/aprobar lo que ellas envían.
ADMISSIONS_MANAGE = "admissions:manage"

ALL_PERMISSIONS: dict[str, str] = {
    USERS_MANAGE: "Invitar, desactivar y administrar usuarios del colegio",
    ROLES_MANAGE: "Ver y editar roles y su matriz de permisos",
    AUDIT_READ: "Consultar el registro de auditoría",
    ACADEMICS_MANAGE: "Administrar años, secciones, materias y cursos",
    COURSE_READ: "Consultar cursos y su contenido",
    ASSIGNMENT_MANAGE: "Crear, editar y publicar tareas",
    SUBMISSION_CREATE: "Crear y enviar entregas propias",
    SUBMISSION_GRADE: "Calificar entregas de alumnos",
    ATTENDANCE_MANAGE: "Registrar y editar asistencia",
    GRADE_PUBLISH: "Publicar calificaciones",
    GRADE_RECORD: "Registrar notas de alumnos por criterio de rúbrica",
    REPORT_READ: "Consultar reportes",
    BILLING_MANAGE: "Administrar cargos y pagos (módulo opcional)",
    ENROLLMENT_MANAGE: "Matricular alumnos en secciones y cursos",
    GUARDIAN_LINK_MANAGE: "Administrar vínculos entre tutores y alumnos",
    PUBLIC_SITE_MANAGE: "Administrar el contenido del sitio público (noticias y otros)",
    BOOKS_MANAGE: "Administrar el catálogo de libros y registrar compras por colecturía",
    BOOKS_READ: "Consultar el catálogo de libros y la propia biblioteca",
    CONDUCT_REPORT: "Registrar faltas de conducta de alumnos",
    CONDUCT_MANAGE: "Administrar el catálogo de conducta y resolver o anular casos",
    ADMISSIONS_MANAGE: "Registrar matrículas, generar enlaces para familias y aprobar solicitudes",
}

# Rol -> permisos por defecto, usado solo por el seed para poblar role_permissions.
DEFAULT_ROLE_PERMISSIONS: dict[str, list[str]] = {
    "school_admin": list(ALL_PERMISSIONS.keys()),
    "public_site_editor": [PUBLIC_SITE_MANAGE],
    "coordinator": [
        ACADEMICS_MANAGE,
        COURSE_READ,
        REPORT_READ,
        ENROLLMENT_MANAGE,
        GUARDIAN_LINK_MANAGE,
        BOOKS_READ,
        CONDUCT_REPORT,
        CONDUCT_MANAGE,
        ADMISSIONS_MANAGE,
    ],
    "teacher": [
        COURSE_READ,
        ASSIGNMENT_MANAGE,
        SUBMISSION_GRADE,
        ATTENDANCE_MANAGE,
        GRADE_RECORD,
        GRADE_PUBLISH,
        BOOKS_READ,
        CONDUCT_REPORT,
    ],
    "student": [COURSE_READ, SUBMISSION_CREATE, BOOKS_READ],
    "guardian": [COURSE_READ, REPORT_READ, BOOKS_READ],
    "finance": [BILLING_MANAGE, BOOKS_MANAGE, BOOKS_READ],
}
