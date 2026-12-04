import { env } from "cloudflare:test";
import { imageProxy, imageProxySigner } from "@web/workers/http/image-proxy";
import { afterEach, describe, expect, it, vi } from "vitest";

const IMAGE = "https://cdn.test/logo.png";

async function signed(url: string): Promise<string> {
  const signer = await imageProxySigner(env, [url]);
  return `https://mailworker.test${signer!(url)!}`;
}

function upstream(body: BodyInit | null, headers: Record<string, string>, status = 200) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response(body, { status, headers }));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /img", () => {
  it("streams a signed image without forwarding anything about the reader", async () => {
    const fetch = upstream("png-bytes", { "Content-Type": "image/png", "Set-Cookie": "t=1" });

    const response = await imageProxy(
      new Request(await signed(IMAGE), {
        headers: { Cookie: "mw_session=secret", "User-Agent": "Reader/1.0" },
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("png-bytes");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("Cache-Control")).toContain("private");

    const [target, init] = fetch.mock.calls[0]!;
    expect(target).toBe(IMAGE);
    const sent = new Headers(init?.headers);
    expect(sent.get("Cookie")).toBeNull();
    expect(sent.get("User-Agent")).toBeNull();
  });

  it("refuses unsigned or tampered URLs without fetching", async () => {
    const fetch = upstream("x", { "Content-Type": "image/png" });
    const valid = new URL(await signed(IMAGE));

    const tampered = new URL(valid);
    tampered.searchParams.set("u", "https://evil.test/steal");
    const unsigned = new URL(valid);
    unsigned.searchParams.delete("s");

    for (const url of [tampered, unsigned]) {
      expect((await imageProxy(new Request(url), env)).status).toBe(404);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses responses that are not raster images", async () => {
    for (const type of ["text/html", "image/svg+xml"]) {
      upstream("<svg onload=alert(1)>", { "Content-Type": type });
      expect((await imageProxy(new Request(await signed(IMAGE)), env)).status).toBe(502);
      vi.restoreAllMocks();
    }
  });

  it("signs only http and https URLs", async () => {
    const signer = await imageProxySigner(env, ["cid:a@b", "relative.png", IMAGE]);
    expect(signer!("cid:a@b")).toBeNull();
    expect(signer!("relative.png")).toBeNull();
    expect(signer!(IMAGE)).toMatch(/^\/img\?u=/);
  });
});
