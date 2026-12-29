import { hasCollapsedPreviewColumns } from './datasetPreparation'
import { datasetCreatorRoleLabel } from './utils'
import type { ReactNode } from 'react'
import { DocumentArrowUpIcon, PencilSquareIcon, TrashIcon } from '@heroicons/react/24/outline'
import { RepositoryUrlInput } from '../../components/RepositoryUrlInput'
import {
  CreatorEditor,
  DatasetDetailsEditor,
  DatasetGenerateEditor,
  DatasetSourceInput,
  FileInput,
  SelectInput,
  LicenseSelectInput,
  TextArea,
  TextInput,
} from './MetadataGeneratorFields'
import { licenseOptions } from './options'
import type {
  CreatorDraft,
  DatasetCreator,
  DatasetCreatorRole,
  DatasetDraft,
  DatasetDatasetManualField,
  DatasetMode,
  DatasetSourceSelection,
  MetadataGeneratorForm,
} from './types'

type MetadataTextField = 'adapterId'
  | 'granularity'
  | 'codeRepository'
  | 'description'
  | 'keywords'
  | 'license'
  | 'name'
  | 'version'

type AdapterDetailsStepProps = Readonly<{
  creatorActionLabel: string
  creatorDraft: CreatorDraft
  form: MetadataGeneratorForm
  isEditingCreator: boolean
  onAddCreator: () => void
  onCreatorDraftChange: (field: keyof CreatorDraft, value: string) => void
  onEditCreator: (id: string) => void
  onFormChange: (field: MetadataTextField, value: string) => void
  onRemoveCreator: (id: string) => void
}>

type DatasetBasicsStepProps = Readonly<{
  datasetCreatorActionLabel: string
  datasetCreatorDraft: DatasetCreator
  datasetDraft: DatasetDraft
  datasets: DatasetDraft[]
  isEditingDatasetCreator: boolean
  onAddDatasetCreator: () => void
  onDatasetCreatorDraftChange: (field: keyof CreatorDraft, value: string) => void
  onDatasetRoleChange: (role: DatasetCreatorRole) => void
  onDatasetDraftChange: (field: keyof DatasetDraft, value: string) => void
  onDatasetModeChange: (mode: DatasetMode) => void
  onDatasetSourceUpload: (selection: DatasetSourceSelection | null) => void
  onDatasetUpload: (file: File | null) => void
  onEditDatasetCreator: (id: string) => void
  onEditDataset: (id: string) => void
  onRemoveDataset: (id: string) => void
  onRemoveDatasetCreator: (id: string) => void
}>

type DatasetDetailsStepProps = Readonly<{
  datasetCreatorActionLabel: string
  datasetCreatorDraft: DatasetCreator
  datasets: DatasetDraft[]
  datasetManualField: DatasetDatasetManualField
  hideOverview?: boolean
  onReplaceSource?: (id: string) => void
  onRegenerateSource?: () => void
  onDatasetSourceUpload?: (selection: DatasetSourceSelection | null) => void
  isEditingDatasetCreator: boolean
  onAddDatasetCreator: () => void
  onAddManualField: (recordSetIndex?: number) => void
  onDatasetCreatorDraftChange: (field: keyof CreatorDraft, value: string) => void
  onDatasetRoleChange: (role: DatasetCreatorRole) => void
  onDatasetChange: (field: keyof DatasetDraft, value: string) => void
  onEditDatasetCreator: (id: string) => void
  onDistributionChange: (
    distributionIndex: number,
    field: 'contentUrl' | 'encodingFormat' | 'filename' | 'md5' | 'sha256',
    value: string,
  ) => void
  onFieldChange: (recordSetIndex: number | undefined, fieldId: string, field: keyof DatasetDatasetManualField, value: string) => void
  onManualFieldChange: (field: keyof DatasetDatasetManualField, value: string) => void
  onRemoveDataset: (id: string) => void
  onRemoveDatasetCreator: (id: string) => void
  onRemoveField: (recordSetIndex: number | undefined, fieldId: string) => void
  onRecordSetNameChange: (recordSetIndex: number, value: string) => void
  onSelectDataset: (id: string) => void
  selectedDataset: DatasetDraft | undefined
  selectedDatasetId: string | null
}>

type MetadataSectionProps = Readonly<{
  children: ReactNode
  description: string
  step: number
  title: string
}>

type SelectedItemListProps<TItem extends { id: string }> = Readonly<{
  emptyMessage: string
  getLabel: (item: TItem) => string
  getSubtitle: (item: TItem) => string
  items: TItem[]
  onEdit?: (id: string) => void
  onRemove: (id: string) => void
}>

