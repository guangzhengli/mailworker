import { Button } from "@web/app/components/ui/button";
import { Toaster } from "@web/app/components/ui/sonner";
import { isErrorCode, LocaleProvider } from "@web/app/i18n";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import { ThemeProvider, ThemeScript } from "@web/app/theme";
import {
  Form,
  isRouteErrorResponse,
  Link,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteLoaderData,
} from "react-router";
import { useTranslations } from "use-intl";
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
        <meta name="referrer" content="same-origin" />
        <Meta />
        <Links />
        <ThemeScript />
      </head>
      <body>
        <LocaleProvider locale={locale}>
          <ThemeProvider>
            {children}
            <Toaster position="top-center" />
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
  const t = useTranslations();
  const routed = isRouteErrorResponse(error);
  const code = routed && isErrorCode(error.statusText) ? error.statusText : null;

  const title = routed
    ? `${error.status} ${error.statusText.replaceAll("_", " ")}`
    : t("boundary.title");

  const detail =
    code !== null
      ? t(`errors.${code}`)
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
      <div className="flex gap-2">
        <Button render={<Link to="/" />} variant="outline" size="sm">
          {t("boundary.back")}
        </Button>
        {routed && (error.status === 401 || error.status === 403) && (
          <Form method="post" action="/logout">
            <Button type="submit" variant="outline" size="sm">
              {t("shell.signOut")}
            </Button>
          </Form>
        )}
      </div>
    </main>
  );
}
