// Flujo de asistencia por clase (docs/MEJORAS_PENDIENTES.md, ítem 1): el docente
// toma asistencia del único curso y alumno que crea `scripts/seed.py` (mismo
// patrón que assignments.cy.ts: backend y datos reales, no mocks), confirma que
// vuelve a aparecer guardada al recargar, y que cada fecha es una sesión propia
// (tomar asistencia de un día no pisa la de otro).
//
// Las fechas se derivan de `Date.now()` (nunca fijas) porque corren contra el
// backend real: una fecha fija ya tendría asistencia tomada por una corrida
// anterior de este mismo spec y rompería el supuesto de "Presente" por
// defecto (mismo motivo por el que assignments.cy.ts arma el título de la
// tarea con `Date.now()` en vez de uno fijo).
function futureIsoDate(daysFromEpoch: number): string {
  const base = new Date(Date.UTC(2031, 0, 1));
  base.setUTCDate(base.getUTCDate() + daysFromEpoch);
  return base.toISOString().slice(0, 10);
}
function toDisplayDate(iso: string): string {
  const [year, month, day] = iso.split("-");
  return `${day}/${month}/${year}`;
}

const dayOffset = Math.floor(Date.now() / 1000) % 36500;
const firstDate = futureIsoDate(dayOffset);
const secondDate = futureIsoDate(dayOffset + 1);

const courseLinkSelector = 'a[href^="/courses/"]';
const dateInput = 'input[placeholder="dd/mm/yyyy"]';
const studentRow = () => cy.contains("tr", "Alumno Demo");

function goToAttendanceTab() {
  cy.contains('[role="tab"]', "Asistencia").click();
  cy.location("search").should("include", "tab=asistencia");
}

describe("Asistencia: tomar y volver a consultar", () => {
  it("el docente marca asistencia y la vuelve a ver guardada por fecha", () => {
    cy.loginAs("teacher");
    cy.visit("/courses");
    cy.get(courseLinkSelector).first().click();
    goToAttendanceTab();

    cy.get(dateInput).clear().type(toDisplayDate(firstDate)).blur();
    studentRow().within(() => {
      cy.get('button[aria-pressed="true"]').should("contain.text", "Presente");
      cy.contains("button", "Tardanza").click();
    });
    cy.intercept("PUT", `**/courses/*/attendance/${firstDate}`).as("saveFirstDate");
    cy.contains("button", "Guardar asistencia").click();
    cy.wait("@saveFirstDate").its("response.statusCode").should("eq", 200);
    cy.contains("Asistencia guardada.").should("be.visible");

    cy.reload();
    goToAttendanceTab();
    cy.get(dateInput).clear().type(toDisplayDate(firstDate)).blur();
    studentRow().within(() => {
      cy.get('button[aria-pressed="true"]').should("contain.text", "Tardanza");
    });

    cy.get(dateInput).clear().type(toDisplayDate(secondDate)).blur();
    studentRow().within(() => {
      cy.get('button[aria-pressed="true"]').should("contain.text", "Presente");
      cy.contains("button", "Justificada").click();
    });
    studentRow()
      .find('input[placeholder="Motivo de la justificación"]')
      .type("Cita médica");
    cy.intercept("PUT", `**/courses/*/attendance/${secondDate}`).as("saveSecondDate");
    cy.contains("button", "Guardar asistencia").click();
    cy.wait("@saveSecondDate").its("response.statusCode").should("eq", 200);

    cy.get(dateInput).clear().type(toDisplayDate(firstDate)).blur();
    studentRow().within(() => {
      cy.get('button[aria-pressed="true"]').should("contain.text", "Tardanza");
    });
  });
});
