import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type Db } from './client.ts';

/**
 * Two connections on one file, as the server and the worker are. `server` reads in a
 * transaction, `worker` commits a write, then `server` writes: the gate edit that failed in
 * ui:screens with SQLITE_BUSY_SNAPSHOT when a worker heartbeat landed between its read and write.
 */
describe('openDatabase transactions', () => {
  let dir: string;
  let server: Db;
  let worker: Db;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studio-client-'));
    server = openDatabase(join(dir, 'x.db'));
    worker = openDatabase(join(dir, 'x.db'));
    server.run(sql`create table t (n integer)`);
    // The worker gives up at once instead of waiting 5 s on a lock this thread holds.
    worker.$client.pragma('busy_timeout = 0');
  });

  afterEach(() => {
    closeDatabase(server);
    closeDatabase(worker);
    rmSync(dir, { recursive: true, force: true });
  });

  /** Reads, lets the worker try to write, writes; whether the worker's write got in. */
  function readThenWrite(behavior?: 'deferred'): boolean {
    let workerWrote = false;
    server.transaction(
      (tx) => {
        tx.all(sql`select count(*) from t`);
        try {
          worker.run(sql`insert into t values (1)`);
          workerWrote = true;
        } catch {
          // the write lock is held
        }
        tx.run(sql`insert into t values (2)`);
      },
      behavior ? { behavior } : undefined,
    );
    return workerWrote;
  }

  it('takes the write lock at BEGIN, so a write in between waits and nothing fails', () => {
    expect(readThenWrite()).toBe(false);
    expect(server.all(sql`select n from t`)).toEqual([{ n: 2 }]);
  });

  it('a deferred transaction that writes after another commit fails (why the default)', () => {
    let caught: unknown;
    try {
      readThenWrite('deferred');
    } catch (error) {
      caught = error;
    }
    expect((caught as { cause?: { code?: string } }).cause?.code).toBe('SQLITE_BUSY_SNAPSHOT');
  });
});
