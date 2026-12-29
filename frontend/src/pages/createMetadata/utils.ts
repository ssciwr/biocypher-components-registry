import type {
  AdapterCreatorGenerateRequest,
} from '../../api/client'
import type { Creator, DatasetCreator, DatasetCreatorRole, DatasetDraft, DatasetDatasetManualField, DatasetRecordSetDraft } from './types'
import type { CroissantDocumentEdit } from './uploadedDocumentEditing'
import { applyCroissantDocumentEdits } from './uploadedDocumentEditing'
import { dataTypeForExport, dataTypeSelectionValue } from './fieldDataTypes'
import { isRheaRecordSet } from './keggRecordStructure'

let draftIdCounter = 0
const jsonIndentSpaces = 2

// For moving between the last/next draft as user continues to edit
export function nextDraftId(prefix: string) {
  draftIdCounter += 1
  return `${prefix}-${draftIdCounter}`
}

// Canonicalize complete ORCID identifiers without truncating other identifiers.
// This formats identifiers locally; it does not verify ownership or existence.
export function normaliseOrcid(value: string) {
  const trimmed = value.trim()
  const identifier = trimmed.replace(/^https?:\/\/orcid\.org\//i, '').replace(/\/$/, '')
  if (!/^(?:\d{15}[\dX]|\d{4}-\d{4}-\d{4}-\d{3}[\dX])$/i.test(identifier)) {
    return trimmed
  }
  const compact = identifier.replaceAll('-', '').toUpperCase()
  return `https://orcid.org/${compact.match(/.{4}/g)!.join('-')}`
}

/*
 * AI-Generated. Manually modified to work for both dataset creators and adapter creators as a unified JSON type
 * (rather than an array of '|' joined strings)
 */
export function creatorToApiValue(creator: Creator): AdapterCreatorGenerateRequest {
  const orcid = optionalValue(normaliseOrcid(creator.orcid))

  return {
    affiliation: optionalValue(creator.affiliation),
    creator_type: creator.creatorType,
    email: optionalValue(creator.email),
    identifier: orcid,
    name: creator.name.trim(),
    url: optionalValue(creator.url),
  }
}

// Save creatro correction
function creatorToCroissantValue(creator: Creator): Record<string, unknown> {
  const creatorType = creator.creatorType === 'Organization' ? 'Organization' : 'Person'
  const document: Record<string, unknown> = {
    '@type': `sc:${creatorType}`,
    name: creator.name.trim(),
  }
  setOptional(document, 'affiliation', creator.affiliation)
  setOptional(document, 'email', creator.email)
  setOptional(document, 'identifier', normaliseOrcid(creator.orcid))
  setOptional(document, 'url', creator.url)
  return document
}

export function datasetCreatorRoleLabel(role?: DatasetCreatorRole): string {
  if (role === 'upstream_creator') return 'Upstream creator'
  return role === 'publisher' ? 'Publisher' : 'Creator'
}

export function normaliseDatasetCreatorRole(role: unknown): DatasetCreatorRole {
  return role === 'publisher' || role === 'upstream_creator' ? role : 'creator'
}

const provNamespace = 'http://www.w3.org/ns/prov#'
const unchangedCopyLabel = 'Unmodified copy'

function applyProvenance(document: Record<string, unknown>, dataset: DatasetDraft) {
  const previousSource = document['prov:wasDerivedFrom']
  const previousActivity = document['prov:wasGeneratedBy']
  delete document['prov:wasDerivedFrom']
  delete document['prov:wasGeneratedBy']
  const relation = dataset.sourceRelation ?? 'original'
  if (relation === 'original') return

  const context = document['@context']
  document['@context'] = isRecord(context)
    ? { ...context, prov: provNamespace }
    : Array.isArray(context) ? [...context, { prov: provNamespace }]
      : context ? [context, { prov: provNamespace }] : { prov: provNamespace }
  document['prov:wasDerivedFrom'] = isRecord(previousSource)
    ? { ...previousSource, '@id': dataset.sourceUrl.trim() }
    : { '@id': dataset.sourceUrl.trim() }
  document['prov:wasGeneratedBy'] = {
    ...(isRecord(previousActivity) && dataset.sourceRelation === 'modified' ? previousActivity : {}),
    '@type': 'prov:Activity',
    'prov:label': relation === 'copy' ? unchangedCopyLabel : dataset.changeSummary.trim(),
  }
}

function provenanceProjection(document: Record<string, unknown>) {
  const source = document['prov:wasDerivedFrom']
  const sourceUrl = isRecord(source) ? textValue(source['@id']) : textValue(source)
  const activity = document['prov:wasGeneratedBy']
  const label = isRecord(activity) ? textValue(activity['prov:label']) : ''
  return {
    sourceRelation: !sourceUrl ? 'original' as const : label === unchangedCopyLabel ? 'copy' as const : 'modified' as const,
    sourceUrl,
    changeSummary: label === unchangedCopyLabel ? '' : label,
  }
}

export function datasetAttributionError(dataset: DatasetDraft): string | null {
  const relation = dataset.sourceRelation ?? 'original'
  const named = dataset.creators.filter((person) => person.name.trim())
  if (relation === 'original') {
    if (named.some((person) => person.role === 'upstream_creator')) {
      return 'Choose a copy or derivative relationship to credit an Upstream creator.'
    }
    return named.some((person) => (person.role ?? 'creator') === 'creator')
      ? null : 'Add at least one dataset creator with the Creator role.'
  }
  if (!named.some((person) => person.role !== 'upstream_creator')) {
    return 'Add a Creator or Publisher for this dataset version.'
  }
  try {
    const url = new URL(dataset.sourceUrl.trim())
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Unsupported protocol')
  } catch {
    return 'Add a valid HTTP(S) parent dataset URL.'
  }
  if (relation === 'modified' && !dataset.changeSummary.trim()) {
    return 'Describe the changes from the parent dataset.'
  }
  return null
}

export function keywordsToApiValues(value: string) {
  return value
    .split(',')
    .map((keyword) => keyword.trim())
    .filter(Boolean)
}

/*
 * Helper to force empty strings into undefiend, because the API expects that for "empty" values (e.g. form entries the user has not touched)
 */
export function optionalValue(value: string) {
  const trimmed = value.trim()
  return trimmed || undefined
}


function dateAtUtcMidnight(value: string) {
  const dateMatch = /^\d{4}-\d{2}-\d{2}/.exec(value.trim())
  if (!dateMatch) {
    return undefined
  }
  return `${dateMatch[0]}T00:00:00Z`
}


/*
 * Build multi part form body data for API
 */
export function datasetDraftToDocument(dataset: DatasetDraft): Record<string, unknown> {
  if (dataset.mode === 'upload' && isRecord(dataset.uploadedDocument)) {
    return uploadedDatasetDraftToDocument(dataset, dataset.uploadedDocument)
  }

  const document: Record<string, unknown> = isRecord(dataset.uploadedDocument)
    ? { ...dataset.uploadedDocument }
    : { '@type': 'sc:Dataset' }
  // Baker uses the landing page as the dataset ID. Independently generated
  // tables can share that page without being the same dataset. Let JSON-LD
  // assign separate blank nodes; file and record-set identifiers stay intact.
  const generatedId = textValue(document['@id'])
  if (generatedId && generatedId === textValue(document.url)) {
    delete document['@id']
  }
  setOptional(document, 'name', dataset.name) // setOtpional is just a pattern so empty values are allowed but sent as backend expects.
  setOptional(document, 'description', dataset.description)
  setOptional(document, 'version', dataset.datasetVersion)
  setOptional(document, 'license', dataset.license)
  setOptional(document, 'url', dataset.url)
  setOptional(document, 'citeAs', dataset.citation)
  setOptional(document, 'datePublished', dateAtUtcMidnight(dataset.datePublished))
  delete document.creator
  delete document.publisher
  const creators = dataset.creators
    .filter((creator) => creator.name.trim() && (creator.role ?? 'creator') === 'creator')
    .map(creatorToCroissantValue)
  if (creators.length) {
    document.creator = creators
  }
  const publishers = dataset.creators
    .filter((creator) => creator.name.trim() && creator.role === 'publisher')
    .map(creatorToCroissantValue)
  if (publishers.length) document.publisher = publishers
  applyProvenance(document, dataset)
  applyUpstreamCreators(document, dataset, dataset.uploadedDocument ?? {})

  const existingDistributions = recordList(document.distribution)
  const distribution = buildDistribution(dataset, existingDistributions[0])
  if (dataset.distributions.length) {
    document.distribution = mergeDistributions(dataset, document.distribution)
  } else if (distribution) {
    document.distribution = [distribution, ...existingDistributions.slice(1)]
  }

  const fields = [...dataset.fields, ...dataset.manualFields]
    .filter((field) => field.name.trim())
    .map((field) => datasetManualFieldToCroissantField(field, dataset))
  if (dataset.recordSets.length) {
    document.recordSet = mergeRecordSets(dataset, document.recordSet)
  } else if (fields.length) {
    const existingRecordSets = recordList(document.recordSet)
    const existingRecordSet = existingRecordSets[0] ?? {}
    const recordSetName = dataset.recordSetName.trim() || `${dataset.name || 'Dataset'} records`
    document.recordSet = [
      {
        ...existingRecordSet,
        '@type': existingRecordSet['@type'] ?? 'cr:RecordSet',
        '@id': existingRecordSet['@id'] ?? localId(recordSetName),
        field: fields,
        name: recordSetName,
      },
      ...existingRecordSets.slice(1),
    ]
  }

  return document
}

function uploadedDatasetDraftToDocument(
  dataset: DatasetDraft,
  original: Record<string, unknown>,
): Record<string, unknown> {
  const dirty = new Set(dataset.uploadedDirtyFields)
  const edits: CroissantDocumentEdit[] = []
  const addTextEdit = (field: string, value: string) => {
    if (value.trim()) edits.push({ path: [field], value: value.trim() })
    else if (Object.hasOwn(original, field)) edits.push({ operation: 'remove', path: [field] })
  }

  if (dirty.has('name')) addTextEdit('name', dataset.name)
  if (dirty.has('description')) addTextEdit('description', dataset.description)
  if (dirty.has('url')) addTextEdit('url', dataset.url)
  if (dirty.has('citation')) addTextEdit('citeAs', dataset.citation)
  if (dirty.has('datePublished')) addTextEdit('datePublished', dataset.datePublished.slice(0, 10))
  if (dirty.has('license')) addTextEdit('license', dataset.license)
  if (dirty.has('datasetVersion')) addVersionEdit(edits, dataset.datasetVersion, original)
  if (dirty.has('creators')) addCreatorsEdit(edits, dataset.creators, original)
  if (dirty.has('fields')) {
    edits.push({
      path: ['recordSet'],
      value: mergeRecordSets(dataset, original.recordSet),
    })
  }
  if (dirty.has('distributions')) {
    edits.push({
      path: ['distribution'],
      value: mergeDistributions(dataset, original.distribution),
    })
  }

  const document = applyCroissantDocumentEdits(original, edits)
  if (dirty.has('provenance')) applyProvenance(document, dataset)
  if (dirty.has('creators') || dirty.has('provenance')) applyUpstreamCreators(document, dataset, original)
  return document
}

function addVersionEdit(
  edits: CroissantDocumentEdit[],
  datasetVersion: string,
  original: Record<string, unknown>,
) {
  const editedVersion = datasetVersion.trim()
  if (!editedVersion && Object.hasOwn(original, 'version')) {
    edits.push({ operation: 'remove', path: ['version'] })
    return
  }
  if (!editedVersion) return

  const numericVersion = Number(editedVersion)
  edits.push({
    path: ['version'],
    value: typeof original.version === 'number' && Number.isFinite(numericVersion)
      ? numericVersion
      : editedVersion,
  })
}

function addCreatorsEdit(
  edits: CroissantDocumentEdit[],
  creators: DatasetCreator[],
  original: Record<string, unknown>,
) {
  for (const property of ['creator', 'publisher'] as const) {
    const merged = mergeUploadedCreators(creators, original, property)
    if (merged === undefined && Object.hasOwn(original, property)) {
      edits.push({ operation: 'remove', path: [property] })
    } else if (merged !== undefined) {
      edits.push({ path: [property], value: merged })
    }
  }
}

function mergeDistributions(dataset: DatasetDraft, originalValue: unknown): unknown {
  const originals = Array.isArray(originalValue) ? originalValue : [originalValue]
  const distributions = dataset.distributions.map((distribution) => {
    const original = originals[distribution.uploadedIndex]
    if (!isRecord(original)) return {
      '@type': 'cr:FileObject',
      contentUrl: distribution.contentUrl,
      encodingFormat: distribution.encodingFormat,
      md5: distribution.md5,
      name: distribution.filename,
      sha256: distribution.sha256,
    }
    const document = { ...original }
    applyDistributionTextEdit(document, 'contentUrl', distribution.contentUrl, textValue(original.contentUrl))
    applyDistributionTextEdit(document, 'encodingFormat', distribution.encodingFormat, displayTextValue(original.encodingFormat))
    applyDistributionTextEdit(document, 'name', distribution.filename, textValue(original.name))
    applyDistributionTextEdit(document, 'md5', distribution.md5, textValue(original.md5))
    applyDistributionTextEdit(document, 'sha256', distribution.sha256, textValue(original.sha256))
    return document
  })
  return !Array.isArray(originalValue) && distributions.length === 1
    ? distributions[0]
    : distributions
}

function applyDistributionTextEdit(
  document: Record<string, unknown>,
  property: string,
  editedValue: string,
  originalValue: string,
) {
  if (editedValue === originalValue) return
  if (editedValue.trim()) document[property] = editedValue.trim()
  else delete document[property]
}

function mergeRecordSets(dataset: DatasetDraft, originalValue: unknown): unknown {
  const originals = Array.isArray(originalValue) ? originalValue : [originalValue]
  const recordSets = dataset.recordSets.map((recordSet) => mergeRecordSet(
    dataset,
    recordSet,
    originalRecordSetForDraft(recordSet, originals),
  ))
  return !Array.isArray(originalValue) && recordSets.length === 1 ? recordSets[0] : recordSets
}

function uniqueRecordSetMatch(
  originals: unknown[],
  matches: (recordSet: Record<string, unknown>) => boolean,
) {
  const candidates = originals.filter((original): original is Record<string, unknown> => (
    isRecord(original) && matches(original)
  ))
  return candidates.length === 1 ? candidates[0] : undefined
}

function originalRecordSetForDraft(
  draft: DatasetRecordSetDraft,
  originals: unknown[],
): Record<string, unknown> | undefined {
  const recordSetId = draft.id.trim()
  if (recordSetId) {
    const idMatch = uniqueRecordSetMatch(
      originals,
      (original) => textValue(original['@id']) === recordSetId,
    )
    if (idMatch) return idMatch
  }

  const sourceFileLabel = draft.sourceFileLabel.trim()
  if (sourceFileLabel) {
    const sourceMatch = uniqueRecordSetMatch(
      originals,
      (original) => recordSetSourceFileLabel(original) === sourceFileLabel,
    )
    if (sourceMatch) return sourceMatch
  }

  const indexedOriginal = originals[draft.uploadedIndex]
  return isRecord(indexedOriginal) ? indexedOriginal : undefined
}

function mergeRecordSet(
  dataset: DatasetDraft,
  draft: DatasetRecordSetDraft,
  originalRecordSet?: Record<string, unknown>,
): Record<string, unknown> {
  const recordSet = { ...(originalRecordSet ?? { '@type': 'cr:RecordSet' }) }
  const originalFieldsValue = originalRecordSet?.field
  const originalFields = Array.isArray(originalFieldsValue)
    ? originalFieldsValue
    : [originalFieldsValue]
  const fields = draft.fields.map((field) => {
    const originalField = field.uploadedIndex === undefined
      ? undefined
      : originalFields[field.uploadedIndex]
    if (!isRecord(originalField)) {
      const addedField = datasetManualFieldToCroissantField(
        { ...field, fieldId: field.fieldId || `${draft.id || localId(draft.name)}/${field.name.trim()}` },
        { ...dataset, recordSetName: draft.name },
      )
      if (field.source === undefined) {
        // Infer from this table, never from the first distribution in the dataset.
        const references = new Map<string, Record<string, unknown>>()
        for (const sibling of originalFields) {
          if (!isRecord(sibling) || !isRecord(sibling.source)) continue
          for (const property of ['fileObject', 'fileSet']) {
            const reference = sibling.source[property]
            if (isRecord(reference) && textValue(reference['@id'])) {
              references.set(`${property}:${textValue(reference['@id'])}`, { [property]: reference })
            }
          }
        }
        if (references.size === 1) {
          addedField.source = { ...references.values().next().value, extract: { column: field.name.trim() } }
        } else {
          // An empty or multi-source table needs an explicit source, not a guessed first file.
          delete addedField.source
        }
      }
      return addedField
    }
    return mergeUploadedField(field, originalField)
  })

  if (draft.name !== textValue(originalRecordSet?.name)) {
    if (draft.name.trim()) recordSet.name = draft.name.trim()
    else delete recordSet.name
  }
  recordSet.field = !Array.isArray(originalFieldsValue) && fields.length === 1 ? fields[0] : fields
  return recordSet
}

function mergeUploadedField(
  field: DatasetDatasetManualField,
  original: Record<string, unknown>,
): Record<string, unknown> {
  const document = { ...original }
  const originalName = textValue(original.name)
  mergeUploadedFieldName(document, field.name, originalName, original.source)
  const dataType = dataTypeForExport(field.dataType, original.dataType)
  if (dataType === undefined) delete document.dataType
  else document.dataType = dataType
  mergeUploadedFieldValue(document, 'description', field.description, textValue(original.description))
  mergeUploadedFieldValue(document, 'examples', field.example, exampleText(original.examples), true)
  return document
}

function mergeUploadedFieldName(
  document: Record<string, unknown>,
  editedName: string,
  originalName: string,
  originalSource: unknown,
) {
  if (editedName === originalName) return
  const trimmedName = editedName.trim()
  if (trimmedName) document.name = trimmedName
  else delete document.name

  const updatedSource = sourceWithRenamedColumn(originalSource, originalName, trimmedName)
  if (updatedSource !== undefined) document.source = updatedSource
}

function mergeUploadedFieldValue(
  document: Record<string, unknown>,
  property: string,
  editedValue: string,
  originalValue: string,
  asList = false,
) {
  if (editedValue === originalValue) return
  const trimmedValue = editedValue.trim()
  if (trimmedValue) document[property] = asList ? [trimmedValue] : trimmedValue
  else delete document[property]
}

function sourceWithRenamedColumn(source: unknown, originalName: string, editedName: string) {
  if (!isRecord(source) || !isRecord(source.extract)) return source
  const originalColumn = textValue(source.extract.column)
  if (originalColumn !== originalName && originalColumn !== '') return source
  return {
    ...source,
    extract: {
      ...source.extract,
      column: editedName,
    },
  }
}

function attributionValues(document: Record<string, unknown>, role: DatasetCreatorRole): unknown {
  if (role !== 'upstream_creator') return document[role]
  const parent = document['prov:wasDerivedFrom']
  return isRecord(parent) ? parent.creator : undefined
}

function applyUpstreamCreators(document: Record<string, unknown>, dataset: DatasetDraft, original: Record<string, unknown>) {
  if (dataset.sourceRelation === 'original') return
  const parent = document['prov:wasDerivedFrom']
  const source: Record<string, unknown> = isRecord(parent) ? { ...parent } : { '@id': dataset.sourceUrl.trim() }
  const creators = mergeUploadedCreators(dataset.creators, original, 'upstream_creator')
  if (creators === undefined) delete source.creator
  else {
    source.creator = creators
  }
  document['prov:wasDerivedFrom'] = source
}

function mergeUploadedCreators(creators: DatasetCreator[], originalDocument: Record<string, unknown>, property: DatasetCreatorRole): unknown {
  const originalValue = attributionValues(originalDocument, property)
  const merged = creators
    .filter((creator) => creator.name.trim() && (creator.role ?? 'creator') === property)
    .map((creator) => {
      const sourceValue = attributionValues(originalDocument, creator.uploadedProperty ?? 'creator')
      const sourceOriginals = Array.isArray(sourceValue) ? sourceValue : [sourceValue]
      const original = creator.uploadedIndex === undefined
        ? undefined
        : sourceOriginals[creator.uploadedIndex]
      if (!isRecord(original)) return creatorToCroissantValue(creator)

      const document = { ...original }
      const originalType = textValue(original['@type']).endsWith('Organization')
        ? 'Organization'
        : 'Person'
      if (creator.creatorType !== originalType) {
        document['@type'] = `sc:${creator.creatorType}`
      }
      if (creator.name !== textValue(original.name)) document.name = creator.name.trim()
      applyCreatorTextEdit(document, 'affiliation', creator.affiliation, compatibleTextValue(original.affiliation))
      applyCreatorTextEdit(document, 'email', creator.email, textValue(original.email))
      const originalIdentifier = compatibleIdentifierValue(original.identifier)
      if (creator.orcid !== originalIdentifier) {
        applyCreatorTextEdit(document, 'identifier', normaliseOrcid(creator.orcid), originalIdentifier)
      }
      applyCreatorTextEdit(document, 'url', creator.url, textValue(original.url))
      return document
    })
  if (!merged.length) return undefined
  return originalValue !== undefined && !Array.isArray(originalValue) && merged.length === 1 ? merged[0] : merged
}

function applyCreatorTextEdit(
  document: Record<string, unknown>,
  property: string,
  editedValue: string,
  projectedOriginalValue: string,
) {
  if (editedValue === projectedOriginalValue) return
  if (editedValue.trim()) document[property] = editedValue.trim()
  else delete document[property]
}

// Convert uploaded or generated Croissant dataset JSON into the editable frontend DatasetDraft shape, more on this soon.
export function datasetUIStateDraftFromCroissantFile(
  document: Record<string, unknown>,
  dataset: DatasetDraft,
  uploadedFileName = '',
): DatasetDraft {
  const topLevel = datasetTopLevelProjectionFromCroissant(document)
  const uploadedCreators = [
    ...creatorsProjectionFromCroissant(document.creator, 'creator'),
    ...creatorsProjectionFromCroissant(document.publisher, 'publisher'),
    ...creatorsProjectionFromCroissant(attributionValues(document, 'upstream_creator'), 'upstream_creator'),
  ]
  const provenance = provenanceProjection(document)
  const distribution = firstRecord(document.distribution)
  const recordSet = firstRecord(document.recordSet)
  const distributions = distributionsFromCroissant(document.distribution)
  const recordSets = recordSetsFromCroissant(document.recordSet)
  for (const projected of recordSets) {
    if (isRheaRecordSet({ ...dataset, distributions, uploadedDocument: document }, projected)) {
      projected.sourceFormat = 'rhea-kegg'
    }
  }
  const isUploaded = dataset.mode === 'upload'
  if (!isUploaded && distributions.length === 1 && dataset.contentUrl.trim()) {
    distributions[0] = { ...distributions[0]!, contentUrl: dataset.contentUrl }
  }

  return {
    ...dataset,
    citation: isUploaded ? topLevel.citation : topLevel.citation || dataset.citation,
    contentUrl: isUploaded
      ? textValue(distribution?.contentUrl)
      : dataset.contentUrl || textValue(distribution?.contentUrl),
    creators: isUploaded ? uploadedCreators : dataset.creators,
    changeSummary: isUploaded ? provenance.changeSummary : dataset.changeSummary,
    datePublished: isUploaded ? topLevel.datePublished : topLevel.datePublished || dataset.datePublished,
    datasetVersion: isUploaded ? topLevel.datasetVersion : topLevel.datasetVersion || dataset.datasetVersion,
    description: isUploaded ? topLevel.description : topLevel.description || dataset.description,
    distributions,
    encodingFormat: isUploaded
      ? displayTextValue(distribution?.encodingFormat)
      : displayTextValue(distribution?.encodingFormat) || dataset.encodingFormat,
    fields: fieldsFromRecordSet(recordSet),
    filename: isUploaded
      ? textValue(distribution?.name) || uploadedFileName
      : textValue(distribution?.name) || uploadedFileName || dataset.filename,
    license: isUploaded
      ? topLevel.license
      : dataset.license || topLevel.license,
    licenseLabel: isUploaded
      ? topLevel.licenseLabel
      : dataset.licenseLabel || topLevel.licenseLabel,
    manualFields: isUploaded ? [] : dataset.manualFields,
    name: isUploaded
      ? topLevel.name || uploadedFileName
      : topLevel.name || uploadedFileName || dataset.name,
    recordSetName: isUploaded
      ? textValue(recordSet?.name)
      : textValue(recordSet?.name) || dataset.recordSetName,
    recordSets,
    sha256: isUploaded ? textValue(distribution?.sha256) : textValue(distribution?.sha256) || dataset.sha256,
    sourceRelation: isUploaded ? provenance.sourceRelation : dataset.sourceRelation,
    sourceUrl: isUploaded ? provenance.sourceUrl : dataset.sourceUrl,
    uploadedDocument: document,
    uploadedDirtyFields: [],
    uploadedFileName,
    url: isUploaded ? topLevel.url : topLevel.url || dataset.url,
  }
}

function recordSetsFromCroissant(value: unknown): DatasetRecordSetDraft[] {
  return recordList(value).map((recordSet, uploadedIndex) => ({
    fields: fieldsFromRecordSet(recordSet),
    id: textValue(recordSet['@id']),
    name: textValue(recordSet.name),
    sourceFileLabel: recordSetSourceFileLabel(recordSet),
    uploadedIndex,
  }))
}

function recordSetSourceFileLabel(recordSet: Record<string, unknown>) {
  const fields = Array.isArray(recordSet.field) ? recordSet.field : [recordSet.field]
  for (const field of fields) {
    if (!isRecord(field) || !isRecord(field.source)) continue
    for (const property of ['fileObject', 'fileSet']) {
      const reference = field.source[property]
      if (isRecord(reference)) {
        const label = textValue(reference['@id']) || textValue(reference.name)
        if (label) return label
      }
    }
  }
  return ''
}

function distributionsFromCroissant(value: unknown) {
  return recordList(value).map((distribution, uploadedIndex) => ({
    containedInLabel: containedInLabel(distribution.containedIn),
    contentUrl: textValue(distribution.contentUrl),
    encodingFormat: displayTextValue(distribution.encodingFormat),
    filename: textValue(distribution.name),
    id: textValue(distribution['@id']),
    md5: textValue(distribution.md5),
    sha256: textValue(distribution.sha256),
    uploadedIndex,
  }))
}

function containedInLabel(value: unknown) {
  if (isRecord(value)) return textValue(value['@id']) || textValue(value.name)
  if (Array.isArray(value)) {
    return value.flatMap((item) => isRecord(item)
      ? [textValue(item['@id']) || textValue(item.name)]
      : []).filter(Boolean).join(', ')
  }
  return textValue(value)
}

/** Map only creator properties represented by the existing creator form. */
export function creatorsProjectionFromCroissant(value: unknown, role: DatasetCreatorRole = 'creator'): DatasetCreator[] {
  if (value === undefined || value === null) return []
  const creators = Array.isArray(value) ? value : [value]
  return creators.flatMap((creator, uploadedIndex) => {
    if (!isRecord(creator)) return []
    const name = textValue(creator.name)
    const type = textValue(creator['@type'])
    return [{
      id: nextDraftId('uploaded-creator'),
      affiliation: compatibleTextValue(creator.affiliation),
      creatorType: type.endsWith('Organization') ? 'Organization' : 'Person',
      email: textValue(creator.email),
      name,
      orcid: compatibleIdentifierValue(creator.identifier),
      role,
      uploadedIndex,
      uploadedProperty: role,
      url: textValue(creator.url),
    }]
  })
}

export type DatasetTopLevelProjection = Readonly<{
  citation: string
  datePublished: string
  datasetVersion: string
  description: string
  license: string
  licenseLabel: string
  name: string
  url: string
}>

/** Project only top-level Croissant properties represented by the current form. */
export function datasetTopLevelProjectionFromCroissant(
  document: Record<string, unknown>,
): DatasetTopLevelProjection {
  const license = licenseProjection(document.license)
  return {
    citation: textValue(document.citeAs),
    datePublished: textValue(document.datePublished),
    datasetVersion: scalarDisplayValue(document.version),
    description: textValue(document.description),
    license: license.value,
    licenseLabel: license.label,
    name: textValue(document.name),
    url: textValue(document.url),
  }
}

function licenseProjection(value: unknown): { label: string; value: string } {
  if (typeof value === 'string') return { label: value, value }
  if (!isRecord(value)) return { label: '', value: '' }

  const name = textValue(value.name)
  const url = textValue(value.url)
  return {
    label: name && url ? `${name} — ${url}` : name || url,
    value: url || name,
  }
}

function scalarDisplayValue(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function compatibleTextValue(value: unknown) {
  if (typeof value === 'string') return value
  if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
    return value.join(', ')
  }
  return ''
}

function compatibleIdentifierValue(value: unknown) {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value.find((item): item is string => (
      typeof item === 'string' && item.includes('orcid.org/')
    )) ?? ''
  }
  return ''
}