type RemoveItemButtonProps = Readonly<{
  label: string
  onClick: () => void
}>

// First step in the process, name and other key information.
export function AdapterDetailsStep({
  creatorActionLabel,
  creatorDraft,
  form,
  isEditingCreator,
  onAddCreator,
  onCreatorDraftChange,
  onEditCreator,
  onFormChange,
  onRemoveCreator,
}: AdapterDetailsStepProps) {
  return (
    <MetadataSection
      description="Describe the adapter, its source code, and the people or organizations responsible for it."
      step={1}
      title="Adapter details"
    >
      <div className="mt-7 grid gap-5 md:grid-cols-2">
        <SelectInput
          helpText="Primary adapters represent a single atomic resource, such as UniProt or Reactome. Secondary adapters represent a composite resource combining primary resources, often already harmonized, such as OmniPath or Open Targets. Granularity describes the resource, not the number of input files."
          label="Adapter granularity"
          onChange={(value) => onFormChange('granularity', value)}
          options={[
            { label: 'Not specified', value: '' },
            { label: 'Primary', value: 'Primary' },
            { label: 'Secondary', value: 'Secondary' },
          ]}
          value={form.granularity}
        />
        <TextInput
          label="Adapter name"
          maxLength={100}
          onChange={(name) => onFormChange('name', name)}
          placeholder="Example: My Awesome BioCypher Adapter"
          required
          value={form.name}
        />
        <TextInput
          label="Adapter ID"
          maxLength={100}
          onChange={(adapterId) => onFormChange('adapterId', adapterId)}
          placeholder="my-awesome-biocypher-adapter"
          value={form.adapterId}
        />
        <TextInput
          label="Version"
          maxLength={50}
          onChange={(version) => onFormChange('version', version)}
          placeholder="Example: 0.0.1 (semantic version)"
          required
          value={form.version}
        />
        <RepositoryUrlInput
          checkMode="none"
          label="Repository URL *"
          maxLength={200}
          onChange={(codeRepository) => onFormChange('codeRepository', codeRepository)}
          placeholder="Example: https://github.com/biocypher/my-awesome-adapter"
          required
          value={form.codeRepository}
        />
        <LicenseSelectInput
          helpText="License that governs how the adapter software may be used, shared, and modified."
          label="Adapter license"
          licenseOptions={licenseOptions}
          onChange={(license) => onFormChange('license', license)}
          required
          value={form.license}
        />
        <TextInput
          label="Keywords"
          maxLength={200}
          onChange={(keywords) => onFormChange('keywords', keywords)}
          placeholder="adapter, biocypher"
          required
          value={form.keywords}
        />
      </div>
      <div className="mt-5">
        <TextArea
          label="Description"
          maxLength={800}
          onChange={(description) => onFormChange('description', description)}
          placeholder="Describe what your BioCypher adapter does..."
          required
          value={form.description}
        />
      </div>

      <div className="mt-8 grid gap-4">
        <h3 className="text-xl font-bold text-slate-950">Adapter Creators</h3>
        <SelectedItemList
          emptyMessage="No creators yet"
          getLabel={(creator) => creator.name}
          getSubtitle={(creator) => creator.creatorType}
          items={form.creators}
          onEdit={onEditCreator}
          onRemove={onRemoveCreator}
        />
        <CreatorEditor
          actionLabel={creatorActionLabel}
          draft={creatorDraft}
          isEditing={isEditingCreator}
          nameInputName="adapter-creator-name"
          onAdd={onAddCreator}
          onChange={onCreatorDraftChange}
        />
      </div>
    </MetadataSection>
  )
}

