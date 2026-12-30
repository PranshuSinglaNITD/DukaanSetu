import 'dotenv/config';
import pkg from '@prisma/client';
import pg from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

const { PrismaClient } = pkg;
const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing in environment variables.');
}

const isLocalDb =
  process.env.DATABASE_URL.includes('localhost') ||
  process.env.DATABASE_URL.includes('127.0.0.1');

// Keep idleTimeoutMillis short for Neon scale-to-zero and connectionTimeoutMillis
// generous enough to survive a Neon cold start.
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 20_000,
  connectionTimeoutMillis: 15_000,
  ssl: isLocalDb ? false : { rejectUnauthorized: false },
});

// Prevents idle socket drops from Neon from crashing the Node process
pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL idle client error:', err.message);
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });

export { pool };
export default prisma;