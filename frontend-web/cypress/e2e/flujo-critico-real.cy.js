/**
 * TAL-146: Prueba End-to-End (Cypress) REAL contra API Gateway, microservicios y PostgreSQL.
 *
 * A diferencia de `flujo-critico-incidencia.cy.js` (smoke test determinístico con cy.intercept),
 * esta suite NO utiliza mocks de respuestas HTTP: ejecuta autenticación real en `ms-auth`,
 * resolución real del activo contra `ms-activos` (catálogo o `/activos/validar-qr` al enviar)
 * y persistencia real en `ms-incidencias` / PostgreSQL.
 *
 * Requisitos de ejecución:
 * - Stack completo levantado (Gateway + ms-auth + ms-activos + ms-incidencias + PostgreSQL con seed).
 * - Variables Cypress opcionales:
 *     CYPRESS_E2E_EMAIL      (default: supervisor@uct.cl)
 *     CYPRESS_E2E_PASSWORD   (default: password123)
 *     CYPRESS_E2E_CODIGO_QR  (default: UCT-AUD-1001)
 *     CYPRESS_E2E_CATEGORIA  (default: redes)
 */

describe('TAL-146 (Backend Real): Flujo Crítico E2E contra Microservicios y PostgreSQL', () => {
  const email = Cypress.env('E2E_EMAIL') || 'supervisor@uct.cl';
  const password = Cypress.env('E2E_PASSWORD') || 'password123';
  const codigoQr = Cypress.env('E2E_CODIGO_QR') || 'UCT-AUD-1001';
  const categoria = Cypress.env('E2E_CATEGORIA') || 'redes';

  beforeEach(() => {
    cy.limpiarSesion();
  });

  it('Autentica en ms-auth, completa el formulario obligatorio y persiste una incidencia real en PostgreSQL', () => {
    // Espías pasivos (SIN mockear las respuestas) para validar códigos HTTP reales
    cy.intercept('POST', '**/api/v1/autenticacion/inicio-sesion').as('realLogin');
    cy.intercept('POST', '**/api/v1/incidencias').as('realCrearIncidencia');

    cy.visit('/login');
    cy.get('#email').click().type(email);
    cy.get('#password').click().type(password, { log: false });
    cy.get('#submit-btn').should('not.be.disabled').click();

    cy.wait('@realLogin').then((interception) => {
      expect(interception.response?.statusCode).to.eq(200);
      expect(
        interception.response?.body?.token || interception.response?.body?.accessToken,
      ).to.be.a('string');
    });
    cy.url().should('include', '/dashboard');

    cy.get('aside nav').contains('a', 'Incidencias').click();
    cy.url().should('include', '/incidencias');
    cy.get('#btn-registrar-incidencia').should('be.visible').click();
    cy.url().should('include', '/incidencias/nueva');

    const sufijo = Date.now();
    const tituloUnico = `E2E Real TAL-146 ${sufijo}`;
    const descripcion = `Verificación E2E contra microservicios y PostgreSQL reales (${sufijo}).`;

    // Completar los 4 campos obligatorios validados por FormularioReporteIncidencia.jsx:
    // titulo (min 5), idActivo (QR/UUID), categoria (select obligatorio) y descripcion (min 15).
    // Nota: el formulario resuelve el activo desde el catálogo cargado o mediante /activos/validar-qr
    // durante el envío, por lo que no se bloquea esperando esa consulta antes del submit.
    cy.get('#incidencia-titulo').click().type(tituloUnico);
    cy.get('#incidencia-id-activo').click().type(codigoQr);
    cy.get('#incidencia-categoria').select(categoria);
    cy.get('#incidencia-descripcion').click().type(descripcion);

    cy.get('#btn-enviar-incidencia').should('not.be.disabled').click();

    cy.wait('@realCrearIncidencia').then((interception) => {
      expect(interception.response?.statusCode).to.eq(201);
      expect(interception.response?.body?.id_incidencia).to.be.a('string');
    });

    cy.get('[data-cy="toast-notification"]')
      .should('be.visible')
      .and('have.attr', 'data-toast-type', 'success');

    cy.url().should('include', '/incidencias');
    cy.contains(tituloUnico).should('be.visible');
  });
});
