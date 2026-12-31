/**
 * Everything the page may ask of the database engine.
 * uid: how the handler takes the connection ('field' of its argument, the whole 'value', or 'none').
 * write: changes data or structure. ask: always confirmed. files: arguments that name a file.
 */
const channels = new Map()
const add = (options, names) => {
  for (const name of names.trim().split(/\s+/)) channels.set(name, { uid: 'field', ...options })
}
add(
  { uid: 'value' },
  `get-databases get-attached-databases get-extensions get-collations get-variables get-default-collation
  get-engines get-version get-processes get-users get-users-management-info get-users-list`
)
add(
  {},
  `get-structure get-schema-collation get-schema-diagram use-schema explain-query raw-query kill-tab-query
  is-tab-in-transaction rollback-tab destroy-connection-to-commit get-table-columns get-table-data
  get-table-count get-table-options get-table-transactions get-table-indexes get-table-checks get-table-ddl
  get-key-usage get-foreign-list preview-table-rows-update generate-table-fake-rows get-rows-query
  get-data-summary get-view-informations get-materialized-view-informations get-trigger-informations
  get-routine-informations get-function-informations get-scheduler-informations get-sequence-informations
  get-user-type-informations get-user-details compare-schemas preview-copy`
)
add(
  { write: true },
  `create-schema update-schema commit-tab update-table-rows insert-table-fake-rows create-table alter-table
  duplicate-table create-view alter-view create-materialized-view alter-materialized-view create-trigger
  alter-trigger toggle-trigger create-routine alter-routine create-function alter-function
  create-trigger-function alter-trigger-function create-scheduler alter-scheduler toggle-scheduler
  create-sequence alter-sequence create-user-type alter-user-type create-user alter-user detach-database
  load-extension`
)
add(
  { write: true, ask: true },
  `delete-schema delete-table-rows truncate-table drop-table drop-view drop-materialized-view drop-trigger
  drop-routine drop-function drop-scheduler drop-sequence drop-user-type drop-user kill-process`
)
add({ uid: 'target' }, 'write-migration check-rows')
add({ write: true, files: ['newFile.databasePath'] }, 'copy-schema')
add({ write: true, files: ['file'] }, 'attach-database create-table-from-file')
add({ write: true, ask: true, files: ['file'] }, 'import-sql')
add({ write: true, files: ['file.file'] }, 'import-table-file create-table-from-import')
add(
  { files: ['file'] },
  'export-rows export-parquet read-script-schemas get-data-file-query preview-data-file'
)
add({ files: ['outputFile'] }, 'export')
add({ uid: 'none', files: ['file'] }, 'measure-import-file preview-import-file')
add({ uid: 'none' }, 'get-tasks cancel-task clear-tasks cancel-preview-copy cancel-compare-schemas')
module.exports = { channels }
