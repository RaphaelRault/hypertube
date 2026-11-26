import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { config } from './config.js';

// Every query in the project goes through parameterized statements ($1, $2...):
// user input is never concatenated into SQL.
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 15 });

pool.on('error', (err) => console.error('[db] idle client error', err.message));

export async function query(text, params = []) {
	return pool.query(text, params);
}

export async function one(text, params = []) {
	const { rows } = await pool.query(text, params);
	return rows[0] || null;
}

export async function migrate() {
	const dir = path.dirname(fileURLToPath(import.meta.url));
	const sql = await fs.readFile(path.join(dir, 'schema.sql'), 'utf8');
	for (let attempt = 1; ; attempt++) {
		try {
			await pool.query(sql);
			return;
		} catch (err) {
			if (err.code === '28P01') {
				console.error('[db] WRONG DATABASE PASSWORD: the database was created with another POSTGRES_PASSWORD '
					+ '(make was run before the team\'s .env was copied). Fix: make clean && make (resets the local database).');
			}
			if (attempt >= 20) throw err;
			console.log(`[db] waiting for database (${err.message})`);
			await new Promise((r) => setTimeout(r, 1500));
		}
	}
}
