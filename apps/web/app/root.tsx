import { Button } from "@web/app/components/ui/button";
import { Toaster } from "@web/app/components/ui/sonner";
import { errorMessage, isErrorCode, LocaleProvider, useT } from "@web/app/i18n";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import { ThemeProvider, ThemeScript } from "@web/app/theme";
import { MotionConfig } from "motion/react";
import {
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";
import type { Route } from "./+types/root";
import "./styles.css";

export const links: Route.LinksFunction = () => [
  { rel: "icon", href: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>" },
];

export function loader({ request }: Route.LoaderArgs) {
  return { locale: localeFromRequest(request) };
}

export function Layout({ children }: { children: React.ReactNode }) {
  const locale = useRouteLoaderData<typeof loader>("root")?.locale ?? "en";

  return (
    <html lang={locale} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* Nothing here is public, and a dashboard URL in a referrer log is a
            leak of an inbox id to whatever the caller clicked through to.

            `same-origin` and not `no-referrer`, which is the stronger-sounding
            value and the broken one: under `no-referrer` the browser serialises
            the `Origin` of a same-origin form POST as the literal `null`
            (Fetch, "append a request Origin header"), and React Router reads a
            `null` origin as a cross-site action and aborts every mutation.
            `same-origin` still sends no `Referer` at all to a third party,
            which is the whole of what the leak above is about. */}
        <meta name="referrer" content="same-origin" />
        <Meta />
        <Links />
        <ThemeScript />
      </head>
      <body>
        <LocaleProvider locale={locale}>
          <ThemeProvider>
            <MotionConfig reducedMotion="user">
              {children}
              <Toaster position="top-center" />
            </MotionConfig>
          </ThemeProvider>
        </LocaleProvider>
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  const { t, locale } = useT();
  const routed = isRouteErrorResponse(error);
  const code = routed && isErrorCode(error.statusText) ? error.statusText : null;

  const title = routed
    ? `${error.status} ${error.statusText.replaceAll("_", " ")}`
    : t("boundary.title");

  const detail =
    code !== null
      ? errorMessage(locale, code)
      : routed
        ? String(error.data)
        : error instanceof Error
          ? error.message
          : t("boundary.fallback");

  const specifics = code !== null && routed ? String(error.data) : null;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-2xl font-semibold tracking-tight text-title">{title}</h1>
      <div className="flex flex-col gap-1.5">
        <p className="text-sm text-secondary-text">{detail}</p>
        {specifics !== null && specifics !== detail && (
          <p className="font-mono text-xs text-hint">{specifics}</p>
        )}
      </div>
      <Button render={<Link to="/" />} variant="outline" size="sm">
        {t("boundary.back")}
      </Button>
    </main>
  );
}