// default
export function emptyDatasetManualField(): DatasetDatasetManualField {
  return {
    id: nextDraftId('field'),
    dataType: '',
    description: '',
    example: '',
    fieldId: '',
    name: '',
  }
}

// Collect code execution and API errors together
export function errorText(error: unknown, fallback: string) {
  if (typeof error === 'string' && error) {
    return error
  }

  if (error instanceof Error && error.message) {
    return error.message
  }

  const details = error as { detail?: unknown; details?: unknown } | undefined
  const detail = details?.details ?? details?.detail
  if (typeof detail === 'string' && detail) {
    return detail
  }
  if (Array.isArray(detail)) {
    const messages = detail
      .map((item) => {
        if (typeof item === 'string') {
          return item
        }
        if (typeof item === 'object' && item !== null && 'msg' in item) {
          return String(item.msg)
        }
        return ''
      })
      .filter(Boolean)
    if (messages.some((message) => message.includes('valid dictionary'))) {
      return 'The backend is still using the old JSON dataset route. Restart the backend so it accepts dataset file uploads.'
    }
    return messages.join(' ') || fallback
  }
  if (typeof detail === 'object' && detail !== null) {
    return JSON.stringify(detail)
  }
  return fallback
}


export function downloadMetadata(metadata: Record<string, unknown>) {
  const metadataJson = JSON.stringify(metadata, undefined, jsonIndentSpaces)
  const blob = new Blob([metadataJson], {
    type: 'application/ld+json',
  })
  const url = globalThis.URL.createObjectURL(blob)
  const anchor = globalThis.document.createElement('a')
  anchor.href = url
  anchor.download = 'croissant.jsonld'
  anchor.click()
  globalThis.URL.revokeObjectURL(url)
}

