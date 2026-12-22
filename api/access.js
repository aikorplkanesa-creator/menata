export default function handler(req, res) {
    res.setHeader("Cache-Control", "no-store, max-age=0");

    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        res.statusCode = 405;
        res.end();
        return;
    }

    res.statusCode = 204;
    res.end();
}
