import { randomUUID } from "node:crypto";
import { redisCommand } from "./redis.js";
import { normalizeIP } from "./ip.js";

const BAN_HASH = "pkl:ip-bans";

export async function createTemporaryAutoBan(inputIP, reason, durationMs) {
    const ip = normalizeIP(inputIP);
    if (!ip || !Number.isSafeInteger(durationMs) || durationMs < 60_000) return null;

    const now = Date.now();
    const record = {
        id: randomUUID(),
        ip,
        type: "temporary",
        reason: String(reason || "Aktivitas mencurigakan").slice(0, 200),
        createdAt: new Date(now).toISOString(),
        duration: Math.ceil(durationMs / 60_000),
        durationUnit: "minutes",
        expiresAt: now + durationMs,
        status: "active",
        automatic: true
    };

    await redisCommand("HSET", BAN_HASH, ip, JSON.stringify(record));
    return record;
}
