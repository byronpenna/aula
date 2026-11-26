"""Catálogo base de conducta que recibe cada colegio.

Lo usa `service.ensure_default_catalog` para colegios creados después de la
migración `5c0d7c1a2b3e`. La migración tiene su propia copia congelada de estos
datos a propósito: si este catálogo cambia en el futuro, la migración histórica
no debe cambiar con él.
"""

from __future__ import annotations

MINOR = "minor"
MODERATE = "moderate"
SEVERE = "severe"
SEVERITIES = (MINOR, MODERATE, SEVERE)

# Códigos de sistema: los aplica solo la acumulación automática (3 leves -> 1
# media, 3 medias -> 1 grave). El colegio puede cambiar su nombre y descripción,
# pero no su gravedad, ni archivarlos, ni aplicarlos a mano.
ESCALATION_TO_MODERATE = "escalation_to_moderate"
ESCALATION_TO_SEVERE = "escalation_to_severe"
ESCALATION_THRESHOLD = 3
# Gravedad de origen -> (código de sistema que se genera, gravedad resultante).
ESCALATION_RULES = {
    MINOR: (ESCALATION_TO_MODERATE, MODERATE),
    MODERATE: (ESCALATION_TO_SEVERE, SEVERE),
}

# (código, gravedad, título, descripción, clave de sistema)
DEFAULT_CODES: list[tuple[str, str, str, str, str | None]] = [
    (
        "L-01",
        MINOR,
        "Llegada tarde a clase sin justificación",
        "Ingresa al aula después de iniciada la clase sin una razón válida.",
        None,
    ),
    (
        "L-02",
        MINOR,
        "No traer el material de trabajo",
        "Se presenta sin cuadernos, libros u otros materiales solicitados.",
        None,
    ),
    (
        "L-03",
        MINOR,
        "Uniforme o presentación personal incompleta",
        "No porta el uniforme completo o no cumple las normas de presentación.",
        None,
    ),
    (
        "L-04",
        MINOR,
        "Uso del celular sin autorización",
        "Usa el teléfono u otro dispositivo en clase sin permiso del docente.",
        None,
    ),
    (
        "L-05",
        MINOR,
        "Interrumpir la clase",
        "Conversa en exceso, hace ruido o distrae a sus compañeros.",
        None,
    ),
    (
        "L-06",
        MINOR,
        "Comer o beber en clase sin permiso",
        "Consume alimentos o bebidas durante la clase sin autorización.",
        None,
    ),
    (
        "L-07",
        MINOR,
        "No cumplir con las tareas asignadas",
        "No presenta las actividades encomendadas en el plazo indicado.",
        None,
    ),
    (
        "L-08",
        MINOR,
        "Desorden o mal uso del espacio del aula",
        "Deja basura, mueve el mobiliario sin permiso o descuida el aula.",
        None,
    ),
    (
        "L-09",
        MINOR,
        "Lenguaje inapropiado",
        "Usa palabras soeces o vulgares sin dirigirlas a otra persona.",
        None,
    ),
    (
        "M-01",
        MODERATE,
        "Irrespeto hacia docentes o compañeros",
        "Se dirige a otra persona con burlas, gritos o lenguaje ofensivo.",
        None,
    ),
    (
        "M-02",
        MODERATE,
        "Desobediencia reiterada",
        "Se niega de forma repetida a seguir las indicaciones del docente.",
        None,
    ),
    (
        "M-03",
        MODERATE,
        "Copia o plagio",
        "Copia en evaluaciones o presenta como propio el trabajo de otra persona.",
        None,
    ),
    (
        "M-04",
        MODERATE,
        "Salir del aula o del colegio sin permiso",
        "Abandona el aula o las instalaciones sin autorización.",
        None,
    ),
    (
        "M-05",
        MODERATE,
        "Daño menor a bienes",
        "Daña mobiliario, materiales o pertenencias ajenas sin gravedad mayor.",
        None,
    ),
    (
        "M-06",
        MODERATE,
        "Uso indebido de dispositivos",
        "Toma fotos, graba o publica contenido de otras personas sin su consentimiento.",
        None,
    ),
    (
        "M-07",
        MODERATE,
        "Discriminación o burla",
        "Se burla de otra persona por su origen, apariencia, creencias o condición.",
        None,
    ),
    (
        "M-08",
        MODERATE,
        "Evadirse de clase",
        "Se ausenta de una clase estando dentro del colegio.",
        None,
    ),
    (
        "M-AC",
        MODERATE,
        "Acumulación de tres faltas leves",
        "Generada automáticamente al acumular tres faltas leves.",
        ESCALATION_TO_MODERATE,
    ),
    (
        "G-01",
        SEVERE,
        "Agresión física",
        "Golpea o agrede físicamente a un compañero o a personal del colegio.",
        None,
    ),
    (
        "G-02",
        SEVERE,
        "Acoso escolar",
        "Hostiga de forma repetida a otra persona, en el colegio o en línea.",
        None,
    ),
    (
        "G-03",
        SEVERE,
        "Amenazas o intimidación",
        "Amenaza o intimida a otra persona de palabra, por escrito o en línea.",
        None,
    ),
    (
        "G-04",
        SEVERE,
        "Alcohol, tabaco o drogas",
        "Porta, consume o distribuye alcohol, tabaco, vapeadores o drogas.",
        None,
    ),
    (
        "G-05",
        SEVERE,
        "Porte de armas u objetos peligrosos",
        "Ingresa al colegio con armas u objetos que ponen en riesgo a otras personas.",
        None,
    ),
    (
        "G-06",
        SEVERE,
        "Hurto o robo",
        "Toma pertenencias ajenas o del colegio sin autorización.",
        None,
    ),
    ("G-07", SEVERE, "Vandalismo", "Causa daños graves o intencionales a las instalaciones.", None),
    (
        "G-08",
        SEVERE,
        "Falsificación de documentos",
        "Falsifica firmas, notas, permisos u otros documentos.",
        None,
    ),
    (
        "G-09",
        SEVERE,
        "Difusión de contenido íntimo u ofensivo",
        "Comparte imágenes o mensajes que dañan la dignidad de otra persona.",
        None,
    ),
    (
        "G-10",
        SEVERE,
        "Conducta sexual inapropiada",
        "Realiza actos o comentarios de naturaleza sexual hacia otra persona.",
        None,
    ),
    (
        "G-AC",
        SEVERE,
        "Acumulación de tres faltas medias",
        "Generada automáticamente al acumular tres faltas medias.",
        ESCALATION_TO_SEVERE,
    ),
]

# (nombre, descripción)
DEFAULT_MEASURES: list[tuple[str, str]] = [
    ("Llamado de atención verbal", "Conversación con el alumno sobre la falta cometida."),
    ("Amonestación escrita", "Registro escrito de la falta, firmado por el alumno."),
    ("Compromiso de conducta", "Acuerdo firmado por el alumno y su tutor."),
    ("Citación a padres o tutores", "Reunión con la familia para tratar la situación."),
    ("Trabajo formativo o reparación", "Actividad formativa o reparación del daño causado."),
    ("Remisión a orientación", "Acompañamiento del área de orientación o psicología."),
    ("Suspensión temporal", "Suspensión de clases presenciales por tiempo definido."),
    ("Remisión a dirección o consejo de disciplina", "Caso trasladado a dirección."),
]