// Step 2
export function DatasetBasicsStep({
  datasetCreatorActionLabel,
  datasetCreatorDraft,
  datasetDraft,
  datasets,
  isEditingDatasetCreator,
  onAddDatasetCreator,
  onDatasetCreatorDraftChange,
  onDatasetRoleChange,
  onDatasetDraftChange,
  onDatasetModeChange,
  onDatasetSourceUpload,
  onDatasetUpload,
  onEditDatasetCreator,
  onEditDataset,
  onRemoveDataset,
  onRemoveDatasetCreator,
}: DatasetBasicsStepProps) {
  const uploadedLicenseOptions = datasetDraft.license
    && !licenseOptions.some((option) => option.value === datasetDraft.license)
    ? [{ label: datasetDraft.licenseLabel || datasetDraft.license, value: datasetDraft.license }, ...licenseOptions]
    : licenseOptions
  const sourceButtonBaseClass = 'grid min-h-28 cursor-pointer gap-2 rounded-xl border p-5 text-left'
  let generateButtonClass = `${sourceButtonBaseClass} border-slate-200 bg-white text-slate-950 hover:border-blue-300`
  let uploadButtonClass = generateButtonClass
  if (datasetDraft.mode === 'generate') {
    generateButtonClass = `${sourceButtonBaseClass} border-blue-600 bg-blue-50 text-blue-700`
  }
  if (datasetDraft.mode === 'upload') {
    uploadButtonClass = `${sourceButtonBaseClass} border-blue-600 bg-blue-50 text-blue-700`
  }

  return (
    <MetadataSection
      description="Add each dataset, either by uploading source data to generate Croissant metadata or uploading an existing dataset Croissant file."
      step={2}
      title="Basic dataset info"
    >
      <div className="mt-7 grid gap-4">
        <DatasetOverviewTable
          datasets={datasets}
          emptyMessage="No datasets added yet"
          onEdit={onEditDataset}
          onRemove={onRemoveDataset}
        />

        <div className="grid gap-4 md:grid-cols-2">
          <button
            className={generateButtonClass}
            onClick={() => onDatasetModeChange('generate')}
            type="button"
          >
            <span className="text-base font-bold">
              I need to generate a Croissant file for the dataset too
            </span>
            <span className="text-sm leading-6 text-slate-600">
              Select a source data file from this computer so the backend can create dataset Croissant metadata.
            </span>
          </button>
          <button
            className={uploadButtonClass}
            onClick={() => onDatasetModeChange('upload')}
            type="button"
          >
            <span className="text-base font-bold">Upload existing dataset Croissant file</span>
            <span className="text-sm leading-6 text-slate-600">
              Select a Croissant JSON-LD file from this computer and embed its metadata in the adapter.
            </span>
          </button>
        </div>

        {datasetDraft.mode === 'generate' ? (
          <DatasetGenerateEditor
            draft={datasetDraft}
            licenseOptions={licenseOptions}
            onChange={onDatasetDraftChange}
            onSourceFileChange={onDatasetSourceUpload}
            requirePublicationFields={!datasets.length || Boolean(datasetDraft.sourceSelection)}
            showDistribution={false}
            sourceRequired={!datasets.length}
          />
        ) : (
          <div className="grid gap-4 rounded-xl border border-slate-200 bg-slate-50 p-5">
            <FileInput
              accept=".json,.jsonld,application/json,application/ld+json"
              label="Dataset Croissant file"
              onChange={onDatasetUpload}
              required={!datasets.length}
            />
            {datasetDraft.uploadedFileName ? (
              <p className="inline-flex w-fit items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-sm font-semibold text-blue-700">
                <DocumentArrowUpIcon className="h-4 w-4" aria-hidden="true" />
                {datasetDraft.uploadedFileName}
              </p>
            ) : null}
            {datasetDraft.uploadedDocument ? (
              <DatasetGenerateEditor
                draft={datasetDraft}
                licenseOptions={uploadedLicenseOptions}
                onChange={onDatasetDraftChange}
                onSourceFileChange={onDatasetSourceUpload}
                requirePublicationFields={false}
                showDistribution={false}
                showSource={false}
              />
            ) : null}
          </div>
        )}
        {datasetDraft.mode === 'generate' || datasetDraft.uploadedDocument ? (
          <div className="grid gap-4">
            <h3 className="text-xl font-bold text-slate-950">Dataset attribution</h3>
            <SelectedItemList
              emptyMessage="No creators yet"
              getLabel={(creator) => creator.name}
              getSubtitle={(creator) => `${creator.creatorType} · ${datasetCreatorRoleLabel(creator.role)}`}
              items={datasetDraft.creators}
              onEdit={onEditDatasetCreator}
              onRemove={onRemoveDatasetCreator}
            />
            <CreatorEditor
              actionLabel={datasetCreatorActionLabel}
              draft={datasetCreatorDraft}
              isEditing={isEditingDatasetCreator}
              nameInputName="dataset-creator-name"
              onAdd={onAddDatasetCreator}
              onChange={onDatasetCreatorDraftChange}
              datasetRole={datasetCreatorDraft.role ?? 'creator'}
              onDatasetRoleChange={onDatasetRoleChange}
            />
          </div>
        ) : null}
      </div>
    </MetadataSection>
  )
}

