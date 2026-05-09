/**
 * In-memory Drizzle stub for route tests that don't need real Postgres.
 *
 * Supports the narrow query surface used by `src/routes/documents.ts`:
 *   - `db.select(cols?).from(table).where(cond).orderBy(col).limit(n).offset(n)`
 *   - `db.select({ count: count() }).from(table).where(cond)`
 *   - `db.insert(table).values(v).returning()`
 *   - `db.update(table).set(v).where(cond).returning()`
 *   - `db.delete(table).where(cond).returning({ id: table.id })`
 *
 * Must be paired with a `drizzle-orm` mock that turns `eq`/`and`/`count`
 * into plain descriptor objects (see `tests/routes/documents.test.ts`).
 *
 * Column references are resolved to TS property names via a reverse map
 * built lazily on first use. Rows in the in-memory state are keyed by
 * TS prop names (matching what Drizzle's `.returning()` would emit).
 */

import { randomUUID } from 'node:crypto';
import { collections, documents, documentChunks } from '../../src/db/schema.js';

type Row = Record<string, unknown>;
type TableKey = 'collections' | 'documents' | 'documentChunks';

interface EqCond { _op: 'eq'; col: unknown; val: unknown }
interface AndCond { _op: 'and'; conds: Condition[] }
type Condition = EqCond | AndCond | null | undefined;

export const dbStubState: Record<TableKey, Map<string, Row>> = {
  collections: new Map(),
  documents: new Map(),
  documentChunks: new Map(),
};

export function resetDbStub(): void {
  dbStubState.collections.clear();
  dbStubState.documents.clear();
  dbStubState.documentChunks.clear();
}

function resolveTable(table: unknown): TableKey {
  if (table === collections) return 'collections';
  if (table === documents) return 'documents';
  if (table === documentChunks) return 'documentChunks';
  throw new Error('db-stub: unknown table reference');
}

// Column identity → TS property name. Built once per table.
const columnToProp = new WeakMap<object, string>();
function ensureColumnMap(table: unknown, key: TableKey): void {
  const t = table as Record<string, unknown>;
  for (const [prop, value] of Object.entries(t)) {
    if (value && typeof value === 'object') {
      columnToProp.set(value as object, prop);
    }
  }
  // mark the table itself so we know it's been indexed
  columnToProp.set(t as object, `__table:${key}`);
}
ensureColumnMap(collections, 'collections');
ensureColumnMap(documents, 'documents');
ensureColumnMap(documentChunks, 'documentChunks');

function columnProp(col: unknown): string {
  const prop = columnToProp.get(col as object);
  if (!prop) throw new Error('db-stub: unknown column reference');
  return prop;
}

function evalCondition(row: Row, cond: Condition): boolean {
  if (!cond) return true;
  if (cond._op === 'eq') return row[columnProp(cond.col)] === cond.val;
  if (cond._op === 'and') return cond.conds.every((c) => evalCondition(row, c));
  return true;
}

function projectRow(row: Row, selection: Record<string, unknown>): Row {
  const out: Row = {};
  for (const [outKey, col] of Object.entries(selection)) {
    // count() sentinel — handled by the caller; shouldn't reach here.
    if (col && typeof col === 'object' && (col as { _op?: string })._op === 'count') continue;
    out[outKey] = row[columnProp(col)];
  }
  return out;
}

function isCountSelection(selection: Record<string, unknown> | null): boolean {
  if (!selection) return false;
  return Object.values(selection).some(
    (v) => v && typeof v === 'object' && (v as { _op?: string })._op === 'count',
  );
}

// ── Select builder ──────────────────────────────────────────────────────────

class SelectBuilder implements PromiseLike<Row[]> {
  private readonly selection: Record<string, unknown> | null;
  private tableKey: TableKey | null = null;
  private cond: Condition = null;
  private orderCol: unknown = null;
  private limitN: number | null = null;
  private offsetN: number | null = null;

  constructor(selection: Record<string, unknown> | null) {
    this.selection = selection;
  }

  from(table: unknown): this {
    this.tableKey = resolveTable(table);
    return this;
  }
  where(cond: Condition): this {
    this.cond = cond;
    return this;
  }
  orderBy(col: unknown): this {
    this.orderCol = col;
    return this;
  }
  limit(n: number): this {
    this.limitN = n;
    return this;
  }
  offset(n: number): this {
    this.offsetN = n;
    return this;
  }

  private execute(): Row[] {
    if (!this.tableKey) throw new Error('db-stub: .from() not called');
    let rows = Array.from(dbStubState[this.tableKey].values()).filter((r) =>
      evalCondition(r, this.cond),
    );

    if (this.orderCol) {
      const prop = columnProp(this.orderCol);
      rows = rows.slice().sort((a, b) => {
        const av = a[prop] as unknown as number | string | Date;
        const bv = b[prop] as unknown as number | string | Date;
        if (av === bv) return 0;
        // Dates and strings both compare via <, which is fine for our uses.
        return av < bv ? -1 : 1;
      });
    }

    if (isCountSelection(this.selection)) {
      return [{ count: rows.length }];
    }

    if (this.selection) {
      rows = rows.map((r) => projectRow(r, this.selection!));
    }

    if (this.offsetN !== null) rows = rows.slice(this.offsetN);
    if (this.limitN !== null) rows = rows.slice(0, this.limitN);
    return rows;
  }

