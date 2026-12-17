import type {
  CreatorDraft,
  DatasetCreator,
  DatasetDraft,
  MetadataGeneratorForm,
  SelectOption,
} from './types'
import {
  backendCanonicalLicenseOptions,
  repositoryFileLicenseOption,
} from './canonicalLicenses'

export const licenseOptions: SelectOption[] = [
  { disabled: true, label: '(None)', value: '' },
  repositoryFileLicenseOption,
  { label: 'License unspecified', value: 'License unspecified' },
  { label: 'No license', value: 'No license' },
  ...backendCanonicalLicenseOptions,
]

export const emptyCreator: CreatorDraft = {
  id: 'new-creator',
  affiliation: '',
  creatorType: 'Person',
  email: '',
  name: '',
  orcid: '',
  url: '',
}

export const emptyDatasetCreator: DatasetCreator = { ...emptyCreator, role: 'creator' }

export const emptyDataset: DatasetDraft = {
  id: 'new-dataset',
  citation: '',
  changeSummary: '',
  contentUrl: '',
  creators: [],
  datePublished: '',
  datasetVersion: '',
  description: '',
  distributions: [],
  encodingFormat: '',
  fields: [],
  filename: '',
  input: '',
  license: '',
  licenseLabel: '',
  manualFields: [],
  mode: 'generate',
  name: '',
  path: '',
  recordSetName: '',
  recordSets: [],
  sha256: '',
  sourceRelation: 'original',
  sourceFileName: '',
  sourceUrl: '',
  uploadedFileName: '',
  uploadedDirtyFields: [],
  url: '',
}

export const emptyForm: MetadataGeneratorForm = {
  granularity: '',
  adapterId: '',
  codeRepository: '',
  creators: [],
  datasets: [],
  description: '',
  keywords: '',
  license: '',
  name: '',
  version: '',
}
