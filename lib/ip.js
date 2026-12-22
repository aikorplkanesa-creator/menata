import { isIP } from "node:net";

export function normalizeIP(input) {
    const ip = String(input || "").trim();
    const version = isIP(ip);
    if (version === 4) return ip;
    if (version === 6) {
        try {
            return new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
        } catch {
            return null;
        }
    }
    return null;
}
