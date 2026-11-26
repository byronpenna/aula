describe("Edición del catálogo académico", () => {
  for (const width of [390, 1440]) {
    it(`permite cancelar y guardar una materia a ${width} px`, () => {
      cy.viewport(width, 850);
      cy.loginAs("admin");
      const subject = { id: "m1", code: "MAT", name: "Matemática", status: "active" };
      cy.intercept({ method: "GET", pathname: "/api/v1/subjects" }, req => req.reply([subject]));
      cy.intercept("PATCH", "**/subjects/m1", req => {
        expect(req.body.name).to.equal("Álgebra");
        subject.name = req.body.name;
        req.reply({ delay: 400, body: subject });
      }).as("guardar");
      cy.visit("/admin/academics?tab=subjects");
      cy.get('button[aria-label="Editar Matemática"]').click();
      cy.get('dialog[open] input[name="name"]').clear().type("Borrador");
      cy.contains("dialog button", "Cancelar").click();
      cy.get('button[aria-label="Editar Matemática"]').should("have.focus").click();
      cy.get('dialog[open] input[name="name"]').should("have.value", "Matemática").clear().type("Álgebra");
      cy.contains("dialog button", "Guardar cambios").click();
      cy.contains("dialog button", "Guardando").should("be.disabled");
      cy.wait("@guardar");
      cy.get("dialog[open]").should("not.exist");
      cy.get('button[aria-label="Editar Álgebra"]').should("exist");
    });
  }
});
