# Databases

Call databases(action, payload). All actions except list, pick, search and add take id (connection ID). Successful mutations return true unless noted.

- list {} returns Profile[]. Profile = {id,name,engine:'sqlite'|'postgres'|'mysql'|'mssql',environment:'none'|'production'|'staging'|'dev',folder:string,history:boolean,agentRead:boolean,unlocked:boolean,session:string|null,file?,scratch?,host?,port?,user?,database?,serverId?}. Use mysql for MariaDB. serverId selects a saved SSH server.
- pick {} returns SQLite path or null. add {name,engine,environment?,folder?,history?,agentRead?,file? or scratch:true for SQLite,host?,port?,user?,database?,serverId?} and edit {id,...changed fields} return Profile. test, cancel, lock, unlock, delete {id}. Pass request with an action and the same request to cancel to stop only that one. cancel returns false when it is not running. Profiles include endpoint, which changes when the connection leads to another database. apply accepts it and refuses a mismatch. For an unsaved test pass {engine,host,port,user,database,serverId?} or {engine:"sqlite",file} from pick. Success returns true. add, edit and test also take credential {secret,remember}. An empty secret is a valid password. Without it, source names the connection a form started from, and its saved password is used while engine, address, database, user, server and sign-in method are unchanged. Otherwise hwork asks. A test never remembers a password. Lock forgets it.
- run {id,sql,write?:boolean,params?:Record<string,scalar>,page?:number,pageSize?:number,sort?:{column:number,desc?:boolean},history?:boolean} returns Result = {columns:string[],types:string[],rows:scalar[][],affected:number,truncated:boolean,elapsed:number,total:number}. Zero-based page and column. Default bounded window 1000 rows. Sorting and paging apply within that window. Use ORDER BY and SQL pagination for larger sets. read {id,sql} is the legacy opted-in review path.
- schema {id} returns Result with extra tables:[{name,schema:string,kind:'table'|'view',columns:[{name,type,primary:boolean,nullable:boolean,default:string|null}],indexes:[{name,columns:string[],unique:boolean}],foreignKeys:[{column,table,to,schema}],rows:number|null}]. ddl {id,table,schema?} returns SQL string. insert/update/deleteRow {id,table,schema?,values?:object,key?:object} return Result. Supply all primary key fields in key for update/deleteRow, changed fields in values for insert/update.
- export {id,format:'csv'|'json',columns:string[],rows:scalar[][]} uses save picker, returns false on cancel.
- library {id} returns [{id,title:string|null,sql,time,folder,tags:string[],favorite:boolean}], null title for history. save {id,title,sql,folder?,tags?,favorite?,key?} returns query ID. Use :name placeholders and pass params at run time. forget {id,key}, history {id,enabled}, clearHistory {id}. Successful manual reads retained by default (100 per profile). Saved SQL and history are plaintext. Avoid sensitive literals.
- search {text} returns ranked [{id:connectionId,kind:'connection'|'saved'|'history'|'table'|'column',title,sql?,key?,table?,schema?,column?}] across connection names, the library and last refreshed schemas. No database push required.

Errors include detail.position or detail.line when available, relative to the submitted SQL. SQLite locations are best-effort because Node does not expose a native SQLite error offset.

Read mode classifies a single statement and uses read-only connections or transactions. SQL Server rolls back reads. Functions and views may have side effects. Use least-privilege accounts. Production writes, DROP, TRUNCATE and unfiltered updates/deletes require confirmation. Cancellation cannot guarantee rollback. Project links never grant permission.

## Engine session

The interface works through a session of the database engine. Its drivers and most of its logic are those of [Antares SQL](../vendor/antares/README.md) and run in one child process, started on first use and stopped a minute after the last session closes. The page never holds a password.

- connect {id} opens a session and returns {structure, version, notes}. disconnect {id} closes it. Profile.state is closed, connecting or open. The push database-session {id,state,error?} announces changes.
- engine {id,channel,args} runs one of the actions in `electron/databases/channels.cjs`, which is the allow list. The runtime adds the connection to the arguments, opens the session when needed and keeps its SSH tunnel. Other connections are named with targetUid. raw-query returns {results,error,script,openTransaction} instead of rejecting on a SQL error.
- Dates, bytes, bigints, sets and non-finite numbers travel as {$date}, {$bytes}, {$bigint}, {$set} and {$number}. `src/lib/databases/engine.ts` and `electron/databases/values.cjs` convert them.
- browse {title,extensions?,save?,name?} opens a file dialog. Every path in an engine action must come from it. create {engine} asks for a new SQLite or DuckDB file and returns its path.
- log {id} returns the last 300 statements and errors of a session: [{level,text,time}]. database-log {id} announces new ones. Exports, imports and copies push database-task {task} and database-task-removed {id}.
- Dropping, truncating, deleting rows, stopping a process, importing SQL, and UPDATE or DELETE without WHERE always ask first. In production every change asks. A read-only connection refuses changes.

