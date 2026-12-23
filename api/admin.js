import {
    createHmac,
    randomBytes,
    randomUUID,
    scrypt as scryptCallback,
    timingSafeEqual
} from "node:crypto";
import { promisify } from "node:util";
import { redisCommand, redisIsConfigured } from "../lib/redis.js";
import { normalizeIP } from "../lib/ip.js";
import { createTemporaryAutoBan } from "../lib/auto-ban.js";

const scrypt = promisify(scryptCallback);
const BAN_HASH = "pkl:ip-bans";
const RECENT_VISITORS_KEY = "pkl:recent-visitors";
const VISITOR_WINDOW_MS = 15 * 60 * 1000;
const PIN_HASH = "pkl:admin-pin";
const SESSION_SECONDS = 8 * 60 * 60;
const MAX_TEMP_BAN_MS = 10 * 365 * 24 * 60 * 60 * 1000;
const ADMIN_REQUEST_WINDOW_SECONDS = 60;
const ADMIN_REQUEST_LIMIT = 60;
const LOGIN_AUTO_BAN_MS = 10 * 60 * 1000;
const ADMIN_RATE_BAN_MS = 15 * 60 * 1000;

function send(res, status, data) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(data));
}

function getBody(req) {
    if (req.body && typeof req.body === "object") return req.body;
    if (typeof req.body === "string") {
        try { return JSON.parse(req.body); } catch { return {}; }
    }
    return {};
}

function clientIP(req) {
    const forwarded = req.headers["x-forwarded-for"];
    const first = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(",")[0];
    return normalizeIP(req.headers["x-real-ip"] || first) || "unknown";
}

function sessionSecret() {
    const secret = process.env.ADMIN_SESSION_SECRET;
    return typeof secret === "string" && secret.length >= 32 ? secret : null;
}

function signature(expiresAt) {
    return createHmac("sha256", sessionSecret())
        .update(`pkl-admin:${expiresAt}`)
        .digest("hex");
}

function cookieFrom(req) {
    const cookie = String(req.headers.cookie || "");
    const item = cookie.split(";").map(part => part.trim())
        .find(part => part.startsWith("pkl_admin_session="));
    return item ? decodeURIComponent(item.slice("pkl_admin_session=".length)) : "";
}

function isAuthenticated(req) {
    const secret = sessionSecret();
    if (!secret) return false;

    const [expiresText, supplied] = cookieFrom(req).split(".");
    const expiresAt = Number(expiresText);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !supplied) {
        return false;
    }

    const expectedBuffer = Buffer.from(signature(expiresAt));
    const suppliedBuffer = Buffer.from(supplied);
    return expectedBuffer.length === suppliedBuffer.length &&
        timingSafeEqual(expectedBuffer, suppliedBuffer);
}

