import { next } from "@vercel/functions";
import { redisCommand, redisIsConfigured } from "./lib/redis.js";
import { normalizeIP } from "./lib/ip.js";
import { createTemporaryAutoBan } from "./lib/auto-ban.js";

export const config = { runtime: "nodejs" };

const RECENT_VISITORS_KEY = "pkl:recent-visitors";
const VISITOR_WINDOW_MS = 15 * 60 * 1000;
const VISITOR_METADATA_TTL_SECONDS = 15 * 60;
const AUTO_BAN_MS = 15 * 60 * 1000;
const ACCESS_REQUEST_WINDOW_SECONDS = 60;
const ACCESS_REQUEST_LIMIT = 300;
const PAGE_REQUEST_WINDOW_SECONDS = 60;
const PAGE_REQUEST_LIMIT = 300;
const ALLOWED_API_PATHS = new Set(["/api/admin", "/api/access", "/api/bugbounty-auth"]);
const SENSITIVE_PATH_PATTERN = /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.git(?:\/|$)|\.aws(?:\/|$)|wp-admin(?:\/|$)|wp-login\.php$|phpmyadmin(?:\/|$)|pma(?:\/|$)|server-status$|actuator(?:\/|$)|id_rsa$|vendor\/phpunit(?:\/|$))/i;

function visitorIP(request) {
    const forwarded = request.headers.get("x-forwarded-for");
    return (request.headers.get("x-real-ip") || forwarded?.split(",")[0] || "").trim();
}

function unavailable() {
    return new Response(
        "Proteksi IP belum siap. Hubungkan Redis ke proyek Vercel terlebih dahulu.",
        {
            status: 503,
            headers: {
                "Content-Type": "text/plain; charset=utf-8",
                "Cache-Control": "no-store"
            }
        }
    );
}

function shouldTrackVisitor(request) {
    const pathname = new URL(request.url).pathname.toLowerCase();
    const acceptsHTML = (request.headers.get("accept") || "").toLowerCase().includes("text/html");

    return request.method === "GET" && acceptsHTML &&
        pathname !== "/admin" && pathname !== "/admin/" &&
        pathname !== "/api" && !pathname.startsWith("/api/") &&
        !pathname.startsWith("/_");
}

function suspiciousRequestReason(request) {
    let pathname = new URL(request.url).pathname;
    try {
        pathname = decodeURIComponent(pathname);
    } catch {
        return "Permintaan dengan encoding URL tidak valid";
    }

    pathname = pathname.replace(/\\/g, "/").toLowerCase();
    if (/(?:^|\/)\.\.(?:\/|$)/.test(pathname)) {
        return "Percobaan akses path traversal";
    }
    if (SENSITIVE_PATH_PATTERN.test(pathname)) {
        return "Percobaan mengakses file atau panel sensitif";
    }
    if (pathname.startsWith("/api/") && !ALLOWED_API_PATHS.has(pathname)) {
        return "Permintaan ke endpoint API yang tidak dikenal";
    }

    return "";
}

function blockedResponse() {
    return new Response("Akses ke situs ini diblokir oleh sistem keamanan.", {
        status: 403,
        headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "no-store"
        }
    });
}

function visitorDevice(request) {
    const userAgent = (request.headers.get("user-agent") || "").toLowerCase();
    const isTablet = /ipad|tablet|playbook|silk/.test(userAgent) ||
        (/android/.test(userAgent) && !/mobile/.test(userAgent));
    const isPhone = !isTablet && /mobi|iphone|ipod|android/.test(userAgent);

    let browser = "Lainnya";
    if (/samsungbrowser/.test(userAgent)) browser = "Samsung Internet";
    else if (/edg\//.test(userAgent)) browser = "Edge";
    else if (/opr\//.test(userAgent)) browser = "Opera";
    else if (/firefox|fxios/.test(userAgent)) browser = "Firefox";
    else if (/crios|chrome/.test(userAgent)) browser = "Chrome";
    else if (/safari/.test(userAgent)) browser = "Safari";

    return {
        device: isTablet ? "Tablet" : isPhone ? "Ponsel" : "Komputer",
        browser
    };
}

async function trackVisitor(ip, request) {
    const now = Date.now();
    await redisCommand("ZADD", RECENT_VISITORS_KEY, String(now), ip);
    await redisCommand(
        "ZREMRANGEBYSCORE",
        RECENT_VISITORS_KEY,
        "-inf",
        String(now - VISITOR_WINDOW_MS)
    );
    await redisCommand("EXPIRE", RECENT_VISITORS_KEY, String(VISITOR_WINDOW_MS / 1000));
    await redisCommand(
        "SET",
        `pkl:visitor-device:${ip}`,
        JSON.stringify(visitorDevice(request)),
        "EX",
        String(VISITOR_METADATA_TTL_SECONDS)
    );
}

async function accessRequestLimitExceeded(ip) {
    const key = `pkl:access:requests:${ip}`;
    const count = Number(await redisCommand("INCR", key));
    if (count === 1) {
        await redisCommand("EXPIRE", key, String(ACCESS_REQUEST_WINDOW_SECONDS));
    }
    return count > ACCESS_REQUEST_LIMIT;
}

async function pageRequestLimitExceeded(ip) {
    const key = `pkl:page:requests:${ip}`;
    const count = Number(await redisCommand("INCR", key));
    if (count === 1) {
        await redisCommand("EXPIRE", key, String(PAGE_REQUEST_WINDOW_SECONDS));
    }
    return count > PAGE_REQUEST_LIMIT;
}

export default async function middleware(request) {
    // Keep the public site available until Redis is connected; the admin API
    // reports the missing setup and enforcement starts as soon as credentials exist.
    if (!redisIsConfigured()) return next();

    const ip = normalizeIP(visitorIP(request));
    if (!ip) return next();

    try {
        const value = await redisCommand("HGET", "pkl:ip-bans", ip);
        if (value) {
            const ban = typeof value === "string" ? JSON.parse(value) : value;
            const isActive = ban.status === "active" && (
                ban.type === "permanent" ||
                (ban.type === "temporary" && Number(ban.expiresAt) > Date.now())
            );

            if (isActive) {
                return blockedResponse();
            }
        }

        const reason = suspiciousRequestReason(request);
        if (reason) {
            await createTemporaryAutoBan(ip, reason, AUTO_BAN_MS);
            return blockedResponse();
        }

        const pathname = new URL(request.url).pathname.toLowerCase();
        const acceptsHTML = (request.headers.get("accept") || "").toLowerCase().includes("text/html");
        if (request.method === "GET" && acceptsHTML &&
            !pathname.startsWith("/api/") && !pathname.startsWith("/_") &&
            await pageRequestLimitExceeded(ip)) {
            await createTemporaryAutoBan(ip, "Terlalu banyak permintaan halaman dalam satu menit", AUTO_BAN_MS);
            return blockedResponse();
        }

        if (request.method === "GET" && pathname === "/api/access" &&
            await accessRequestLimitExceeded(ip)) {
            await createTemporaryAutoBan(ip, "Spam ke pemeriksaan status akses", AUTO_BAN_MS);
            return blockedResponse();
        }

        if (shouldTrackVisitor(request)) await trackVisitor(ip, request);
        return next();
    } catch {
        return unavailable();
    }
}
