const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

export function redisIsConfigured() {
    return Boolean(REDIS_URL && REDIS_TOKEN);
}

export async function redisCommand(...command) {
    if (!redisIsConfigured()) {
        throw new Error("Redis belum dikonfigurasi.");
    }

    const response = await fetch(REDIS_URL, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${REDIS_TOKEN}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(command),
        cache: "no-store"
    });

    if (!response.ok) {
        throw new Error("Redis tidak dapat dihubungi.");
    }

    const payload = await response.json();
    if (payload.error) {
        throw new Error("Perintah Redis gagal.");
    }

    return payload.result;
}
