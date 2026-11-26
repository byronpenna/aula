describe("Filtro global de año académico", () => {
  it("conserva el año al cambiar de pestaña y limita las opciones de configuración", () => {
    const year2026 = {
      id: "2026", label: "2026", starts_on: "2026-01-01", ends_on: "2026-11-30", status: "active",
    };
    const year2027 = {
      id: "2027", label: "2027", starts_on: "2027-01-01", ends_on: "2027-11-30", status: "active",
    };
    cy.loginAs("admin");
    cy.intercept({ method: "GET", pathname: "/api/v1/academic-years" }, [year2026, year2027]);
    cy.intercept({ method: "GET", pathname: "/api/v1/grading-periods" }, [
      { ...year2026, id: "period-2026", academic_year_id: "2026", name: "Período anterior" },
      { ...year2027, id: "period-2027", academic_year_id: "2027", name: "Período actual" },
    ]);
    cy.intercept({ method: "GET", pathname: "/api/v1/sections" }, [
      { id: "section-2026", academic_year_id: "2026", grade_level_id: "grade", name: "Anterior", status: "active" },
      { id: "section-2027", academic_year_id: "2027", grade_level_id: "grade", name: "Actual", status: "active" },
    ]);

    cy.visit("/admin/academics?tab=periods");
    cy.contains("label", "Año académico de trabajo").find("select").select("2027");
    cy.contains("tbody tr", "Período anterior").should("not.exist");
    cy.contains("tbody tr", "Período actual").should("be.visible");
    cy.contains("button", "Agregar período").click();
    cy.get("dialog[open]").within(() => {
      cy.get('select[name="academic_year_id"]').should("have.value", "2027");
      cy.contains("button", "Guardar período").click();
      cy.contains("Escribe el nombre del período.").should("be.visible");
      cy.contains("Indica una fecha de inicio válida.").should("be.visible");
      cy.get('input[name="name"]').type("  período   actual ");
      cy.get('input[id$="-starts_on"]').type("15/01/2027");
      cy.get('input[id$="-ends_on"]').type("10/01/2027");
      cy.contains("button", "Guardar período").click();
      cy.contains("Ya existe un período con ese nombre en este año.").should("be.visible");
      cy.contains("La fecha de fin debe ser posterior a la de inicio.").should("be.visible");
      cy.get('input[name="name"]').clear().type("Segundo bimestre");
      cy.get('input[id$="-ends_on"]').clear().type("15/01/2028");
      cy.contains("button", "Guardar período").click();
      cy.contains("El fin debe estar dentro del año académico.").should("be.visible");
      cy.get('input[id$="-ends_on"]').clear().type("15/02/2027");
      cy.get('input[id$="-ends_on"]').parent().find('button[aria-label="Elegir fecha"]').click();
      cy.get('[data-day="2027-02-16"] button').click();
    });
    cy.intercept({ method: "POST", pathname: "/api/v1/grading-periods" }, (request) => {
      expect(request.body).to.deep.equal({
        academic_year_id: "2027", name: "Segundo bimestre",
        starts_on: "2027-01-15", ends_on: "2027-02-16",
      });
      request.reply({ statusCode: 200, body: { ...request.body, id: "new-period", status: "active" } });
    }).as("savePeriod");
    cy.contains("dialog button", "Guardar período").click();
    cy.wait("@savePeriod");
    cy.get("dialog[open]").should("not.exist");

    cy.contains('[role="tab"]', "Secciones").click();
    cy.location("search").should("include", "anio=2027");
    cy.contains("tbody tr", "Anterior").should("not.exist");
    cy.contains("tbody tr", "Actual").should("be.visible");
    cy.get('select[name="academic_year_id"]').should("have.value", "2027");

    cy.reload();
    cy.contains("label", "Año académico de trabajo").find("select").should("have.value", "2027").select("");
    cy.contains("tbody tr", "Anterior").should("be.visible");
    cy.contains("tbody tr", "Actual").should("be.visible");
  });
});