Profiles also accept duckdb, mariadb and firebird as engine, and ssl, untrusted, ca, cert, key, ciphers, schema, readonly, singleConnection, tableSize, authType, domain, tenantId, connString, attached and extensions. Encryption is on unless ssl is false. With connString the whole PostgreSQL connection string is the secret, typed in place of the password. Behind an SSH tunnel the certificate of MySQL and MariaDB is checked against its authority but not its name.

The run, read, schema and row actions above belong to the isolated runner that chats use. It has its own limits and does not open DuckDB, Firebird, connection strings, Windows or Entra sign-in.

## Using the Databases area

The sidebar lists connections by folder. Expand one for its saved queries, history, tables, views and columns. The search field (Alt+S) covers all of them. Right-click any row for its actions.

Queries and tables open as tabs. Tabs, SQL, parameters, filters and unsaved edits and deletions return after a reload. New rows that were not saved are lost, and results have to be run again. This state is kept as plain text in the browser storage of the app.

- **Query**: Ctrl+Enter runs the selection or the statement at the cursor, Ctrl+Shift+Enter runs all, Ctrl+. cancels where the engine allows it. **Auto commit** switches to manual commits, with Commit and Roll back while a transaction is open. Fields for `:name` values appear under the editor. The options menu explains a query and sets the row limit. Ctrl+S saves, Shift+Alt+F formats.
- **Results**: copy, chart, summarize, or export every row as CSV, TSV, JSON, SQL, Markdown, PHP or Parquet. A single-table result with its key can be edited. **Send to chat** (Alt+C) adds the query and a bounded set of rows to the current message without sending it.
- **Table**: Data, Structure and DDL. Ctrl+F filters, a click on a header sorts, the arrow in a foreign key cell opens the referenced row. Changes wait until they are saved with Ctrl+S. Mixed kinds of change commit separately.
- **Objects**: right-click a schema or a folder to create a table, view, trigger, function or other object the engine supports. **Edit table** opens the designer for columns, indexes, foreign keys and options. Nothing changes until **Save**.
- **Tools**: a schema offers diagram, compare, export, import and copy. A table adds file import and fake rows. A server adds users, processes and variables. Long jobs appear in **Tasks**, and **SQL log** lists every statement of a session.
- **Connections**: new connections can be tested before saving. The password is a field of the form, with a switch to remember it. An existing connection shows the field empty, and leaving it empty keeps the saved password. Pasting a connection URL in Host fills the form, password included.

## Execution and credentials

Set agentRead to allow separately approved chat reads. Unlock a network connection before granting it. When no password is saved, hwork asks for it in a dialog. Choosing **Remember on this computer** stores DPAPI ciphertext for the current Windows user. Lock and endpoint changes remove the saved credential. SQL text, schema snapshots, library metadata and SQLite data stay in plaintext in the application profile.

SQLite verifies file identity and uses read-only, query-only connections for reads. A manual SQLite reader can be reused for 15 idle seconds. Writes, agent calls and network requests use isolated helpers. An SSH route opens a dedicated loopback listener and closes it on completion. The original database hostname is retained for TLS verification. PostgreSQL and MySQL/MariaDB use read-only transactions. SQL Server uses statement checks and rollback. The classifier rejects stacked statements, executable comments, writing CTEs and selected unsafe functions. It cannot prevent external effects in server-defined functions.

Manual queries have a 22-second helper deadline, 1,000 rows and a 2 MB formatting budget. Chat queries have 12 seconds, 100 rows and a 64 KB formatting budget before MCP truncation. Drivers can buffer more data internally. Use explicit SQL limits. Read schema before using the row actions. SQLite and MySQL use native definitions. PostgreSQL and SQL Server table DDL is a reconstructed outline, which can omit constraints, index details and dialect-specific options. Check the catalog before using it as migration SQL. SQLite counts up to 100 tables, network counts are estimates. Search uses an in-memory index refreshed when local catalog data changes.

The two demo SQLite files contain fictional commerce data. Try **Sales by city**, **Delayed deliveries** and **Order timeline** with order_id 303. Network drivers are implemented but have no live-service verification.
