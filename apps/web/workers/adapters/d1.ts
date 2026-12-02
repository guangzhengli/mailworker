import type { Page, PageRequest, Ulid } from "@mailworker/core";
import { clampLimit } from "@mailworker/core";
import * as schema from "@web/workers/adapters/schema";
import type { SQL } from "drizzle-orm";
import { gt, lt } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

export type Db = DrizzleD1Database<typeof schema> & { readonly $client: D1Database };

export function createDb(binding: D1Database): Db {
  return drizzle(binding, { schema });
}

export function toIsoText(value: Date): string;
export function toIsoText(value: Date | null): string | null;
export function toIsoText(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

export function toDate(value: string): Date;
export function toDate(value: string | null): Date | null;
export function toDate(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

export function afterCursor(column: SQLiteColumn, request: PageRequest): SQL | undefined {
  if (request.cursor === undefined) return undefined;
  return request.order === "asc" ? gt(column, request.cursor) : lt(column, request.cursor);
}

export function pageLimit(request: PageRequest): number {
  return clampLimit(request.limit);
}

export function toPage<T extends { readonly id: Ulid }>(
  rows: readonly T[],
  limit: number,
): Page<T> {
  const full = rows.length === limit && rows.length > 0;
  return { items: rows, cursor: full ? rows[rows.length - 1]!.id : null };
}

export function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current !== null && current !== undefined && !seen.has(current)) {
    seen.add(current);
    parts.push(String(current));
    current =
      typeof current === "object" && "cause" in current
        ? (current as { cause?: unknown }).cause
        : undefined;
  }
  return parts.join("\n");
}
