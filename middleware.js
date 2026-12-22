import { next } from "@vercel/functions";
import { redisCommand, redisIsConfigured } from "./lib/redis.js";
import { normalizeIP } from "./lib/ip.js";

export const config = { runtime: "nodejs" };

const RECENT_VISITORS_KEY = "pkl:recent-visitors";
const VISITOR_WINDOW_MS = 15 * 60 * 1000;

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

async function trackVisitor(ip) {
    const now = Date.now();
    await redisCommand("ZADD", RECENT_VISITORS_KEY, String(now), ip);
    await redisCommand(
        "ZREMRANGEBYSCORE",
        RECENT_VISITORS_KEY,
        "-inf",
        String(now - VISITOR_WINDOW_MS)
    );
    await redisCommand("EXPIRE", RECENT_VISITORS_KEY, String(VISITOR_WINDOW_MS / 1000));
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
                return new Response(
                    "Akses ke situs ini diblokir oleh administrator.",
                    {
                        status: 403,
                        headers: {
                            "Content-Type": "text/plain; charset=utf-8",
                            "Cache-Control": "no-store"
                        }
                    }
                );
            }
        }

        if (shouldTrackVisitor(request)) await trackVisitor(ip);
        return next();
    } catch {
        return unavailable();
    }
}
