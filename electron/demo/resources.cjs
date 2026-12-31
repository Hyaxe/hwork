const { DatabaseSync } = require('node:sqlite')
const { startDemoServer } = require('./ssh.cjs')
const { startDemoFtp } = require('./ftp.cjs')
const { startDemoDesktop } = require('./desktop.cjs')
function seed(file, offset) {
  const db = new DatabaseSync(file)
  try {
    db.exec(`BEGIN;
 CREATE TABLE customers(id INTEGER PRIMARY KEY,name TEXT NOT NULL,email TEXT UNIQUE,city TEXT,created_at TEXT);
 CREATE TABLE orders(id INTEGER PRIMARY KEY,customer_id INTEGER NOT NULL REFERENCES customers(id),total NUMERIC,status TEXT,created_at TEXT);
 CREATE TABLE deliveries(id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL REFERENCES orders(id),carrier TEXT,tracking TEXT UNIQUE,status TEXT,eta TEXT);
 CREATE TABLE events(id INTEGER PRIMARY KEY,order_id INTEGER NOT NULL REFERENCES orders(id),kind TEXT,created_at TEXT);
 CREATE INDEX orders_customer ON orders(customer_id);
 CREATE INDEX deliveries_order ON deliveries(order_id);
 CREATE INDEX events_order ON events(order_id,created_at);
 CREATE VIEW open_orders AS SELECT o.id,c.name,o.total,o.status,d.eta FROM orders o JOIN customers c ON c.id=o.customer_id LEFT JOIN deliveries d ON d.order_id=o.id WHERE o.status IN ('paid','shipped');
 `)
    const customer = db.prepare('INSERT INTO customers VALUES (?,?,?,?,?)')
    const order = db.prepare('INSERT INTO orders VALUES (?,?,?,?,?)')
    const delivery = db.prepare('INSERT INTO deliveries VALUES (?,?,?,?,?,?)')
    const event = db.prepare('INSERT INTO events(order_id,kind,created_at) VALUES (?,?,?)')
    const date = (minutes) => new Date(Date.UTC(2026, 11, 30) - minutes * 60000).toISOString()
    for (let i = 1; i <= 600; i++) {
      const name =
        ['Sam', 'Ana', 'Teo', 'Kim', 'Alex', 'Noah', 'Eva', 'Remy'][i % 8] +
        ' ' +
        ['Rivera', 'Stone', 'Chen', 'Reed', 'Lee', 'Park', 'Silva'][i % 7]
      customer.run(
        i,
        name,
        'shopper' + i + '@example.invalid',
        ['Seattle', 'Portland', 'Denver', 'Austin', 'Boston'][i % 5],
        date(200000 + i * 67)
      )
    }
    for (let i = 1; i <= 4000 + offset; i++) {
      const age = (4001 + offset - i) * 28
      const status =
        i % 17 === 0
          ? 'cancelled'
          : age < 500
            ? 'paid'
            : age < 5000 || i % 29 === 0
              ? 'shipped'
              : 'delivered'
      order.run(
        i,
        ((i * 37 + offset) % 600) + 1,
        (1500 + ((i * 3277 + offset) % 46000)) / 100,
        status,
        date(age)
      )
      event.run(i, 'created', date(age))
      event.run(i, status === 'cancelled' ? 'cancelled' : 'paid', date(age - 4))
      if (status === 'delivered' || status === 'shipped') {
        delivery.run(
          i,
          i,
          ['Atlas', 'Nimbus', 'Parcel Bay'][i % 3],
          'ORB-' + (90000 + i),
          status === 'delivered' ? 'delivered' : i % 29 === 0 ? 'delayed' : 'in transit',
          date(age - 5700)
        )
        event.run(i, 'shipped', date(age - 480))
        if (status === 'delivered') event.run(i, 'delivered', date(age - 4600))
      }
    }
    db.exec('COMMIT')
  } finally {
    db.close()
  }
}
async function seedResources({ root, servers, databases }) {
  const fs = require('node:fs'),
    path = require('node:path')
  const marker = path.join(root, 'demo-resources.json')
  const previous = fs.existsSync(marker) ? JSON.parse(fs.readFileSync(marker, 'utf8')) : {}
  const running = [await startDemoServer()]
  const [demo] = running
  const close = () => Promise.all(running.map((service) => service.close()))
  try {
    const server = await servers.seed(
      {
        name: 'Orbit Edge',
        host: demo.host,
        port: demo.port,
        username: demo.username,
        auth: 'password',
        environment: 'dev',
        folder: 'Orbit',
        tags: ['demo', 'commerce']
      },
      demo.password,
      demo.fingerprint,
      previous.server
    )
    await servers('connect', { id: server.id })
    const others = []
    async function other(fields, service) {
      const { host, port, username, password, fingerprint = null } = service
      const row = await servers.seed(
        { host, port, username, auth: 'password', folder: 'Orbit', ...fields },
        password,
        fingerprint,
        previous.others?.[others.length]
      )
      others.push(row.id)
    }
    await other({ name: 'Orbit Backups', protocol: 'sftp', environment: 'none' }, demo)
    running.push(await startDemoFtp())
    await other(
      { name: 'Orbit Media', protocol: 'ftp', security: 'none', environment: 'staging' },
      running.at(-1)
    )
    running.push(await startDemoDesktop())
    await other({ name: 'Orbit Desktop', protocol: 'rdp', environment: 'dev' }, running.at(-1))
    const profiles = []
    for (const [name, offset] of [
      ['Orbit Commerce', 0],
      ['Orbit Fulfillment', 337]
    ]) {
      const existing = (await databases('list')).find(
        (p) => p.id === previous.databases?.[profiles.length]
      )
      if (existing) {
        profiles.push(existing)
        continue
      }
      const profile = await databases('add', {
        name,
        engine: 'sqlite',
        scratch: true,
        agentRead: true,
        folder: 'Orbit',
        environment: offset ? 'staging' : 'dev'
      })
      seed(profile.file, offset)
      const id = profile.id
      await databases('schema', { id })
      for (const [title, sql, folder, favorite] of [
        [
          'Delayed deliveries',
          "SELECT d.tracking, d.carrier, c.name, o.total, d.eta FROM deliveries d JOIN orders o ON o.id=d.order_id JOIN customers c ON c.id=o.customer_id WHERE d.status='delayed' ORDER BY d.eta",
          'Operations',
          true
        ],
        [
          'Sales by city',
          "SELECT c.city, count(*) AS orders, round(sum(o.total),2) AS revenue FROM orders o JOIN customers c ON c.id=o.customer_id WHERE o.status <> 'cancelled' GROUP BY c.city ORDER BY revenue DESC",
          'Sales',
          true
        ],
        [
          'Order timeline',
          'SELECT kind, created_at FROM events WHERE order_id=:order_id ORDER BY created_at',
          'Operations',
          false
        ],
        [
          'Top customers',
          'SELECT c.id,c.name,count(*) AS orders, round(sum(o.total),2) AS spent FROM customers c JOIN orders o ON o.customer_id=c.id GROUP BY c.id ORDER BY spent DESC LIMIT 25',
          'Sales',
          false
        ]
      ])
        await databases('save', {
          id,
          title,
          sql,
          folder,
          favorite,
          tags: ['commerce', folder.toLowerCase()]
        })
      profiles.push(profile)
    }
    const file = path.join(root, 'workspace.sqlite')
    if (!previous.server && fs.existsSync(file)) {
      const db = new DatabaseSync(file)
      try {
        const link = db.prepare(
          'INSERT OR IGNORE INTO linked(folder,key) SELECT folder,? FROM projects WHERE folder=?'
        )
        for (const name of ['Parcel API', 'Orbit Console']) {
          const folder = path.join(root, name)
          link.run('servers:' + server.id, folder)
          for (const profile of profiles) link.run('databases:' + profile.id, folder)
        }
      } finally {
        db.close()
      }
    }
    fs.writeFileSync(
      marker,
      JSON.stringify({ server: server.id, others, databases: profiles.map((p) => p.id) })
    )
    return {
      server: (await servers('list')).find((row) => row.id === server.id),
      databases: profiles,
      close
    }
  } catch (error) {
    await close()
    throw error
  }
}
module.exports = { seedResources, startDemoServer }