// Step 3, within this step the user toggles between datasets from Step 2 (it does not occur "for each" step 2 dataset)
export function DatasetDetailsStep({
  datasetCreatorActionLabel,
  datasetCreatorDraft,
  datasets,
  datasetManualField,
  hideOverview = false,
  onReplaceSource,
  onRegenerateSource,
  onDatasetSourceUpload,
  isEditingDatasetCreator,
  onAddDatasetCreator,
  onAddManualField,
  onDatasetCreatorDraftChange,
  onDatasetRoleChange,
  onDatasetChange,
  onEditDatasetCreator,
  onDistributionChange,
  onFieldChange,
  onManualFieldChange,
  onRemoveDataset,
  onRemoveDatasetCreator,
  onRemoveField,
  onRecordSetNameChange,
  onSelectDataset,
  selectedDataset,
  selectedDatasetId,
}: DatasetDetailsStepProps) {
  return (
    <MetadataSection
      description="Select a dataset, confirm distribution metadata, and adjust detected fields before the adapter Croissant export."
      step={3}
      title="Dataset details"
    >
      <div className="mt-7 grid gap-6">
        {hideOverview ? null : (
          <DatasetOverviewTable
            datasets={datasets}
            onEdit={onSelectDataset}
            onRemove={onRemoveDataset}
            selectedDatasetId={selectedDatasetId}
          />
        )}
        {selectedDataset ? (
          <div className="grid min-w-0 gap-6">
            {selectedDataset.mode === 'upload' ? (
              <p className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm leading-6 text-slate-700">
                Showing metadata from {selectedDataset.uploadedFileName || 'the uploaded Croissant file'}.
                Only fields you explicitly edit are changed; unrepresented Croissant properties remain untouched.
              </p>
            ) : null}
            {selectedDataset.mode === 'generate' && selectedDataset.uploadedDocument
              && hasCollapsedPreviewColumns(selectedDataset, selectedDataset.uploadedDocument) ? (
                <p role="alert" className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">The saved metadata has one combined field, but the file preview has multiple columns. Restart the backend, then regenerate this dataset from its source.</p>
              ) : null}
            {selectedDataset.mode === 'generate' && (hideOverview && onDatasetSourceUpload ? (
              <div className="grid gap-2 rounded-xl border border-slate-200 bg-white p-4">
                <DatasetSourceInput selection={selectedDataset.sourceSelection} onChange={onDatasetSourceUpload} />
                <p className="text-sm text-slate-600">Regeneration replaces the detected fields. The previous result remains available if you cancel or generation fails.</p>
                {selectedDataset.sourceSelection && onRegenerateSource ? (
                  <button className="w-fit rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold disabled:opacity-50" disabled={selectedDataset.sourceNeedsRegeneration} onClick={onRegenerateSource} type="button">
                    {selectedDataset.sourceNeedsRegeneration ? 'Regeneration requested' : 'Regenerate from selected source'}
                  </button>
                ) : null}
              </div>
            ) : onReplaceSource ? (
              <button className="w-fit rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold" onClick={() => onReplaceSource(selectedDataset.id)} type="button">Replace or regenerate source</button>
            ) : null)}
            <DatasetDetailsEditor
              dataset={selectedDataset}
              datasetManualField={datasetManualField}
              licenseOptions={licenseOptions}
              onAddManualField={onAddManualField}
              onChange={onDatasetChange}
              onFieldChange={onFieldChange}
              onDistributionChange={onDistributionChange}
              onManualFieldChange={onManualFieldChange}
              onRemoveField={onRemoveField}
              onRecordSetNameChange={onRecordSetNameChange}
            />
            <div className="grid gap-4 rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-xl font-bold text-slate-950">Dataset attribution</h3>
              <SelectedItemList
                emptyMessage="No creators yet"
                getLabel={(creator) => creator.name}
                getSubtitle={(creator) => `${creator.creatorType} · ${datasetCreatorRoleLabel(creator.role)}`}
                items={selectedDataset.creators}
                onEdit={onEditDatasetCreator}
                onRemove={onRemoveDatasetCreator}
              />
              <CreatorEditor
                actionLabel={datasetCreatorActionLabel}
                draft={datasetCreatorDraft}
                isEditing={isEditingDatasetCreator}
                nameInputName="dataset-details-creator-name"
                onAdd={onAddDatasetCreator}
                onChange={onDatasetCreatorDraftChange}
                datasetRole={datasetCreatorDraft.role ?? 'creator'}
                onDatasetRoleChange={onDatasetRoleChange}
              />
            </div>
          </div>
        ) : null}
      </div>
    </MetadataSection>
  )
}