function buildDistribution(dataset: DatasetDraft, existing?: Record<string, unknown>) {
  const contentUrl = dataset.contentUrl.trim()
  const name = dataset.filename.trim() || contentUrl
  const encodingFormat = dataset.encodingFormat.trim()
  const sha256 = dataset.sha256.trim()
  if (!contentUrl && !name && !encodingFormat && !sha256) {
    return undefined
  }

  const distribution = {
    ...existing,
    '@type': existing?.['@type'] ?? 'cr:FileObject',
  }
  setOptional(distribution, '@id', textValue(existing?.['@id']) || name)
  setOptional(distribution, 'contentUrl', contentUrl)
  setOptional(distribution, 'name', name)
  setOptional(distribution, 'encodingFormat', encodingFormat)
  setOptional(distribution, 'sha256', sha256)
  return distribution
}

function datasetManualFieldToCroissantField(
  field: DatasetDatasetManualField,
  dataset: DatasetDraft,
): Record<string, unknown> {
  const fieldDocument: Record<string, unknown> = {
    '@type': 'cr:Field',
    name: field.name.trim(),
  }
  setOptional(fieldDocument, '@id', field.fieldId || `${localId(dataset.recordSetName || dataset.name)}/${field.name.trim()}`)
  const originalFields = recordList(firstRecord(dataset.uploadedDocument?.recordSet)?.field)
  const originalField = originalFields.find(candidate => field.fieldId && candidate['@id'] === field.fieldId)
    ?? (field.uploadedIndex === undefined ? undefined : originalFields[field.uploadedIndex])
  const dataType = dataTypeForExport(field.dataType, field.originalDataType ?? originalField?.dataType)
  if (dataType !== undefined) fieldDocument.dataType = dataType
  setOptional(fieldDocument, 'description', field.description)
  if (field.example.trim()) {
    fieldDocument.examples = [field.example.trim()]
  }
  if (field.source !== undefined) {
    fieldDocument.source = field.source
  } else {
    const fileObjectId = datasetFileObjectId(dataset)
    if (!fileObjectId) {
      return fieldDocument
    }
    fieldDocument.source = {
      extract: { column: field.name.trim() },
      fileObject: { '@id': fileObjectId },
    }
  }
  return fieldDocument
}

