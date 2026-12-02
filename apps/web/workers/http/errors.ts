import type { ErrorCode, ErrorResponse } from "@mailworker/contract";
import { httpStatusFor } from "@mailworker/contract";
import { isDomainError } from "@mailworker/core";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

export function failure(
  c: Context,
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>,
): Response {
  const body: ErrorResponse = {
    error: { code, message, ...(details === undefined ? {} : { details }) },
  };
  return c.json(body, httpStatusFor(code) as ContentfulStatusCode);
}

export function onError(err: Error, c: Context): Response {
  if (isDomainError(err)) {
    return failure(c, err.code, err.message, err.details);
  }

  if (err instanceof HTTPException) {
    const code: ErrorCode = err.status === 413 ? "payload_too_large" : "invalid_argument";
    return failure(c, code, err.message);
  }

  console.error("unhandled", err.stack ?? String(err));
  return failure(c, "internal_error", "Something went wrong on our side.");
}

export interface ValidationIssues {
  readonly issues: readonly {
    readonly path: readonly PropertyKey[];
    readonly message: string;
  }[];
}

export function invalid(c: Context, error: ValidationIssues): Response {
  return failure(c, "invalid_argument", "The request did not validate.", {
    issues: error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    })),
  });
}

export type Compacted<T> = {
  // Keys that could not be undefined stay required — dropping that would let a
  // missing `name` through to a service signature that promises to have one.
  [K in keyof T as undefined extends T[K] ? never : K]: T[K];
} & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

export function compact<T extends object>(value: T): Compacted<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as Compacted<T>;
}
