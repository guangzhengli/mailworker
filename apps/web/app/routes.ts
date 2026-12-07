import { index, layout, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  /** Outside the shell, because the shell requires a `Caller` and these are how you get one. */
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("locale", "routes/locale.tsx"),

  /**
   * Old URLs, kept so bookmarks, CLI output and links in past emails still land.
   * Outside the shell: the target authenticates, the redirect needs nothing.
   */
  route("sent", "routes/moved.tsx", { id: "moved-sent" }),
  route("sent/:id", "routes/moved.tsx", { id: "moved-sent-id" }),
  route("sent/:id/body", "routes/moved.tsx", { id: "moved-sent-body" }),
  route("inboxes", "routes/moved.tsx", { id: "moved-inboxes" }),
  route("agents", "routes/moved.tsx", { id: "moved-agents" }),
  route("status", "routes/moved.tsx", { id: "moved-status" }),
  route("settings/diagnostics", "routes/moved.tsx", { id: "moved-diagnostics" }),
  /** Superseded by `/mail`. */
  route("inbox", "routes/inbox.tsx"),

  layout("routes/shell.tsx", [
    index("routes/home.tsx"),

    route("environment", "routes/environment.tsx"),

    route("mail", "routes/mail.tsx", [route(":messageId", "routes/mail-message.tsx")]),
    route("compose", "routes/compose.tsx"),
    route("approvals", "routes/approvals.tsx"),
    route("deliveries", "routes/deliveries.tsx"),
    route("deliveries/:id", "routes/delivery.tsx"),
    route("deliveries/:id/body", "routes/delivery-body.tsx"),
    route("deliveries/:id/attachments/:index", "routes/delivery-attachment.tsx"),

    /** Resource routes for a message's body and attachments; each needs its own CSP. */
    route("messages/:id", "routes/message.tsx"),
    route("messages/:id/body", "routes/message-body.tsx"),
    route("messages/:id/attachments/:attachmentId", "routes/attachment.tsx"),

    route("settings", "routes/settings.tsx"),
    route("settings/addresses", "routes/addresses.tsx"),
    route("settings/agents", "routes/agents.tsx"),
    route("settings/environments", "routes/environments.tsx"),
    route("settings/suppressions", "routes/suppressions.tsx"),
    route("settings/health", "routes/health.tsx"),
  ]),
] satisfies RouteConfig;
