const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { PGlite } = require('@electric-sql/pglite');
const { PGLiteSocketServer } = require('@electric-sql/pglite-socket');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('../dist/generated/prisma/client');

async function database(t, beforeMigration) {
  const db = new PGlite();
  const host = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const server = new PGLiteSocketServer({ db, path: path.join(host, '.s.PGSQL.5432') });
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ host, port: 5432, database: 'postgres', user: 'postgres', max: 1 }),
  });
  t.after(async () => {
    await prisma.$disconnect();
    await server.stop();
    await db.close();
    fs.rmdirSync(host);
  });
  const dir = path.join(__dirname, '../prisma/migrations');
  for (const name of fs.readdirSync(dir).sort()) {
    if (!/^\d/.test(name)) continue;
    await beforeMigration?.(db, name);
    await db.exec(fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8'));
  }
  await server.start();
  return prisma;
}

module.exports = { database };
