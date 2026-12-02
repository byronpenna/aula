// PROVISIONAL: proceso y requisitos de matrícula redactados como ejemplo típico
// de un colegio privado en El Salvador, sin confirmar con el colegio.
// Ver docs/DATOS_PROVISIONALES_SITIO.md antes de darlos por buenos.

export const ENROLLMENT_YEAR = 2027;

export const ENROLLMENT_STEPS = [
  {
    title: "Llámanos o visítanos",
    description:
      "Te explicamos los niveles, horarios y cuotas, y resolvemos tus dudas sobre el proceso.",
  },
  {
    title: "Presenta los documentos",
    description:
      "Trae en secretaría la documentación del estudiante y del responsable que aparece en la lista.",
  },
  {
    title: "Completa la inscripción",
    description:
      "Firmamos la matrícula, recibes el plan de pagos del año y el acceso de tu familia al Aula Virtual.",
  },
] as const;

export const ENROLLMENT_REQUIREMENTS = [
  "Partida de nacimiento original del estudiante",
  "Certificado de notas del último grado aprobado",
  "DUI del padre, madre o responsable",
  "Dos fotografías tamaño cédula del estudiante",
  "Carné de vacunación (preescolar y primer ciclo)",
  "Constancia de solvencia del colegio anterior, si aplica",
] as const;