  then<T1 = Row[], T2 = never>(
    onFulfilled?: ((value: Row[]) => T1 | PromiseLike<T1>) | null,
    onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onFulfilled ?? undefined, onRejected ?? undefined);
  }
}

// ── Insert builder ──────────────────────────────────────────────────────────

class InsertBuilder {
  constructor(private readonly tableKey: TableKey) {}
  values(v: Row | Row[]): InsertExecutor {
    return new InsertExecutor(this.tableKey, Array.isArray(v) ? v : [v]);
  }
}

class InsertExecutor implements PromiseLike<Row[]> {
  constructor(
    private readonly tableKey: TableKey,
    private readonly rows: Row[],
    private readonly returningCols: Record<string, unknown> | null = null,
  ) {}

  returning(cols?: Record<string, unknown>): InsertExecutor {
    return new InsertExecutor(this.tableKey, this.rows, cols ?? null);
  }

  private execute(): Row[] {
    const now = new Date();
    const defaults: Record<TableKey, Row> = {
      collections: {
        embeddingProvider: 'ollama',
        embeddingModel: 'nomic-embed-text-v2-moe',
        embeddingDimensions: 768,
        chunkingConfig: { strategy: 'markdown', maxChunkSize: 1500, overlap: 200, summarizeChunks: false },
      },
      documents: {
        status: 'unprocessed',
        documentType: 'other',
        source: null,
        metadata: null,
        errorMessage: null,
        tokenCount: null,
        contentHash: null,
      },
      documentChunks: {},
    };

    const inserted = this.rows.map((r) => {
      const row: Row = {
        id: r.id ?? randomUUID(),
        createdAt: now,
        updatedAt: now,
        ...defaults[this.tableKey],
        ...r,
      };
      dbStubState[this.tableKey].set(row.id as string, row);
      return row;
    });

    if (this.returningCols) {
      return inserted.map((r) => projectRow(r, this.returningCols!));
    }
    return inserted;
  }

  then<T1 = Row[], T2 = never>(
    onFulfilled?: ((value: Row[]) => T1 | PromiseLike<T1>) | null,
    onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onFulfilled ?? undefined, onRejected ?? undefined);
  }
}

// ── Update builder ──────────────────────────────────────────────────────────

class UpdateBuilder {
  constructor(private readonly tableKey: TableKey) {}
  set(fields: Row): UpdateExecutor {
    return new UpdateExecutor(this.tableKey, fields);
  }
}

class UpdateExecutor implements PromiseLike<Row[]> {
  constructor(
    private readonly tableKey: TableKey,
    private readonly fields: Row,
    private readonly cond: Condition = null,
    private readonly returningCols: Record<string, unknown> | null | 'all' = null,
  ) {}

  where(cond: Condition): UpdateExecutor {
    return new UpdateExecutor(this.tableKey, this.fields, cond, this.returningCols);
  }
  returning(cols?: Record<string, unknown>): UpdateExecutor {
    return new UpdateExecutor(this.tableKey, this.fields, this.cond, cols ?? 'all');
  }

  private execute(): Row[] {
    const store = dbStubState[this.tableKey];
    const updated: Row[] = [];
    for (const [id, row] of store.entries()) {
      if (!evalCondition(row, this.cond)) continue;
      const next = { ...row, ...this.fields };
      store.set(id, next);
      updated.push(next);
    }
    const cols = this.returningCols;
    if (cols === null) return [];
    if (cols === 'all') return updated;
    return updated.map((r) => projectRow(r, cols));
  }

  then<T1 = Row[], T2 = never>(
    onFulfilled?: ((value: Row[]) => T1 | PromiseLike<T1>) | null,
    onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onFulfilled ?? undefined, onRejected ?? undefined);
  }
}

// ── Delete builder ──────────────────────────────────────────────────────────

class DeleteBuilder implements PromiseLike<Row[]> {
  constructor(
    private readonly tableKey: TableKey,
    private readonly cond: Condition = null,
    private readonly returningCols: Record<string, unknown> | null | 'all' = null,
  ) {}

  where(cond: Condition): DeleteBuilder {
    return new DeleteBuilder(this.tableKey, cond, this.returningCols);
  }
  returning(cols?: Record<string, unknown>): DeleteBuilder {
    return new DeleteBuilder(this.tableKey, this.cond, cols ?? 'all');
  }

  private execute(): Row[] {
    const store = dbStubState[this.tableKey];
    const removed: Row[] = [];
    for (const [id, row] of store.entries()) {
      if (!evalCondition(row, this.cond)) continue;
      removed.push(row);
      store.delete(id);
    }
    const cols = this.returningCols;
    if (cols === null) return [];
    if (cols === 'all') return removed;
    return removed.map((r) => projectRow(r, cols));
  }

  then<T1 = Row[], T2 = never>(
    onFulfilled?: ((value: Row[]) => T1 | PromiseLike<T1>) | null,
    onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onFulfilled ?? undefined, onRejected ?? undefined);
  }
}

// ── Public facade ───────────────────────────────────────────────────────────

export const dbStub = {
  select: (selection?: Record<string, unknown>) => new SelectBuilder(selection ?? null),
  insert: (table: unknown) => new InsertBuilder(resolveTable(table)),
  update: (table: unknown) => new UpdateBuilder(resolveTable(table)),
  delete: (table: unknown) => new DeleteBuilder(resolveTable(table)),
};
