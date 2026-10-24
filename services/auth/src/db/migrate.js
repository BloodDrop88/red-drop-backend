import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, withTransaction } from '../config/db.js';

// Every table this service owns lives in this Postgres schema.
const SCHEMA = 'identity';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

async function migrate() {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ${SCHEMA}.schema_migrations (
            filename TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
    `);

    const { rows } = await pool.query(`SELECT filename FROM ${SCHEMA}.schema_migrations`);
    const applied = new Set(rows.map((row) => row.filename));

    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();

    for (const file of files) {
        if (applied.has(file)) continue;
        const sql = await readFile(path.join(migrationsDir, file), 'utf8');
        await withTransaction(async (client) => {
            await client.query(sql);
            await client.query(`INSERT INTO ${SCHEMA}.schema_migrations (filename) VALUES ($1)`, [file]);
        });
        console.log(`Applied ${file}`);
    }

    console.log(`Migrations up to date (${SCHEMA}).`);
}

try {
    await migrate();
} catch (err) {
    console.error('Migration failed:', err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
