export type ConfigStatus =
  | "pending"
  | "active"
  | "disabled"
  | "error"
  | "disable_failed";
export interface ConfigRecord {
  id: string;
  label: string;
  status: ConfigStatus;
  createdAt: number;
  updatedAt: number;
  verifiedAt: number | null;
  lastError: string | null;
}
export interface PublicStatus {
  service: "sylvie";
  status: "ok";
  configured: boolean;
  adminConfigured: boolean;
  version: string;
}
export interface AdminStats {
  total: number;
  active: number;
  disabled: number;
  errors: number;
  upstream: "not_configured" | "online" | "offline";
  resources: {
    memoryUsedPercent: number;
    loadPercent: number;
    uptime: number;
    xrayUptime: number | null;
  } | null;
}
export interface AuditRecord {
  id: number;
  action: string;
  configId: string | null;
  createdAt: number;
}
export interface SecretConfig {
  uuid: string;
  link: string;
  json: string;
  verifiedAt: number;
}
export interface VerificationResult {
  ok: boolean;
  nonce: string;
  checks: { websocket: boolean; vless: boolean; egress: boolean };
  httpStatus: number;
  matched: boolean;
  error?: string;
}
export interface ConnectionSettings {
  host: string;
  port: number;
  path: string;
}
export interface ApiError {
  error: string;
  code: string;
  retryAfter?: number;
}
