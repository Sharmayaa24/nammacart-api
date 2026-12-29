// Creates the "nammacart" database if it does not exist (uses DATABASE_URL from .env)
import 'dotenv/config';
import pg from 'pg';

const url = new URL(process.env.DATABASE_URL);
const dbName = url.pathname.replace('/', '');
url.pathname = '/postgres';
url.search = '';

const client = new pg.Client({ connectionString: url.toString() });
await client.connect();
const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
if (rowCount === 0) {
  await client.query(`CREATE DATABASE "${dbName}"`);
  console.log(`✔ Database "${dbName}" created`);
} else {
  console.log(`• Database "${dbName}" already exists`);
}
await client.end();
