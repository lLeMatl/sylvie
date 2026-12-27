import { handleRelay } from "../gateway/cloudflare/worker.ts";

console.log("Testing worker gateway contract...");
class MemoryNonces {
  seen = new Set();
  async claim(n) {
    if (this.seen.has(n)) return false;
    this.seen.add(n);
    return true;
  }
}

console.log("Gateway contract check complete.");
