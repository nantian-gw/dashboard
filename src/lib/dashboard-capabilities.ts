export type DashboardCapabilityKey =
  | "overview"
  | "gateways"
  | "routes"
  | "backends"
  | "referenceGrants"
  | "backendTls"
  | "backendLb"
  | "nodes"
  | "diagnostics"
  | "observability"
  | "settings"
  | "aiOverview"
  | "aiServices"
  | "aiTokenPolicies"
  | "aiCost"
  | "aiTraces"
  | "aiUsage"
  | "wasmPlugins"
  | "chatbot"
  | "circuitBreaker";

export type DashboardCapabilities = Record<DashboardCapabilityKey, boolean>;

export const DEFAULT_DASHBOARD_CAPABILITIES: DashboardCapabilities = {
  overview: true,
  gateways: true,
  routes: true,
  backends: true,
  referenceGrants: true,
  backendTls: true,
  backendLb: true,
  nodes: true,
  diagnostics: true,
  observability: true,
  settings: true,
  aiOverview: false,
  aiServices: false,
  aiTokenPolicies: false,
  aiCost: false,
  aiTraces: false,
  aiUsage: false,
  wasmPlugins: false,
  chatbot: false,
  circuitBreaker: true,
};

/** Map of dashboard route segment paths (derived from the plugin registry).
 *  Maintained alongside DashboardCapabilityKey so adding a capability
 *  also adds its route segment. */
export const DASHBOARD_ROUTE_SEGMENTS: readonly string[] = [
  "overview",
  "gateways",
  "routes",
  "backends",
  "reference-grants",
  "backend-tls",
  "backend-lb-policy",
  "nodes",
  "diagnostics",
  "observability",
  "settings",
  "ai",
  "wasm",
  "chatbot",
  "circuit-breaker",
];