function datasetFileObjectId(dataset: DatasetDraft) {
  // to get a source field which croissant requires.
  const distribution = firstRecord(dataset.uploadedDocument?.distribution)
  return textValue(distribution?.['@id']) || dataset.filename.trim()
}

/** Identify only native-generated placeholders, using the original metadata even after edits. */
export function isUnnamedGeneratedField(
  dataset: DatasetDraft,
  recordSet: DatasetRecordSetDraft | undefined,
  field: DatasetDatasetManualField,
): boolean {
  if (dataset.mode !== 'generate' || field.uploadedIndex === undefined) return false
  const originalRecordSet = recordList(dataset.uploadedDocument?.recordSet)[recordSet?.uploadedIndex ?? 0]
  const original = recordList(originalRecordSet?.field)[field.uploadedIndex]
  if (!original || !isRecord(original.source) || 'extract' in original.source) return false
  return typeof original.description === 'string'
    && /^Column [1-9][0-9]* has a blank header in the original file\. The field name is a generated placeholder; no executable column extraction is specified\.$/.test(original.description)
}

function fieldsFromRecordSet(recordSet?: Record<string, unknown>) {
  const rawFields = recordSet?.field
  let fields: Record<string, unknown>[] = []
  if (Array.isArray(rawFields)) {
    fields = rawFields.filter(isRecord)
  } else if (isRecord(rawFields)) {
    fields = [rawFields]
  }

  // Keep Croissant IDs/source mappings so edit -> export does not drop links we do not edit in the UI.
  return fields.map((field, uploadedIndex) => ({
    id: nextDraftId('field'),
    dataType: dataTypeSelectionValue(field.dataType),
    originalDataType: field.dataType,
    description: textValue(field.description),
    example: exampleText(field.examples),
    fieldId: textValue(field['@id']),
    name: textValue(field.name),
    source: field.source,
    uploadedIndex,
  }))
}

function firstRecord(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    return value.find(isRecord)
  }
  if (isRecord(value)) {
    return value
  }
  return undefined
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.filter(isRecord)
  }
  return isRecord(value) ? [value] : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textValue(value: unknown) {
  return typeof value === 'string' ? value : ''
}

function displayTextValue(value: unknown) {
  if (typeof value === 'string') {
    return value
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string').join(', ')
  }
  return ''
}

// manage params which are empty values, convert them into a format the API eventually wants.
function setOptional(
  document: Record<string, unknown>,
  key: string,
  value: string | undefined,
) {
  const trimmed = value?.trim() ?? ''
  if (trimmed) {
    document[key] = trimmed
  }
}

function exampleText(value: unknown) {
  const example = Array.isArray(value) ? value[0] : value
  if (example === undefined || example === null) {
    return ''
  }
  if (typeof example === 'string') {
    return example
  }
  return JSON.stringify(example) ?? String(example)
}

function localId(value: string) {
  const trimmed = value.trim().toLowerCase()
  return trimmed ? trimmed.replaceAll(' ', '-') : 'records'
}