function setSessionCookie(req, res, value, maxAge) {
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0];
    const secure = forwardedProto === "https" ? "; Secure" : "";
    res.setHeader(
        "Set-Cookie",
        `pkl_admin_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
    );
}

function safeTextEqual(left, right) {
    const a = createHmac("sha256", "pkl-pin-compare").update(String(left)).digest();
    const b = createHmac("sha256", "pkl-pin-compare").update(String(right)).digest();
    return timingSafeEqual(a, b);
}

async function pinMatches(input) {
    const saved = await redisCommand("GET", PIN_HASH);
    if (saved) {
        const [salt, expectedHex] = String(saved).split(":");
        if (!salt || !/^[0-9a-f]{128}$/i.test(expectedHex || "")) return false;
        const actual = await scrypt(String(input), salt, 64);
        return timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
    }

    const configuredPin = process.env.ADMIN_PIN;
    return Boolean(configuredPin) && safeTextEqual(input, configuredPin);
}

async function savePin(pin) {
    const salt = randomBytes(16).toString("hex");
    const hash = await scrypt(String(pin), salt, 64);
    await redisCommand("SET", PIN_HASH, `${salt}:${hash.toString("hex")}`);
}

async function adminRequestLimitExceeded(ip) {
    if (!ip || ip === "unknown") return false;

    const key = `pkl:admin:requests:${ip}`;
    const count = Number(await redisCommand("INCR", key));
    if (count === 1) {
        await redisCommand("EXPIRE", key, String(ADMIN_REQUEST_WINDOW_SECONDS));
    }
    return count > ADMIN_REQUEST_LIMIT;
}

function recordsFromHash(result) {
    const values = Array.isArray(result)
        ? Object.fromEntries(Array.from({ length: Math.floor(result.length / 2) }, (_, index) => [
            result[index * 2], result[index * 2 + 1]
        ]))
        : (result && typeof result === "object" ? result : {});

    return Object.values(values).flatMap(value => {
        try {
            const record = typeof value === "string" ? JSON.parse(value) : value;
            if (!record || typeof record !== "object") return [];
            if (record.status === "active" && record.type === "temporary" &&
                Number(record.expiresAt) <= Date.now()) {
                return [{ ...record, status: "expired" }];
            }
            return [record];
        } catch {
            return [];
        }
    }).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function listBans() {
    const result = await redisCommand("HGETALL", BAN_HASH);
    return recordsFromHash(result);
}

async function listVisitors() {
    const cutoff = Date.now() - VISITOR_WINDOW_MS;
    await redisCommand("ZREMRANGEBYSCORE", RECENT_VISITORS_KEY, "-inf", String(cutoff));

    const result = await redisCommand("ZREVRANGE", RECENT_VISITORS_KEY, "0", "99", "WITHSCORES");
    if (!Array.isArray(result)) return [];

    const entries = [];
    for (let index = 0; index + 1 < result.length; index += 2) {
        const ip = normalizeIP(result[index]);
        const lastSeen = Number(result[index + 1]);
        if (ip && Number.isSafeInteger(lastSeen) && lastSeen > cutoff) {
            entries.push({ ip, lastSeen });
        }
    }

    if (!entries.length) return [];

    const deviceValues = await redisCommand(
        "MGET",
        ...entries.map(visitor => `pkl:visitor-device:${visitor.ip}`)
    );

    const visitors = [];
    for (const [index, visitor] of entries.entries()) {
        let device = { device: "Tidak diketahui", browser: "Tidak diketahui" };
        try {
            const parsed = JSON.parse(deviceValues?.[index] || "null");
            if (parsed && typeof parsed === "object") {
                device = {
                    device: String(parsed.device || "Tidak diketahui"),
                    browser: String(parsed.browser || "Tidak diketahui")
                };
            }
        } catch {
            // The visitor may have been recorded before device data was available.
        }
        visitors.push({ ...visitor, ...device });
    }
    return visitors;
}

function errorMessage(error) {
    return error instanceof Error ? error.message : "Terjadi kesalahan pada server.";
}

export default async function handler(req, res) {
    if (!redisIsConfigured()) {
        return send(res, 503, { error: "Redis belum terhubung ke proyek Vercel." });
    }

    if (!sessionSecret()) {
        return send(res, 503, { error: "ADMIN_SESSION_SECRET belum diatur (minimal 32 karakter)." });
    }

    const body = getBody(req);
    const action = req.method === "GET" ? "list" : body.action;

    try {
        const ip = clientIP(req);
        if ((req.method === "GET" || req.method === "POST") && await adminRequestLimitExceeded(ip)) {
            await createTemporaryAutoBan(ip, "Permintaan berlebihan ke panel admin", ADMIN_RATE_BAN_MS);
            return send(res, 429, { error: "Terlalu banyak permintaan ke panel admin. IP diblokir sementara selama 15 menit." });
        }

        if (req.method === "POST" && action === "login") {
            const attemptKey = `pkl:admin:login:${ip}`;
            const attempts = Number(await redisCommand("INCR", attemptKey));
            if (attempts === 1) await redisCommand("EXPIRE", attemptKey, 600);
            if (attempts > 10) {
                await createTemporaryAutoBan(ip, "Terlalu banyak percobaan login admin", LOGIN_AUTO_BAN_MS);
                return send(res, 429, { error: "Terlalu banyak percobaan. Coba lagi dalam 10 menit." });
            }

            if (!await pinMatches(body.pin || "")) {
                return send(res, 401, { error: "PIN administrator salah." });
            }

            await redisCommand("DEL", attemptKey);
            const expiresAt = Date.now() + SESSION_SECONDS * 1000;
            setSessionCookie(req, res, `${expiresAt}.${signature(expiresAt)}`, SESSION_SECONDS);
            return send(res, 200, {
                ok: true,
                bans: await listBans(),
                visitors: await listVisitors()
            });
        }

        if (req.method === "POST" && action === "logout") {
            setSessionCookie(req, res, "", 0);
            return send(res, 200, { ok: true });
        }

        if (!isAuthenticated(req)) {
            return send(res, 401, { error: "Sesi admin berakhir. Masuk kembali." });
        }

        if (req.method === "GET") {
            return send(res, 200, {
                bans: await listBans(),
                visitors: await listVisitors()
            });
        }

        if (req.method !== "POST") {
            res.setHeader("Allow", "GET, POST");
            return send(res, 405, { error: "Metode tidak didukung." });
        }

        if (action === "ban") {
            const ip = normalizeIP(body.ip);
            const type = body.type;
            const reason = String(body.reason || "Tidak disebutkan").trim().slice(0, 200);

            if (!ip) return send(res, 400, { error: "Format alamat IP tidak valid." });
            if (ip === clientIP(req)) {
                return send(res, 400, { error: "IP yang sedang kamu gunakan tidak bisa diblokir dari sesi ini." });
            }
            if (type !== "permanent" && type !== "temporary") {
                return send(res, 400, { error: "Jenis blokir tidak valid." });
            }

            const duration = Number(body.duration ?? body.hours);
            const unit = body.unit || "hours";
            const unitMs = {
                minutes: 60 * 1000,
                hours: 60 * 60 * 1000,
                days: 24 * 60 * 60 * 1000
            }[unit];
            const durationMs = duration * unitMs;
            if (type === "temporary" && (
                !Number.isSafeInteger(duration) || duration < 1 || !unitMs ||
                !Number.isSafeInteger(durationMs) || durationMs > MAX_TEMP_BAN_MS
            )) {
                return send(res, 400, { error: "Durasi sementara harus bilangan bulat minimal 1 menit dan maksimal 10 tahun." });
            }

            const oldRaw = await redisCommand("HGET", BAN_HASH, ip);

            if (oldRaw) {
                let oldBan;
                try { oldBan = JSON.parse(oldRaw); } catch { oldBan = null; }
                const stillActive = oldBan?.status === "active" && (
                    oldBan.type === "permanent" || Number(oldBan.expiresAt) > Date.now()
                );
                if (stillActive) return send(res, 409, { error: "IP tersebut sudah terblokir." });
            }

            const record = {
                id: randomUUID(),
                ip,
                type,
                reason: reason || "Tidak disebutkan",
                createdAt: new Date().toISOString(),
                duration: type === "temporary" ? duration : null,
                durationUnit: type === "temporary" ? unit : null,
                expiresAt: type === "temporary" ? Date.now() + durationMs : null,
                status: "active"
            };
            await redisCommand("HSET", BAN_HASH, ip, JSON.stringify(record));
            return send(res, 201, { ok: true, ban: record, bans: await listBans() });
        }

        if (action === "unban") {
            const ip = normalizeIP(body.ip);
            if (!ip) return send(res, 400, { error: "Format alamat IP tidak valid." });
            const raw = await redisCommand("HGET", BAN_HASH, ip);
            if (!raw) return send(res, 404, { error: "Data blokir tidak ditemukan." });

            let record;
            try { record = JSON.parse(raw); } catch { return send(res, 500, { error: "Data blokir tidak valid." }); }
            record.status = "removed";
            await redisCommand("HSET", BAN_HASH, ip, JSON.stringify(record));
            return send(res, 200, { ok: true, bans: await listBans() });
        }

        if (action === "change-pin") {
            const oldPin = String(body.oldPin || "");
            const newPin = String(body.newPin || "");
            if (!await pinMatches(oldPin)) return send(res, 401, { error: "PIN lama salah." });
            if (newPin.length < 6 || newPin.length > 128) {
                return send(res, 400, { error: "PIN baru harus 6 sampai 128 karakter." });
            }
            await savePin(newPin);
            return send(res, 200, { ok: true });
        }

        return send(res, 400, { error: "Aksi admin tidak dikenal." });
    } catch (error) {
        console.error("Admin API error:", errorMessage(error));
        return send(res, 503, { error: "Layanan admin atau Redis sedang tidak tersedia." });
    }
}
