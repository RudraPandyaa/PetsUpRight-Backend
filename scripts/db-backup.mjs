import { execFileSync } from 'node:child_process';
import { closeSync, linkSync, mkdirSync, mkdtempSync, openSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = fileURLToPath(new URL('../', import.meta.url));
dotenv.config({ path: join(backendRoot, '.env'), quiet: true });

function backupDatabase() {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl || !/^postgres(ql)?:\/\//i.test(databaseUrl)) {
        throw new Error('Set DATABASE_URL to a PostgreSQL connection URL.');
    }

    const connection = new URL(databaseUrl);
    const database = decodeURIComponent(connection.pathname.slice(1));
    if (!connection.hostname || !database || !connection.username) {
        throw new Error('DATABASE_URL must include a PostgreSQL host, database, and username.');
    }

    const env = {
        ...process.env,
        PGHOST: connection.hostname.replace(/^\[|\]$/g, ''),
        PGPORT: connection.port || '5432',
        PGDATABASE: database,
        PGUSER: decodeURIComponent(connection.username),
        PGPASSWORD: decodeURIComponent(connection.password),
    };
    delete env.DATABASE_URL;
    delete env.PGHOSTADDR;
    const sslMode = connection.searchParams.get('sslmode');
    if (sslMode) {
        env.PGSSLMODE = sslMode;
    } else if (process.env.DATABASE_SSL === 'true' && !env.PGSSLMODE) {
        env.PGSSLMODE = 'require';
    }

    const backupDir = join(backendRoot, 'db-backup');
    mkdirSync(backupDir, { recursive: true, mode: 0o700 });

    const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z').replaceAll(':', '-');
    const filename = `${timestamp}-petsupright-db-backup.sql`;

    const tempDir = mkdtempSync(join(backupDir, '.dump-'));
    const tempFile = join(tempDir, filename);
    try {
        const output = openSync(tempFile, 'wx', 0o600);
        try {
            execFileSync('pg_dump', ['--format=plain', '--no-password'], {
                env,
                stdio: ['ignore', output, 'inherit'],
            });
        } finally {
            closeSync(output);
        }
        // Publish a complete dump without overwriting a backup from the same second.
        linkSync(tempFile, join(backupDir, filename));
        console.log(`Database backup saved to db-backup/${filename}`);
    } finally {
        rmSync(tempFile, { force: true });
        rmdirSync(tempDir);
    }
}

try {
    backupDatabase();
} catch (error) {
    console.error(`Database backup failed: ${error.message}`);
    process.exitCode = 1;
}
