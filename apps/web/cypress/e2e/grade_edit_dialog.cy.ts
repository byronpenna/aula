describe("Edición de grado", () => {
  it("edita el grado y filtra las materias asociadas desde el modal", () => {
    let gradeName = "Sexto grado";
    cy.loginAs("admin");
    cy.intercept({ method: "GET", pathname: "/api/v1/academic-years" }, [
      { id: "y1", label: "2026", starts_on: "2026-01-01", ends_on: "2026-11-30", status: "active" },
      { id: "y2", label: "2027", starts_on: "2027-01-01", ends_on: "2027-11-30", status: "active" },
    ]);
    cy.intercept({ method: "GET", pathname: "/api/v1/grade-levels" }, (request) => {
      request.reply([{ id: "g1", name: gradeName, sort_order: 1, status: "active" }]);
    });
    cy.intercept({ method: "GET", pathname: "/api/v1/subjects" }, [
      { id: "s1", name: "Matemática", code: "MAT", status: "active" },
      { id: "s2", name: "Ciencias", code: "CIE", status: "active" },
    ]);
    cy.intercept({ method: "GET", pathname: "/api/v1/subject-grade-levels" }, [
      { id: "sg1", grade_level_id: "g1", subject_id: "s1", academic_year_id: "y1", status: "active" },
      { id: "sg2", grade_level_id: "g1", subject_id: "s2", academic_year_id: "y2", status: "archived" },
    ]);
    cy.intercept({ method: "PATCH", pathname: "/api/v1/grade-levels/g1" }, (request) => {
      expect(request.body).to.deep.equal({ name: "Sexto grado A", sort_order: 1 });
      gradeName = request.body.name;
      request.reply({ id: "g1", name: gradeName, sort_order: 1, status: "active" });
    }).as("saveGrade");

    cy.visit("/admin/academics?tab=grades");
    cy.get('button[aria-label="Editar Sexto grado"]').click();
    cy.get("dialog[open]").should("have.length", 1);
    cy.get('input[aria-label="Buscar materias por nombre o código"]').type("matematica");
    cy.get('table[aria-label="Materias asociadas"]').should("contain.text", "Matemática").and("not.contain.text", "Ciencias");
    cy.contains("dialog button", "Limpiar filtros").click();
    cy.get('select[aria-label="Filtrar materias por estado"]').select("archived");
    cy.get('table[aria-label="Materias asociadas"]').should("contain.text", "Ciencias").and("not.contain.text", "Matemática");
    cy.contains("dialog button", "Limpiar filtros").click();
    cy.get('select[aria-label="Filtrar materias por año"]').select("y1");
    cy.get('table[aria-label="Materias asociadas"]').should("not.contain.text", "Ciencias");

    cy.get('dialog[open] input[name="name"]').clear();
    cy.contains("dialog button", "Guardar grado").click();
    cy.contains("Escribe el nombre del grado.").should("be.visible");
    cy.get('dialog[open] input[name="name"]').type("Sexto grado A");
    cy.contains("dialog button", "Guardar grado").click();
    cy.wait("@saveGrade");
    cy.contains("dialog[open] h2", "Editar grado · Sexto grado A").should("be.visible");
    cy.contains("dialog button", "Ver cursos y rúbrica").click();
    cy.get("dialog[open]").should("have.length", 2);
    cy.contains("dialog h2", "Matemática").closest("dialog").find('button[aria-label="Cerrar"]').click();
    cy.get("dialog[open]").should("have.length", 1);
    cy.get('dialog[open] button[aria-label="Cerrar"]').click();

    cy.contains("label", "Año académico de trabajo").find("select").select("y2");
    cy.get('button[aria-label="Editar Sexto grado A"]').click();
    cy.get('table[aria-label="Materias asociadas"]').should("contain.text", "Ciencias").and("not.contain.text", "Matemática");
  });
});
