/// <reference types="cypress" />

function visitDatasets() {
  cy.viewport(1280, 1000)
  cy.intercept('GET', '**/api/v1/auth/me', { statusCode: 401, body: {} })
  cy.visit('/create/adapter-metadata?start=1', { onBeforeLoad(window) { window.localStorage.clear() } })
  cy.contains('label', 'Adapter name').find('input').type('Rhea inspection')
  cy.contains('label', 'Version').find('input').type('1.0.0')
  cy.contains('label', 'Repository URL').find('input').type('https://github.com/biocypher/metalinks')
  cy.contains('label', 'Adapter license').find('select').select('GPL-3.0')
  cy.contains('label', 'Keywords').find('input').type('Rhea, KEGG')
  cy.contains('label', 'Description').find('textarea').type('Inspect the original reaction file.')
  cy.get('input[name="adapter-creator-name"]').type('Test Creator')
  cy.contains('button', 'Continue').click()
  cy.contains('h2', 'Basic dataset info').should('be.visible')
}

describe('Rhea browser inspection', () => {
  it('uses the real worker for full-file statistics without uploading or displaying source data', () => {
    let requests = 0
    cy.intercept('POST', '**/api/v1/metadata/upload-sessions', () => { requests++ })
    visitDatasets()
    const record = 'ENTRY       RHEA:0001\nDEFINITION  original value\nEQUATION    CHEBI:1 => CHEBI:2\n///\n'
    cy.get('input[aria-label="Source dataset file"]').selectFile({
      contents: Cypress.Buffer.from(record + record + 'ENTRY       RHEA:2\nENZYME      1.2.3.4\n///\n'),
      fileName: 'rhea-reactions.txt', mimeType: 'text/plain',
    }, { force: true })
    cy.contains('Complete file inspected in your browser').should('be.visible')
    cy.get('section[aria-label="Rhea inspection of rhea-reactions.txt"]').scrollIntoView().within(() => {
      cy.contains('dt', 'Total complete records').next().should('have.text', '3')
      cy.contains('dt', 'Unique entries').next().should('have.text', '2')
      cy.contains('dt', 'Duplicate identifiers').next().should('have.text', '1')
      cy.contains('summary', 'Duplicate analysis').click()
      cy.contains('1 identical repeats').should('be.visible')
      cy.get('select').should('not.exist')
      cy.contains('original value').should('not.exist')
    })
    cy.then(() => expect(requests).to.equal(0))
    cy.get('section[aria-label="Rhea inspection of rhea-reactions.txt"]').scrollIntoView({ offset: { top: -80, left: 0 } })
    cy.screenshot('rhea-inspection-summary', { capture: 'viewport' })
    // Choosing tabular TXT restores the existing separator/preview interface.
    cy.get('input[aria-label="Source dataset file"]').selectFile({ contents: Cypress.Buffer.from('id\tname\n01\tunchanged\n'), fileName: 'table.txt' }, { force: true })
    cy.get('select[aria-label="Separator for table.txt"]').should('be.visible')
    cy.contains('Unique entries').should('not.exist')
  })

  it('blocks malformed records and exposes source line diagnostics', () => {
    visitDatasets()
    cy.get('input[aria-label="Source dataset file"]').selectFile({
      contents: Cypress.Buffer.from('ENTRY       RHEA:1\nDEFINITION  truncated\n'), fileName: 'broken.txt',
    }, { force: true })
    cy.contains('Resolve the structural problems').should('be.visible')
    cy.contains('button', 'Add dataset details').should('be.disabled')
    cy.contains('summary', 'Inspection diagnostics').click()
    cy.contains('missing final /// terminator').should('be.visible')
    cy.contains('button', 'Retry inspection').should('be.visible')
  })

  it('reviews KEGG structure and exports description edits without column controls', () => {
    let originalSha256 = ''
    const metadata = () => ({
      '@type': 'sc:Dataset', name: 'Rhea reactions', description: 'Original Rhea reactions.',
      license: 'CC-BY-4.0', version: '131', datePublished: '2024-03-24',
      distribution: [{ '@id': 'rhea-file', '@type': 'cr:FileObject', name: 'rhea-reactions.txt',
        encodingFormat: 'text/plain', sha256: originalSha256,
        contentUrl: 'https://example.org/rhea-reactions.txt' }],
      recordSet: [{ '@id': 'rhea-reactions', '@type': 'cr:RecordSet', name: 'rhea-reactions',
        description: 'Rhea reaction records in KEGG text format, separated by ///.',
        field: ['ENTRY', 'DEFINITION', 'ENZYME'].map((name, index) => ({
          '@id': `rhea-reactions/${name}`, name, dataType: 'sc:Text',
          description: ['Reaction identifier', 'Reaction definition', 'EC numbers'][index],
          examples: [['RHEA:1'], ['Original equation definition'], ['1.2.3.4']][index],
          source: { fileObject: { '@id': 'rhea-file' } },
        })),
      }],
    })
    cy.intercept('POST', '**/api/v1/metadata/upload-sessions', { statusCode: 201,
      body: { session_id: 'rhea-session', token: 'rhea-token' } })
    cy.intercept('PUT', '**/api/v1/metadata/upload-sessions/rhea-session/artifacts/*', request => {
      originalSha256 = String(request.headers['x-original-sha256'])
      request.reply({ body: {} })
    })
    cy.intercept('POST', '**/api/v1/metadata/upload-sessions/rhea-session/finalize', {
      statusCode: 202, body: { status: 'processing' },
    })
    cy.intercept('GET', '**/api/v1/metadata/upload-sessions/rhea-session', request => {
      request.reply({ body: { status: 'complete', result: { metadata: metadata(), warnings: [] } } })
    })
    cy.intercept('POST', '**/api/v1/metadata/adapters/generate', request => {
      const dataset = request.body.dataset_documents[0]
      expect(dataset.recordSet[0]).to.deep.equal({ ...metadata().recordSet[0],
        field: metadata().recordSet[0]!.field.map(field => field.name === 'DEFINITION'
          ? { ...field, description: 'Human-readable reaction definition' } : field),
      })
      expect(JSON.stringify(dataset)).not.to.contain('totalRecords')
      expect(JSON.stringify(dataset)).not.to.contain('sourceFormat')
      request.reply({ body: { metadata: { '@type': 'SoftwareSourceCode' } } })
    }).as('exportAdapter')

    visitDatasets()
    cy.get('input[aria-label="Source dataset file"]').selectFile({
      contents: Cypress.Buffer.from('ENTRY       RHEA:1\nDEFINITION  Original equation definition\nENZYME      1.2.3.4\n///\nENTRY       RHEA:2\nDEFINITION  Other definition\n///\n'),
      fileName: 'rhea-reactions.txt', mimeType: 'text/plain',
    }, { force: true })
    cy.contains('Complete file inspected in your browser').should('be.visible')
    cy.contains('label', 'Dataset name').find('input').type('Rhea reactions')
    cy.contains('label', 'Description').find('textarea').type('Original Rhea reactions.')
    cy.contains('label', /^License/).find('select').select('CC-BY-4.0')
    cy.contains('label', 'Dataset version').find('input').type('131')
    cy.contains('label', 'Date published').find('input').type('2024-03-24')
    cy.contains('h3', 'Dataset attribution').parent().within(() => {
      cy.contains('label', /^Name$/).find('input').type('Rhea curator')
      cy.contains('button', 'Add creator').click()
    })
    cy.contains('button', 'Add dataset details').click()
    cy.get('section[aria-label="KEGG record structure"]').within(() => {
      cy.contains('50.0%').should('be.visible')
      cy.get('select').should('not.exist')
      cy.get('input').should('not.exist')
      cy.contains('Original equation definition').closest('details').should('not.have.attr', 'open')
      cy.contains('summary', 'Show observed examples').click()
      cy.contains('Original equation definition').should('be.visible')
      cy.contains('summary', 'Show observed examples').click()
      cy.contains('summary', 'View full-file inspection statistics').click()
      cy.contains('dt', 'Total complete records').next().should('have.text', '2')
      cy.contains('summary', 'View full-file inspection statistics').click()
      cy.contains('button', 'Edit descriptions').click()
      cy.get('textarea[aria-label="Description for DEFINITION"]').clear().type('Human-readable reaction definition')
      cy.contains('button', 'Done editing descriptions').click()
      cy.contains('Human-readable reaction definition').should('be.visible')
    })
    cy.contains('h3', 'Field entries').should('not.exist')
    cy.contains('Manual fields').should('not.exist')
    cy.contains('label', 'Record set name').should('not.exist')
    cy.get('section[aria-label="KEGG record structure"]').parent().parent()
      .scrollIntoView({ offset: { top: -100, left: 0 } }).screenshot('rhea-record-structure')
    cy.contains('button', 'Save this dataset').click()
    cy.contains('button', 'Generate adapter Croissant file').click()
    cy.wait('@exportAdapter')
  })
})
