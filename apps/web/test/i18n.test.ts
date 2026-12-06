import { ERROR_CODES } from "@mailworker/contract";
import { translator } from "@web/app/i18n";
import { en } from "@web/app/i18n/locales/en";
import { zh } from "@web/app/i18n/locales/zh";
import { IntlMessageFormat } from "intl-messageformat";
import { describe, expect, it } from "vitest";

type Tree = { readonly [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix === "" ? key : `${prefix}.${key}`;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

function signature(message: string): string[] {
  const names = new Set<string>();
  // biome-ignore lint/suspicious/noExplicitAny: walking the formatjs AST
  const walk = (nodes: any[]) => {
    for (const node of nodes) {
      if (typeof node.value === "string" && node.type !== 0) names.add(`arg:${node.value}`);
      if (node.type === 8) names.add(`tag:${node.value}`);
      if (Array.isArray(node.children)) walk(node.children);
      for (const option of Object.values(node.options ?? {})) {
        walk((option as { value: unknown[] }).value);
      }
    }
  };
  walk(new IntlMessageFormat(message, "en").getAst());
  return [...names].sort();
}

const enLeaves = leaves(en);
const zhLeaves = leaves(zh);

describe("i18n message catalogs", () => {
  it("en and zh have identical message keys", () => {
    expect([...zhLeaves.keys()].sort()).toEqual([...enLeaves.keys()].sort());
  });

  it("every message parses as ICU, with the same arguments and tags in both locales", () => {
    for (const [key, message] of enLeaves) {
      expect(signature(zhLeaves.get(key) ?? ""), `Key ${key} mismatch`).toEqual(
        signature(message),
      );
    }
  });

  it("all ERROR_CODES exist in en and zh errors", () => {
    for (const code of ERROR_CODES) {
      expect(en.errors[code].length, `Missing en error for ${code}`).toBeGreaterThan(0);
      expect(zh.errors[code].length, `Missing zh error for ${code}`).toBeGreaterThan(0);
    }
  });

  it("translates text with arguments", () => {
    expect(translator("en")("common.cancel")).toBe("Cancel");
    expect(translator("zh")("common.cancel")).toBe("取消");
    expect(translator("en")("health.issues", { count: 1 })).toBe("1 issue needs attention");
    expect(translator("en")("health.issues", { count: 4 })).toBe("4 issues need attention");
    expect(translator("en")("errors.not_found")).toBe("Not found.");
  });

  it("pluralizes with ICU rules", () => {
    expect(translator("en")("body.blocked", { count: 1 })).toBe("1 remote image blocked.");
    expect(translator("en")("body.blocked", { count: 3 })).toBe("3 remote images blocked.");
    expect(translator("zh")("body.blocked", { count: 1 })).toBe("已拦截 1 张远程图片。");
    expect(translator("zh")("body.blocked", { count: 3 })).toBe("已拦截 3 张远程图片。");
  });
});
