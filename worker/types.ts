export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  ADMIN_TOKEN?: string;
  CONFIG_KEY?: string;
  UPSTREAM_TOKEN?: string;
  UPSTREAM_URL?: string;
  XRAY_PUBLIC_HOST?: string;
  XRAY_PORT?: string;
  XRAY_PATH?: string;
  ENVIRONMENT?: string;
}

export interface DbConfig {
  id: string;
  salt: string;
  label: string;
  status: string;
  created_at: number;
  updated_at: number;
  verified_at: number | null;
  last_error: string | null;
}

export interface DbSession {
  token_hash: string;
  expires_at: number;
}
