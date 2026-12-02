# Datos provisionales del sitio público

Estos datos del sitio público (`apps/public_web`) se redactaron como ejemplo y **no están confirmados por el colegio**. Hay que reemplazarlos con los datos reales cuando la Dirección los entregue. Cada fila indica qué dice hoy el sitio y en qué archivo se cambia.

Última revisión: 2 de diciembre de 2026.

## Datos inventados que ya se ven en el sitio

| Dato | Qué dice hoy el sitio | Dónde se cambia |
|---|---|---|
| Horario de atención | Lunes a viernes, de 7:00 a. m. a 3:00 p. m. | `lib/config.ts` → `SCHOOL_SCHEDULE` |
| Pasos de matrícula | 1. Llámanos o visítanos. 2. Presenta los documentos. 3. Completa la inscripción (plan de pagos y acceso al Aula Virtual) | `lib/admisiones.ts` → `ENROLLMENT_STEPS` |
| Documentos de matrícula | Partida de nacimiento, certificado de notas del último grado, DUI del responsable, dos fotografías tamaño cédula, carné de vacunación (preescolar y primer ciclo), solvencia del colegio anterior | `lib/admisiones.ts` → `ENROLLMENT_REQUIREMENTS` |
| Asignaturas del bachillerato | "Programa oficial del Ministerio de Educación: Lenguaje y Literatura, Matemática, Ciencias Naturales, Estudios Sociales e Inglés, más las de la especialidad" | `app/oferta-academica/[slug]/page.tsx`, pregunta "¿Qué asignaturas incluye?" |
| Contenido de cada bachillerato | Áreas, proyectos, intereses y continuidad de estudios de cada especialidad. Venían redactados como propuesta y se quitaron los avisos que decían "sujeto a confirmación", "ideas ilustrativas" y "plan en revisión" | `lib/bachilleratos.ts` y subtítulos en `app/oferta-academica/[slug]/page.tsx` |

## Datos que faltan y no se inventaron

No se inventaron estos datos porque un error confundiría o engañaría a las familias:

| Dato | Por qué no se inventó | Cómo queda hoy | Dónde se agrega |
|---|---|---|---|
| WhatsApp de secretaría | Un número inventado mandaría a los padres a escribirle a un desconocido | El botón "Matrícula 2027" lleva a la sección de matrícula, que tiene el teléfono real | Agregar una constante en `lib/config.ts` y usarla en `components/Hero.tsx` y `components/Matricula.tsx` |
| Años de trayectoria | Sería una afirmación falsa sobre el colegio | No se menciona | `components/Stats.tsx` |
| Autorización del MINED | Sería una afirmación falsa sobre el colegio | No se menciona | `components/Stats.tsx` o `components/Matricula.tsx` |
| Costos de matrícula y cuotas | Un precio incorrecto genera reclamos | Se remite a llamar a secretaría | `lib/admisiones.ts` |
| Fotos por especialidad y de la fachada | No se pueden inventar | Degradados de color con ícono en las tarjetas de bachillerato; arte de Facebook en la portada | `components/oferta/BachilleratoVisual.tsx`, `components/Hero.tsx` |

## Datos reales que ya usa el sitio

- **Nombre:** Colegio Coronel Francisco Linares.
- **Lema:** "Dios, Patria y Ciencia".
- **Dirección:** Carretera Troncal del Norte, kilómetro 13, cantón San Nicolás, Apopa.
- **Teléfono:** +503 2203 7402.
- **Ubicación:** enlaces de Waze y Google Maps.
- **Redes:** Facebook y TikTok.
- **Fotos de la comunidad:** banda, palillonas y danza folclórica.
