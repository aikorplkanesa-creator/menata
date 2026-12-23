import { createHmac, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "pkl_bugbounty_session";
const SESSION_SECONDS = 8 * 60 * 60;

function send(res, status, data) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Pragma", "no-cache");
    res.end(JSON.stringify(data));
}

function getBody(req) {
    if (req.body && typeof req.body === "object") return req.body;
    if (typeof req.body === "string") {
        try { return JSON.parse(req.body); } catch { return {}; }
    }
    return {};
}

function sessionSecret() {
    const secret = process.env.ADMIN_SESSION_SECRET;
    return typeof secret === "string" && secret.length >= 32 ? secret : null;
}

function signature(expiresAt) {
    return createHmac("sha256", sessionSecret())
        .update(`pkl-bugbounty:${expiresAt}`)
        .digest("hex");
}

function readCookie(req) {
    const item = String(req.headers.cookie || "").split(";").map(part => part.trim())
        .find(part => part.startsWith(`${COOKIE_NAME}=`));
    if (!item) return "";
    try { return decodeURIComponent(item.slice(COOKIE_NAME.length + 1)); } catch { return ""; }
}

function isAuthenticated(req) {
    const [expiresText, supplied] = readCookie(req).split(".");
    const expiresAt = Number(expiresText);
    if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !supplied) return false;
    const expected = Buffer.from(signature(expiresAt), "hex");
    const actual = Buffer.from(supplied, "hex");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function setSessionCookie(req, res, value, maxAge) {
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0];
    const secure = forwardedProto === "https" ? "; Secure" : "";
    res.setHeader(
        "Set-Cookie",
        `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/api/bugbounty-auth; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`
    );
}

function passwordMatches(input, expected) {
    const actualDigest = createHmac("sha256", "pkl-bugbounty-password-compare").update(input).digest();
    const expectedDigest = createHmac("sha256", "pkl-bugbounty-password-compare").update(expected).digest();
    return timingSafeEqual(actualDigest, expectedDigest);
}

export default async function handler(req, res) {
    if (!sessionSecret()) {
        return send(res, 503, { error: "ADMIN_SESSION_SECRET belum diatur dengan benar." });
    }
    const password = process.env.BUGBOUNTY_PASSWORD;
    if (typeof password !== "string" || password.length < 12 || password.length > 256) {
        return send(res, 503, { error: "BUGBOUNTY_PASSWORD belum diatur (minimal 12 karakter)." });
    }

    if (req.method === "GET") {
        return send(res, 200, { authenticated: isAuthenticated(req) });
    }
    if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return send(res, 405, { error: "Metode tidak didukung." });
    }

    const body = getBody(req);
    if (body.action === "logout") {
        setSessionCookie(req, res, "", 0);
        return send(res, 200, { ok: true });
    }
    if (body.action !== "login") return send(res, 400, { error: "Aksi tidak dikenal." });

    try {
        const supplied = typeof body.password === "string" ? body.password.slice(0, 256) : "";
        if (!passwordMatches(supplied, password)) {
            return send(res, 401, { error: "Password salah." });
        }

        const expiresAt = Date.now() + SESSION_SECONDS * 1000;
        setSessionCookie(req, res, `${expiresAt}.${signature(expiresAt)}`, SESSION_SECONDS);
        return send(res, 200, { ok: true, authenticated: true });
    } catch {
        return send(res, 503, { error: "Layanan login sedang tidak tersedia." });
    }
}
