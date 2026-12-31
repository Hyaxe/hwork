const { quote } = require('./query.cjs')

const catalog = {
  sqlite: [
    "SELECT '',s.name,s.type,p.name,p.type,p.pk,NULL,CASE WHEN p.cid=0 THEN s.sql END,p.[notnull],p.dflt_value FROM sqlite_schema s JOIN pragma_table_info(s.name) p WHERE s.type IN ('table','view') AND s.name NOT LIKE 'sqlite_%' ORDER BY s.name,p.cid LIMIT 3001",
    "SELECT '',s.name,i.name,c.name,i.[unique] FROM sqlite_schema s JOIN pragma_index_list(s.name) i JOIN pragma_index_info(i.name) c WHERE s.type='table' ORDER BY s.name,i.name,c.seqno LIMIT 3000",
    "SELECT '',s.name,f.[from],f.[table],f.[to],'' FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) f WHERE s.type='table' LIMIT 3000"
  ],
  mysql: [
    `SELECT '',c.TABLE_NAME,IF(t.TABLE_TYPE='VIEW','view','table'),c.COLUMN_NAME,c.COLUMN_TYPE,c.COLUMN_KEY='PRI',t.TABLE_ROWS,NULL,c.IS_NULLABLE='NO',c.COLUMN_DEFAULT FROM information_schema.columns c JOIN information_schema.tables t USING(TABLE_SCHEMA,TABLE_NAME) WHERE c.TABLE_SCHEMA=DATABASE() ORDER BY c.TABLE_NAME,c.ORDINAL_POSITION LIMIT 3001`,
    "SELECT '',TABLE_NAME,INDEX_NAME,COLUMN_NAME,1-NON_UNIQUE FROM information_schema.statistics WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME,INDEX_NAME,SEQ_IN_INDEX LIMIT 3000",
    "SELECT '',TABLE_NAME,COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,REFERENCED_TABLE_SCHEMA FROM information_schema.key_column_usage WHERE TABLE_SCHEMA=DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL LIMIT 3000"
  ],
  postgres: [
    `SELECT n.nspname,t.relname,CASE WHEN t.relkind IN ('v','m') THEN 'view' ELSE 'table' END,a.attname,format_type(a.atttypid,a.atttypmod),EXISTS(SELECT FROM pg_index i WHERE i.indrelid=t.oid AND i.indisprimary AND a.attnum=ANY(i.indkey)),nullif(t.reltuples::bigint,-1),CASE WHEN a.attnum=1 AND t.relkind IN ('v','m') THEN pg_get_viewdef(t.oid,true) END,a.attnotnull,pg_get_expr(d.adbin,d.adrelid)
 FROM pg_class t JOIN pg_namespace n ON t.relnamespace=n.oid JOIN pg_attribute a ON a.attrelid=t.oid LEFT JOIN pg_attrdef d ON d.adrelid=t.oid AND d.adnum=a.attnum WHERE t.relkind IN ('r','v','m','p') AND n.nspname NOT IN ('information_schema','pg_catalog') AND a.attnum>0 AND NOT a.attisdropped AND has_table_privilege(t.oid,'SELECT') ORDER BY 1,2,a.attnum LIMIT 3001`,
    "SELECT n.nspname,t.relname,i.relname,pg_get_indexdef(i.oid,k.pos,true),x.indisunique FROM pg_index x JOIN pg_class t ON t.oid=x.indrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class i ON i.oid=x.indexrelid CROSS JOIN LATERAL generate_series(1,x.indnkeyatts) k(pos) WHERE n.nspname NOT IN ('information_schema','pg_catalog') ORDER BY 1,2,3,k.pos LIMIT 3000",
    `SELECT n.nspname,t.relname,a.attname,r.relname,b.attname,(SELECT nspname FROM pg_namespace WHERE oid=r.relnamespace) FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_class r ON r.oid=c.confrelid CROSS JOIN LATERAL unnest(c.conkey,c.confkey) k(src,dst) JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=k.src JOIN pg_attribute b ON b.attrelid=r.oid AND b.attnum=k.dst WHERE c.contype='f' LIMIT 3000`
  ],
  mssql: [
    `SELECT TOP (3001) SCHEMA_NAME(t.schema_id),t.name,CASE WHEN t.type='V' THEN 'view' ELSE 'table' END,c.name,TYPE_NAME(c.user_type_id)+CASE WHEN TYPE_NAME(c.user_type_id) IN ('nvarchar','nchar','char','varchar','binary','varbinary') THEN '('+CASE WHEN c.max_length=-1 THEN 'max' ELSE CONVERT(varchar,CASE WHEN TYPE_NAME(c.user_type_id) IN ('nvarchar','nchar') THEN c.max_length/2 ELSE c.max_length END) END+')' WHEN TYPE_NAME(c.user_type_id) IN ('decimal','numeric') THEN '('+CONVERT(varchar,c.precision)+','+CONVERT(varchar,c.scale)+')' ELSE '' END,CASE WHEN EXISTS(SELECT 1 FROM sys.indexes i JOIN sys.index_columns k ON k.object_id=i.object_id AND i.index_id=k.index_id WHERE i.object_id=t.object_id AND i.is_primary_key=1 AND k.column_id=c.column_id) THEN 1 ELSE 0 END,(SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id=t.object_id AND p.index_id<2),CASE WHEN c.column_id=1 AND t.type='V' THEN OBJECT_DEFINITION(t.object_id) END,1-c.is_nullable,OBJECT_DEFINITION(c.default_object_id)
 FROM sys.objects t JOIN sys.columns c ON t.object_id=c.object_id WHERE t.type IN ('U','V') ORDER BY 1,2,c.column_id`,
    'SELECT TOP (3000) OBJECT_SCHEMA_NAME(i.object_id),OBJECT_NAME(i.object_id),i.name,COL_NAME(i.object_id,k.column_id),i.is_unique FROM sys.indexes i JOIN sys.index_columns k ON k.object_id=i.object_id AND k.index_id=i.index_id WHERE i.name IS NOT NULL AND k.key_ordinal>0 ORDER BY 1,2,3,k.key_ordinal',
    'SELECT TOP (3000) OBJECT_SCHEMA_NAME(parent_object_id),OBJECT_NAME(parent_object_id),COL_NAME(parent_object_id,parent_column_id),OBJECT_NAME(referenced_object_id),COL_NAME(referenced_object_id,referenced_column_id),OBJECT_SCHEMA_NAME(referenced_object_id) FROM sys.foreign_key_columns'
  ]
}
async function schema(engine, query) {
  const [columns, indexes, links] = catalog[engine]
  const data = await query(columns)
  const tables = new Map(),
    key = (schema, name) => JSON.stringify([schema, name])
  const rows = []
  for (const [
    schema,
    name,
    kind,
    column,
    type,
    pk,
    count,
    ddl,
    required,
    defaultValue
  ] of data.rows.slice(0, 3000)) {
    const id = key(schema, name)
    if (!tables.has(id))
      tables.set(id, {
        name,
        schema,
        kind,
        columns: [],
        indexes: [],
        foreignKeys: [],
        rows: count == null ? null : Number(count),
        ddl
      })
    tables.get(id).columns.push({
      name: column,
      type,
      primary: !!Number(pk),
      nullable: required == null ? undefined : !Number(required) && !Number(pk),
      default: defaultValue
    })
    rows.push(schema ? [schema, name, column, type] : [name, column, type])
  }
  // A cut list may miss key columns, so the last table keeps no editable key.
  const next = data.rows[3000]
  if ((data.truncated || next) && tables.size) {
    const last = [...tables.values()].at(-1)
    if (!next || (next[0] === last.schema && next[1] === last.name)) {
      last.partial = true
      for (const column of last.columns) column.primary = false
    }
  }
  const indexData = await query(indexes),
    linkData = await query(links)
  for (const [ns, name, index, column, unique] of indexData.rows) {
    const table = tables.get(key(ns, name))
    if (!table) continue
    let item = table.indexes.at(-1)
    if (item?.name !== index) {
      item = { name: index, columns: [], unique: !!Number(unique) }
      table.indexes.push(item)
    }
    item.columns.push(column ?? '(expression)')
  }
  for (const [ns, name, column, table, to, schema] of linkData.rows)
    tables.get(key(ns, name))?.foreignKeys.push({
      column,
      table,
      to: to ?? tables.get(key(schema, table))?.columns.find((c) => c.primary)?.name ?? '',
      schema
    })
  if (engine === 'sqlite') {
    for (const t of Array.from(tables.values()).slice(0, 100))
      if (t.kind === 'table')
        t.rows = Number((await query('SELECT count(*) FROM ' + quote(t.name, engine))).rows[0][0])
  }
  const names = ['tbl', 'col', 'kind']
  if (['postgres', 'mssql'].includes(engine)) names.unshift('ns')
  return {
    columns: names,
    types: names.map(() => 'text'),
    rows,
    tables: [...tables.values()],
    truncated: indexData.truncated || linkData.truncated || data.truncated || data.rows.length > 3000,
    affected: 0
  }
}
function definition(engine, t) {
  const q = (n) => quote(n, engine)
  if (t.ddl && engine === 'postgres' && t.kind === 'view')
    return 'CREATE VIEW ' + q(t.schema) + '.' + q(t.name) + ' AS ' + t.ddl
  if (t.ddl) return t.ddl
  if (t.partial) throw Error('This table has more columns than hwork can list.')
  if (t.kind === 'view') throw Error('View definition unavailable.')
  const fields = t.columns.map(
    (c) =>
      '  ' +
      q(c.name) +
      ' ' +
      c.type +
      (c.nullable === false ? ' NOT NULL' : '') +
      (c.default != null ? ' DEFAULT ' + c.default : '')
  )
  const pk = t.columns.filter((c) => c.primary).map((c) => q(c.name))
  if (pk.length) fields.push('  PRIMARY KEY (' + pk.join(', ') + ')')
  for (const f of t.foreignKeys)
    fields.push('  FOREIGN KEY (' + q(f.column) + ') REFERENCES ' + q(f.table) + ' (' + q(f.to) + ')')
  return (
    '-- Reconstructed column and key outline\nCREATE TABLE ' +
    (t.schema ? q(t.schema) + '.' : '') +
    q(t.name) +
    ' (\n' +
    fields.join(',\n') +
    '\n);'
  )
}
module.exports = { schema, definition }