// CSS / pure-fucntion wrapper for the white form blocks that are repeated in the UI/form.
function MetadataSection({ children, description, step, title }: MetadataSectionProps) {
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-7 shadow-sm md:p-8">
      <div className="flex items-start gap-4">
        <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-slate-950 text-sm font-bold text-white">
          {step}
        </span>
        <div>
          <h2 className="text-2xl font-bold text-slate-950">{title}</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            {description}
          </p>
        </div>
      </div>
      {children}
    </section>
  )
}

// For selects like License select.
function SelectedItemList<TItem extends { id: string }>({
  emptyMessage,
  getLabel,
  getSubtitle,
  items,
  onEdit,
  onRemove,
}: SelectedItemListProps<TItem>) {
  if (!items.length) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        {emptyMessage}
      </p>
    )
  }

  return (
    <ul className="grid gap-3">
      {items.map((item) => {
        const label = getLabel(item)

        return (
          <li
            className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm"
            key={item.id}
          >
            <span>
              <span className="block font-semibold text-slate-950">{label}</span>
              <span className="mt-1 block text-slate-500">{getSubtitle(item)}</span>
            </span>
            <span className="flex gap-2">
              {onEdit ? (
                <button
                  aria-label={`Edit ${label}`}
                  className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:border-blue-400 hover:bg-blue-50 hover:shadow-sm"
                  onClick={() => onEdit(item.id)}
                  title={`Edit ${label}`}
                  type="button"
                >
                  <PencilSquareIcon className="h-4 w-4" aria-hidden="true" />
                  Edit
                </button>
              ) : null}
              <RemoveItemButton label={label} onClick={() => onRemove(item.id)} />
            </span>
          </li>
        )
      })}
    </ul>
  )
}


function DatasetOverviewTable({
  datasets,
  emptyMessage,
  onEdit,
  onRemove,
  selectedDatasetId,
}: Readonly<{
  datasets: DatasetDraft[]
  emptyMessage?: string
  onEdit?: (id: string) => void
  onRemove: (id: string) => void
  selectedDatasetId?: string | null
}>) {
  if (!datasets.length) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-3 text-sm text-slate-600">
        {emptyMessage ?? 'No datasets yet'}
      </p>
    )
  }

  return (
    <div className="min-w-0 overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full min-w-[48rem] table-fixed divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-500">
          <tr>
            <th className="w-[35%] px-4 py-3">Dataset</th>
            <th className="px-4 py-3">Description</th>
            <th className="w-32 px-4 py-3 text-center">Source</th>
            <th className="w-40 px-4 py-3 text-right">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {datasets.map((dataset) => {
            const label = datasetLabel(dataset)
            let rowClass = 'bg-white'
            if (dataset.id === selectedDatasetId) {
              rowClass = 'bg-blue-50'
            }
            return (
              <tr className={rowClass} key={dataset.id}>
                <td className="px-4 py-3 font-semibold leading-6 text-slate-950" title={label}>
                  <span className="block whitespace-normal [overflow-wrap:anywhere]">{label}</span>
                </td>
                <td className="max-w-xs px-4 py-3 text-slate-700" title={dataset.description || 'No description yet'}>
                  <span className="block truncate">{dataset.description || 'No description yet'}</span>
                </td>
                <td className="px-4 py-3 text-center text-slate-700">
                  <span className="inline-flex justify-center rounded-full bg-blue-50 px-3 py-1 text-center text-xs font-semibold text-blue-700">
                    {dataset.mode === 'upload' ? 'Croissant file' : 'Sample file'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <span className="flex justify-end gap-2">
                    {onEdit ? (
                      <button
                        aria-label={`Edit ${label}`}
                        className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-lg border border-blue-200 px-3 text-sm font-semibold text-blue-700 hover:border-blue-400 hover:bg-blue-50 hover:shadow-sm"
                        onClick={() => onEdit(dataset.id)}
                        title={`Edit ${label}`}
                        type="button"
                      >
                        <PencilSquareIcon className="h-4 w-4" aria-hidden="true" />
                        Edit
                      </button>
                    ) : null}
                    <RemoveItemButton
                      label={label}
                      onClick={() => onRemove(dataset.id)}
                    />
                  </span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function RemoveItemButton({ label, onClick }: RemoveItemButtonProps) {
  return (
    <button
      aria-label={`Remove ${label}`}
      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 hover:shadow-sm"
      onClick={onClick}
      title={`Remove ${label}`}
      type="button"
    >
      <TrashIcon className="h-4 w-4" aria-hidden="true" />
    </button>
  )
}

function datasetLabel(dataset: DatasetDraft) {
  return dataset.name || dataset.uploadedFileName || dataset.input || 'Untitled dataset'
}
