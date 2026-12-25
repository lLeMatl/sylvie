// Ephemeral in-memory assembly of authenticated request chunks. No prompt,
// credential or payload is written to Durable Object storage or logs.
export const CHUNK_SIZE = 16_000;
export const MAX_CHUNKS = 64;
const MAX_COMPRESSED = CHUNK_SIZE * MAX_CHUNKS;
const EXPIRE_MS = 120_000;

function response(status, text = '') {
  return new Response(status === 204 ? null : text, { status, headers: { 'Cache-Control': 'no-store' } });
}

export class HermesUploadSession {
  constructor(_state, _env) {
    this.parts = new Map();
    this.total = 0;
    this.expires = Date.now() + EXPIRE_MS;
    this.finished = false;
    // Best effort: eviction/restart may also discard all parts. No durable
    // storage is used, and a lost upload fails instead of returning partial data.
    this.timer = setTimeout(() => this.clear(), EXPIRE_MS);
    this.timer?.unref?.();
  }

  clear() {
    this.parts.clear();
    this.total = 0;
    this.finished = true;
    clearTimeout(this.timer);
  }

  async fetch(request) {
    if (this.finished || Date.now() >= this.expires) {
      this.clear();
      return response(410);
    }
    const path = new URL(request.url).pathname;
    const match = path.match(/^\/chunk\/(0|[1-9][0-9]?)$/);
    if (request.method === 'POST' && match) {
      const index = Number(match[1]);
      if (index >= MAX_CHUNKS) return response(400);
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (this.finished || Date.now() >= this.expires) { this.clear(); return response(410); }
      if (bytes.length === 0 || bytes.length > CHUNK_SIZE) return response(413);
      const previous = this.parts.get(index);
      if (previous) {
        if (previous.length !== bytes.length || previous.some((v, i) => v !== bytes[i])) return response(409);
        return response(204);
      }
      if (this.total + bytes.length > MAX_COMPRESSED) return response(413);
      this.parts.set(index, bytes);
      this.total += bytes.length;
      return response(204);
    }
    if (request.method === 'POST' && path === '/commit') {
      let payload;
      try { payload = await request.json(); } catch { return response(400); }
      if (this.finished || Date.now() >= this.expires) { this.clear(); return response(410); }
      if (!payload || !Number.isInteger(payload.count) || payload.count < 1 || payload.count > MAX_CHUNKS ||
          !Number.isInteger(payload.size) || payload.size < 1 || payload.size > MAX_COMPRESSED ||
          this.parts.size !== payload.count || this.total !== payload.size) return response(409);
      for (let i = 0; i < payload.count; i++) if (!this.parts.has(i)) return response(409);
      const out = new Uint8Array(this.total);
      let pos = 0;
      for (let i = 0; i < payload.count; i++) {
        const part = this.parts.get(i);
        out.set(part, pos);
        pos += part.length;
      }
      this.clear();
      return new Response(out, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' } });
    }
    return response(404);
  }
}
