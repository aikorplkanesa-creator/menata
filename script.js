
const STORAGE_KEY = "pkl_manager_data_v1";
const BOUNTY_STORAGE_KEY = "pkl_bug_bounty_targets_v1";
const today = () => new Date().toLocaleDateString("en-CA");

const defaultData = {
    budget: 0,
    expenses: [],
    pkl: {
        name: "",
        company: "",
        location: "",
        start: "",
        end: ""
    },
    bans: [],
    adminLogs: []
};

let data = loadData();
let chart = null;
let toastTimer;
let confirmationResolver = null;
let confirmationReturnFocus = null;
let bountyTargets = loadBountyTargets();

function loadData() {
    try {
        const saved = localStorage.getItem(STORAGE_KEY);
        return saved
            ? { ...structuredClone(defaultData), ...JSON.parse(saved) }
            : structuredClone(defaultData);
    } catch {
        return structuredClone(defaultData);
    }
}

function saveData() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
        renderAll();
    } catch {
        notify("Penyimpanan penuh atau tidak tersedia.");
    }
}

function rupiah(value) {
    return "Rp" + Number(value || 0).toLocaleString("id-ID");
}

function escapeHTML(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;"
    })[char]);
}

function notify(message) {
    const toast = document.getElementById("toast");
    toast.textContent = message;
    toast.classList.add("show");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        toast.classList.remove("show");
    }, 2600);
}

function askConfirmation({ title, message, confirmLabel = "Lanjutkan" }) {
    if (confirmationResolver) return Promise.resolve(false);

    const dialog = document.getElementById("confirmationDialog");

    return new Promise(resolve => {
        confirmationResolver = resolve;
        confirmationReturnFocus = document.activeElement;
        document.getElementById("confirmationTitle").textContent = title;
        document.getElementById("confirmationMessage").textContent = message;
        document.getElementById("acceptConfirmation").textContent = confirmLabel;
        dialog.hidden = false;
        document.body.classList.add("confirmation-open");
        document.getElementById("cancelConfirmation").focus();
    });
}

function closeConfirmation(confirmed) {
    if (!confirmationResolver) return;

    const resolve = confirmationResolver;
    const returnFocus = confirmationReturnFocus;
    confirmationResolver = null;
    confirmationReturnFocus = null;
    document.getElementById("confirmationDialog").hidden = true;
    document.body.classList.remove("confirmation-open");
    resolve(confirmed);
    returnFocus?.focus();
}

document.getElementById("cancelConfirmation").addEventListener("click", () => {
    closeConfirmation(false);
});

document.getElementById("acceptConfirmation").addEventListener("click", () => {
    closeConfirmation(true);
});

document.querySelector("[data-close-confirmation]").addEventListener("click", () => {
    closeConfirmation(false);
});

document.addEventListener("keydown", event => {
    const dialog = document.getElementById("confirmationDialog");
    if (dialog.hidden) return;

    if (event.key === "Escape") {
        event.preventDefault();
        closeConfirmation(false);
        return;
    }

    if (event.key !== "Tab") return;

    const focusTargets = [
        document.getElementById("cancelConfirmation"),
        document.getElementById("acceptConfirmation")
    ];
    const activeIndex = focusTargets.indexOf(document.activeElement);

    if (event.shiftKey && activeIndex <= 0) {
        event.preventDefault();
        focusTargets[focusTargets.length - 1].focus();
    } else if (!event.shiftKey && activeIndex === focusTargets.length - 1) {
        event.preventDefault();
        focusTargets[0].focus();
    }
});

// NAVIGATION

function showPage(page, updateURL = true) {
    const section = document.getElementById(page);
    if (!section || !section.classList.contains("page")) return;

    document.querySelectorAll(".page").forEach(section => {
        section.classList.toggle("active", section.id === page);
    });

    document.querySelectorAll(".nav-item[data-page]").forEach(button => {
        button.classList.toggle(
            "active",
            button.dataset.page === page
        );
    });

    const titles = {
        dashboard: "Dashboard",
        transaksi: "Pengeluaran",
        anggaran: "Anggaran",
        pkl: "Informasi PKL",
        laporan: "Laporan",
        bugbounty: "Bug Bounty",
        admin: "Mode Admin"
    };

    document.getElementById("pageTitle").textContent = titles[page];

    if (page === "laporan") renderReport();
    if (page === "bugbounty") void checkBountySession();
    if (page === "admin" && adminAuthenticated) renderAdmin();

    if (updateURL) {
        const url = new URL(window.location.href);
        if (page === "bugbounty") {
            url.pathname = "/Bugbounty";
            url.searchParams.delete("page");
        } else if (page === "admin") {
            url.pathname = "/Admin";
            url.searchParams.delete("page");
        } else {
            if (["/bugbounty", "/admin"].includes(url.pathname.toLowerCase())) url.pathname = "/";
            if (page === "dashboard") {
                url.searchParams.delete("page");
            } else {
                url.searchParams.set("page", page);
            }
        }
        window.history.replaceState(null, "", url);
    }

    closeSidebar();
}

function closeSidebar() {
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebarOverlay").classList.remove("show");
    document.body.classList.remove("sidebar-open");
    document.getElementById("menuToggle").setAttribute("aria-expanded", "false");
}

function toggleSidebar() {
    const isOpen = !document.getElementById("sidebar").classList.contains("open");

    document.getElementById("sidebar").classList.toggle("open", isOpen);
    document.getElementById("sidebarOverlay").classList.toggle("show", isOpen);
    document.body.classList.toggle("sidebar-open", isOpen);
    document.getElementById("menuToggle").setAttribute("aria-expanded", String(isOpen));
}

function openPageFromURL() {
    const requestedPage = new URLSearchParams(window.location.search).get("page");
    const pathname = window.location.pathname.replace(/\/+$/, "").toLowerCase();
    const directPage = pathname === "/admin" ? "admin" : pathname === "/bugbounty" ? "bugbounty" : null;
    const page = requestedPage || directPage;
    const section = page && document.getElementById(page);

    if (section?.classList.contains("page")) {
        showPage(page, false);
    }
}

document.querySelectorAll(".nav-item[data-page]").forEach(button => {
    button.addEventListener("click", () => {
        showPage(button.dataset.page);
    });
});

document.querySelectorAll("[data-page-link]").forEach(button => {
    button.addEventListener("click", () => {
        showPage(button.dataset.pageLink);
    });
});

document.getElementById("menuToggle").addEventListener("click", () => {
    toggleSidebar();
});

document.getElementById("sidebarOverlay").addEventListener("click", closeSidebar);

document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeSidebar();
});

// THEME

function setTheme(dark) {
    document.body.classList.toggle("dark", dark);

    localStorage.setItem("pkl_theme", dark ? "dark" : "light");

    const icon = dark ? "☀" : "☾";

    document.getElementById("themeIcon").textContent = icon;
    document.getElementById("topTheme").textContent = icon;

    if (chart) renderChart();
}

function toggleTheme() {
    setTheme(!document.body.classList.contains("dark"));
}

document.getElementById("themeButton").addEventListener("click", toggleTheme);
document.getElementById("topTheme").addEventListener("click", toggleTheme);

setTheme(false);

// BUG BOUNTY WORKSPACE

function setBountyAccess(authenticated, message = "") {
    const gate = document.getElementById("bountyAccessGate");
    const content = document.getElementById("bountyProtectedContent");
    gate.hidden = authenticated;
    content.hidden = !authenticated;
    document.getElementById("bountyLoginStatus").textContent = message;
    if (authenticated) renderBountyTargets();
}

async function checkBountySession() {
    const status = document.getElementById("bountyLoginStatus");
    status.textContent = "Memeriksa sesi akses...";
    try {
        const response = await fetch("/api/bugbounty-auth", {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store"
        });
        const result = await response.json();
        setBountyAccess(response.ok && result.authenticated === true,
            response.ok ? "" : (result.error || "Masukkan password untuk melanjutkan."));
    } catch {
        setBountyAccess(false, "Layanan login tidak dapat dihubungi. Coba muat ulang halaman.");
    }
}

document.getElementById("bountyLoginForm").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = document.getElementById("bountyLoginButton");
    const status = document.getElementById("bountyLoginStatus");
    button.disabled = true;
    status.textContent = "Memeriksa password...";

    try {
        const response = await fetch("/api/bugbounty-auth", {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "login", password: document.getElementById("bountyPassword").value })
        });
        const result = await response.json();
        if (!response.ok || result.authenticated !== true) {
            status.textContent = result.error || "Password tidak diterima.";
            return;
        }
        form.reset();
        setBountyAccess(true);
    } catch {
        status.textContent = "Layanan login tidak dapat dihubungi. Coba lagi.";
    } finally {
        button.disabled = false;
    }
});

document.getElementById("bountyLogout").addEventListener("click", async () => {
    try {
        await fetch("/api/bugbounty-auth", {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "logout" })
        });
    } finally {
        setBountyAccess(false, "Halaman dikunci. Masukkan password untuk membuka lagi.");
        document.getElementById("bountyPassword").focus();
    }
});

function loadBountyTargets() {
    try {
        const stored = JSON.parse(localStorage.getItem(BOUNTY_STORAGE_KEY) || "[]");
        if (!Array.isArray(stored)) return [];

        return stored.flatMap(item => {
            if (!item || typeof item.id !== "string" || typeof item.origin !== "string" ||
                typeof item.scope !== "string") return [];
            try {
                return [{
                    id: item.id,
                    ...normalizeBountyTarget(item.origin),
                    scope: item.scope.slice(0, 500)
                }];
            } catch {
                return [];
            }
        });
    } catch {
        return [];
    }
}

function saveBountyTargets() {
    try {
        localStorage.setItem(BOUNTY_STORAGE_KEY, JSON.stringify(bountyTargets));
        return true;
    } catch {
        notify("Target tidak dapat disimpan di browser ini.");
        return false;
    }
}

function normalizeBountyTarget(value) {
    const input = value.trim();
    const candidate = /^https?:\/\//i.test(input) ? input : `https://${input}`;
    const url = new URL(candidate);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !url.hostname) {
        throw new Error("Masukkan URL HTTP atau HTTPS yang valid.");
    }
    const hostname = url.hostname;
    const validHostname = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i.test(hostname);
    const validIPv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
    const validIPv6 = /^\[[0-9a-f:.]+\]$/i.test(hostname);
    if (!validHostname && !validIPv4 && !validIPv6) {
        throw new Error("Nama host atau alamat IP target tidak valid.");
    }
    return { origin: url.origin, hostname: url.hostname };
}

function bountyScopePaths(origin) {
    const level = document.getElementById("bountyTestLevel").value;
    if (level !== "advanced") return [];

    const paths = document.getElementById("bountyPaths").value
        .split(/\r?\n/)
        .map(path => path.trim())
        .filter(Boolean);
    if (paths.length > 3) throw new Error("Maksimal tiga jalur tambahan.");

    return paths.map(path => {
        const url = new URL(path, origin);
        if (!path.startsWith("/") || path.startsWith("//") || url.origin !== origin || url.search || url.hash) {
            throw new Error("Masukkan jalur relatif dalam scope, misalnya /halaman-uji.");
        }
        return url.pathname;
    });
}

function quoteShellArgument(value, shell) {
    const text = String(value);
    if (shell === "bash") return "'" + text.replace(/'/g, "'\\''") + "'";
    return "'" + text.replace(/'/g, "''") + "'";
}

function bountyWordlistPath(id, label, shell) {
    const path = document.getElementById(id).value.trim();
    if (!path || path.length > 300 || !/^[A-Za-z0-9_./:\\ -]+$/.test(path)) {
        throw new Error(`Isi path ${label} yang valid tanpa karakter khusus.`);
    }
    if (shell === "powershell" && !path.startsWith("/")) {
        throw new Error(`Untuk PowerShell/WSL, gunakan path Linux absolut untuk ${label}, misalnya /mnt/c/Users/Nama/daftar.txt.`);
    }
    return quoteShellArgument(path, shell);
}

function buildBountyCommands(target) {
    const tool = document.getElementById("bountyTool").value;
    const level = document.getElementById("bountyTestLevel").value;
    const shell = document.getElementById("bountyShell").value;
    const wait = shell === "bash" ? "sleep 1" : "Start-Sleep -Seconds 1";
    const joinWithDelay = lines => lines.join(`\n${wait}\n`);
    const host = target.hostname;

    if (tool === "http") {
        const requests = [
            { method: "HEAD", path: "/" },
            { method: "GET", path: "/.well-known/security.txt" }
        ];
        if (level === "medium" || level === "advanced") {
            requests.push(
                { method: "GET", path: "/robots.txt" },
                { method: "HEAD", path: "/sitemap.xml" },
                { method: "OPTIONS", path: "/" }
            );
        }
        if (level === "advanced") {
            for (const path of bountyScopePaths(target.origin)) {
                requests.push({ method: "HEAD", path });
            }
        }

        const curl = shell === "bash" ? "curl" : "curl.exe";
        const discardBody = shell === "bash" ? "/dev/null" : "NUL";
        const lines = requests.map(({ method, path }) => {
            const args = method === "HEAD"
                ? "-I -sS"
                : method === "OPTIONS"
                    ? `-sS -X OPTIONS -D - -o ${discardBody}`
                    : "-sS --max-filesize 262144";
            return `${curl} ${args} --max-time 10 --max-redirs 0 ${quoteShellArgument(`${target.origin}${path}`, shell)}`;
        });
        return joinWithDelay(lines);
    }

    if (tool === "dig") {
        const recordTypes = level === "light"
            ? ["A"]
            : level === "medium"
                ? ["A", "AAAA", "MX", "NS", "TXT"]
                : ["A", "AAAA", "MX", "NS", "TXT", "CAA", "SOA"];
        return joinWithDelay(recordTypes.map(type => `dig +time=5 +tries=1 ${quoteShellArgument(host, shell)} ${type}`));
    }

    if (tool === "whois") return `whois ${quoteShellArgument(host, shell)}`;

    if (tool === "amass") {
        if (host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host)) {
            throw new Error("Amass memerlukan nama domain, bukan alamat IP.");
        }
        const prefix = shell === "powershell" ? "wsl " : "";
        return `${prefix}amass enum -active -d ${quoteShellArgument(host, shell)}`;
    }

    if (["subfinder", "gau"].includes(tool)) {
        if (host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host)) {
            throw new Error("Subfinder dan gau memerlukan nama domain, bukan alamat IP.");
        }
        const prefix = shell === "powershell" ? "wsl " : "";
        if (tool === "subfinder") {
            return `${prefix}subfinder -d ${quoteShellArgument(host, shell)} -silent`;
        }
        return `${prefix}gau ${quoteShellArgument(host, shell)}`;
    }

    if (tool === "whatweb") {
        return `whatweb --aggression=1 ${quoteShellArgument(target.origin, shell)}`;
    }

    if (tool === "katana") {
        const settings = level === "light"
            ? { depth: 1, requestsPerMinute: 15, duration: "30s" }
            : level === "medium"
                ? { depth: 2, requestsPerMinute: 30, duration: "1m" }
                : { depth: 3, requestsPerMinute: 60, duration: "2m" };
        const prefix = shell === "powershell" ? "wsl " : "";
        return `${prefix}katana -u ${quoteShellArgument(target.origin, shell)} -fs fqdn -d ${settings.depth} -c 1 -p 1 -rl 1 -rlm ${settings.requestsPerMinute} -ct ${settings.duration} -mrs 262144 -timeout 10`;
    }

    if (tool === "httpx") {
        return `httpx -u ${quoteShellArgument(target.origin, shell)} -status-code -title -tech-detect -web-server -threads 1 -rate-limit 1 -timeout 10 -retries 0 -no-fallback-scheme -silent`;
    }

    if (tool === "nmap") {
        if (level === "light") {
            return `nmap -sV --version-light -p 80,443 -T2 --max-retries 1 --scan-delay 1s --host-timeout 2m ${quoteShellArgument(host, shell)}`;
        }
        const ports = level === "medium" ? 100 : 1000;
        return `nmap -sV --version-light --top-ports ${ports} -T2 --max-retries 1 --scan-delay 1s --host-timeout 5m ${quoteShellArgument(host, shell)}`;
    }

    if (tool === "nuclei") {
        return `nuclei -u ${quoteShellArgument(target.origin, shell)} -type http,ssl -tags misconfig,exposure,ssl -severity info,low -exclude-tags dos,fuzz,bruteforce,brute-force,intrusive -rl 1 -c 1 -bs 1 -timeout 10 -retries 0 -no-interactsh -disable-unsigned-templates -silent`;
    }

    if (tool === "sqlmap") {
        let endpoint;
        try {
            endpoint = new URL(document.getElementById("bountySQLURL").value.trim());
        } catch {
            throw new Error("Isi URL endpoint uji yang memiliki parameter query.");
        }
        const parameter = document.getElementById("bountySQLParam").value.trim();
        if (endpoint.origin !== target.origin || endpoint.username || endpoint.password ||
            !/^[A-Za-z0-9_.-]{1,80}$/.test(parameter) || !endpoint.searchParams.has(parameter) || endpoint.hash) {
            throw new Error("URL harus satu host target dengan parameter yang kamu pilih, misalnya ?id=1.");
        }
        return `sqlmap -u ${quoteShellArgument(endpoint.href, shell)} -p ${quoteShellArgument(parameter, shell)} --batch --risk=1 --level=1 --technique=BEU --threads=1 --delay=1 --timeout=10 --retries=0`;
    }

    if (tool === "testssl") {
        return `testssl.sh --fast ${quoteShellArgument(`${host}:443`, shell)}`;
    }

    if (["ffuf", "feroxbuster", "x8"].includes(tool)) {
        const wordlist = bountyWordlistPath("bountyWordlist", "wordlist", shell);
        const seconds = level === "light" ? 30 : level === "medium" ? 60 : 120;
        const prefix = shell === "powershell" ? "wsl " : "";
        const timeout = `${prefix}timeout ${seconds}s`;
        const url = quoteShellArgument(`${target.origin}/`, shell);

        if (tool === "ffuf") {
            return `${prefix}ffuf -w ${wordlist} -u ${quoteShellArgument(`${target.origin}/FUZZ`, shell)} -t 1 -rate 1 -maxtime ${seconds} -sa -noninteractive`;
        }
        if (tool === "feroxbuster") {
            return `${timeout} feroxbuster -u ${url} -w ${wordlist} --threads 1 --rate-limit 1 --time-limit ${seconds}s --no-recursion`;
        }
        return `${timeout} x8 -u ${url} -w ${wordlist} -c 1 -d 1000 --timeout 10`;
    }

    if (tool === "arjun") {
        const seconds = level === "light" ? 30 : level === "medium" ? 60 : 120;
        const prefix = shell === "powershell" ? "wsl " : "";
        return `${prefix}timeout ${seconds}s arjun -u ${quoteShellArgument(`${target.origin}/`, shell)} --stable`;
    }

    if (["puredns", "shuffledns"].includes(tool)) {
        if (host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host)) {
            throw new Error("Enumerasi subdomain memerlukan domain, bukan alamat IP.");
        }
        const wordlist = bountyWordlistPath("bountyWordlist", "wordlist subdomain", shell);
        const resolvers = bountyWordlistPath("bountyResolvers", "file resolver", shell);
        const seconds = level === "light" ? 30 : level === "medium" ? 60 : 120;
        const prefix = shell === "powershell" ? "wsl " : "";
        const timeout = `${prefix}timeout ${seconds}s`;
        if (tool === "puredns") {
            return `${timeout} puredns bruteforce ${wordlist} ${quoteShellArgument(host, shell)} -r ${resolvers} --rate-limit 100`;
        }
        return `${timeout} shuffledns -d ${quoteShellArgument(host, shell)} -w ${wordlist} -r ${resolvers} -mode bruteforce -t 1 -retries 0`;
    }

    return "Pilih tool untuk membuat perintah.";
}

function renderBountyTargets(selectedId = "") {
    const select = document.getElementById("bountyTargetSelect");
    const list = document.getElementById("bountyTargetList");
    const previousId = selectedId || select.value;

    select.innerHTML = bountyTargets.length
        ? bountyTargets.map(target => `<option value="${escapeHTML(target.id)}">${escapeHTML(target.origin)}</option>`).join("")
        : `<option value="">Belum ada target</option>`;
    select.disabled = bountyTargets.length === 0;
    list.innerHTML = bountyTargets.length
        ? bountyTargets.map(target => `
            <div class="bounty-target-item">
                <div><strong>${escapeHTML(target.origin)}</strong><small>${escapeHTML(target.scope)}</small></div>
                <button class="delete-btn" type="button" data-bounty-remove="${escapeHTML(target.id)}">Hapus</button>
            </div>
        `).join("")
        : `<p class="empty">Belum ada target yang disimpan.</p>`;

    const selected = bountyTargets.find(target => target.id === previousId) || bountyTargets[0];
    if (!selected) {
        document.getElementById("bountyTools").hidden = true;
        document.getElementById("copyBountyCommands").disabled = true;
        document.getElementById("bountyScopeNote").textContent =
            "Tambahkan target dengan scope yang diizinkan untuk membuka alat bantu.";
        return;
    }

    select.value = selected.id;
    document.getElementById("bountyTools").hidden = false;
    document.getElementById("bountyScopeNote").textContent = `Scope: ${selected.scope}`;
    const tool = document.getElementById("bountyTool").value;
    document.getElementById("bountySQLFields").hidden = tool !== "sqlmap";
    const wordlistTools = ["ffuf", "feroxbuster", "x8", "puredns", "shuffledns"];
    const resolverTools = ["puredns", "shuffledns"];
    document.getElementById("bountyWordlistGroup").hidden = !wordlistTools.includes(tool);
    document.getElementById("bountyResolverGroup").hidden = !resolverTools.includes(tool);
    document.getElementById("bountyLevelGroup").hidden = ![
        "http", "dig", "katana", "nmap", "ffuf", "feroxbuster", "arjun", "x8", "puredns", "shuffledns"
    ].includes(tool);
    document.getElementById("bountyPathGroup").hidden = tool !== "http" ||
        document.getElementById("bountyTestLevel").value !== "advanced";

    const toolNotices = {
        http: "Maksimal delapan permintaan HTTP baca, dengan jeda satu detik.",
        dig: "Permintaan DNS terbatas dan baca-saja; level berat memeriksa tujuh tipe record.",
        whois: "Satu pencarian informasi registrasi domain.",
        amass: "Enumerasi aset aktif untuk satu domain. Pastikan program secara eksplisit mengizinkannya; hasil temuan belum tentu masuk scope.",
        subfinder: "Enumerasi pasif dari sumber publik. Subdomain yang ditemukan belum tentu termasuk scope; jangan lanjutkan pengujian sebelum memeriksa daftar scope program.",
        gau: "Mengambil URL yang sudah tercatat di arsip publik; hasil lama bisa berisi endpoint yang sudah tidak berlaku. Periksa scope sebelum menguji URL.",
        whatweb: "Fingerprint ringan dengan satu target. Pastikan program mengizinkan pemeriksaan otomatis.",
        katana: "Crawling aktif satu host dengan concurrency 1, maksimal 1 request/detik, 15–60 request/menit, depth 1–3, dan durasi maksimal 2 menit. Jalankan hanya jika crawling diizinkan.",
        httpx: "Memeriksa satu URL untuk status HTTP, judul, teknologi, dan server; maksimal 1 request/detik, satu thread, dan tanpa fallback skema.",
        nmap: "Port scan dapat dilarang oleh program. Level berat hanya memakai 1.000 TCP port umum dengan jeda dan percobaan terbatas.",
        nuclei: "Template HTTP/TLS terbatas ke misconfig, exposure, dan ssl; severity info/low; maksimal 1 request/detik; tanpa OAST, fuzzing, atau template unsigned. Ini tetap mengirim request aktif dan perlu izin program.",
        sqlmap: "Mengirim payload deteksi ke satu parameter. Hanya risk/level 1 dan teknik BEU; jangan jalankan jika program melarang payload.",
        ffuf: "Fuzzing direktori satu host, concurrency 1 dan 1 request/detik; berhenti otomatis setelah 30–120 detik atau saat mendeteksi banyak 403/429. Gunakan wordlist kecil dan scope yang mengizinkan fuzzing.",
        feroxbuster: "Discovery konten satu host, 1 thread, 1 request/detik, tanpa rekursi, dan batas 30–120 detik. Pastikan program mengizinkan fuzzing direktori.",
        arjun: "Mencari nama parameter pada satu URL dengan mode stabil dan batas 30–120 detik. Hanya untuk URL yang program izinkan diuji.",
        x8: "Mencari parameter pada satu URL, concurrency 1, jeda satu detik, dan batas 30–120 detik.",
        puredns: "Enumerasi DNS aktif untuk domain target yang disimpan, dibatasi 100 query/detik dan 30–120 detik. Hasil subdomain bukan otomatis masuk scope.",
        shuffledns: "Enumerasi DNS aktif untuk satu domain, satu worker, tanpa retry, dan batas 30–120 detik. Gunakan wordlist kecil; hasil subdomain bukan otomatis masuk scope.",
        testssl: "Pemeriksaan konfigurasi TLS; gunakan hanya pada host HTTPS in-scope."
    };
    const linuxTools = ["dig", "whois", "amass", "subfinder", "gau", "whatweb", "katana", "testssl", "ffuf", "feroxbuster", "arjun", "x8", "puredns", "shuffledns"];
    const platformNote = linuxTools.includes(tool) && document.getElementById("bountyShell").value === "powershell"
        ? " Tool ini biasanya perlu dipasang di Kali/WSL atau tersedia di PATH."
        : " Pastikan tool tersedia di terminal yang dipilih.";
    document.getElementById("bountyToolNotice").textContent = `${toolNotices[tool] || ""}${platformNote}`;

    const dnsLink = document.getElementById("bountyDNSLink");
    dnsLink.href = `https://dns.google/query?name=${encodeURIComponent(selected.hostname)}&type=A`;
    document.getElementById("bountyCertLink").href =
        `https://crt.sh/?q=${encodeURIComponent(`%.${selected.hostname}`)}`;
    document.getElementById("bountyRobotsLink").href = `${selected.origin}/robots.txt`;
    document.getElementById("bountySecurityLink").href = `${selected.origin}/.well-known/security.txt`;

    const level = document.getElementById("bountyTestLevel").value;
    document.getElementById("bountyPathGroup").hidden = tool !== "http" || level !== "advanced";
    try {
        document.getElementById("bountyCommands").textContent = buildBountyCommands(selected);
        document.getElementById("copyBountyCommands").disabled = false;
    } catch (error) {
        document.getElementById("bountyCommands").textContent = error.message;
        document.getElementById("copyBountyCommands").disabled = true;
    }
}

document.getElementById("bountyTargetForm").addEventListener("submit", event => {
    event.preventDefault();

    try {
        const target = normalizeBountyTarget(document.getElementById("bountyTargetURL").value);
        const scope = document.getElementById("bountyScope").value.trim();
        if (!scope) throw new Error("Isi catatan scope program terlebih dahulu.");

        let savedTarget = bountyTargets.find(item => item.origin === target.origin);
        if (savedTarget) {
            savedTarget.scope = scope;
        } else {
            savedTarget = { id: crypto.randomUUID(), ...target, scope };
            bountyTargets.push(savedTarget);
        }

        if (!saveBountyTargets()) return;
        event.target.reset();
        renderBountyTargets(savedTarget.id);
        notify("Target tersimpan di browser ini.");
    } catch (error) {
        notify(error.message || "URL target tidak valid.");
    }
});

document.getElementById("bountyTargetSelect").addEventListener("change", event => {
    renderBountyTargets(event.target.value);
});

for (const id of ["bountyTool", "bountyTestLevel", "bountyShell"]) {
    document.getElementById(id).addEventListener("change", () => {
        renderBountyTargets(document.getElementById("bountyTargetSelect").value);
    });
}

for (const id of ["bountyPaths", "bountySQLURL", "bountySQLParam", "bountyWordlist", "bountyResolvers"]) {
    document.getElementById(id).addEventListener("input", () => {
        renderBountyTargets(document.getElementById("bountyTargetSelect").value);
    });
}

document.getElementById("bountyTargetList").addEventListener("click", async event => {
    const button = event.target.closest("[data-bounty-remove]");
    if (!button) return;

    const confirmed = await askConfirmation({
        title: "Hapus target tersimpan?",
        message: "Target ini akan dihapus dari daftar browser ini.",
        confirmLabel: "Hapus target"
    });
    if (!confirmed) return;

    const removedId = button.dataset.bountyRemove;
    bountyTargets = bountyTargets.filter(target => target.id !== removedId);
    if (saveBountyTargets()) {
        renderBountyTargets();
        notify("Target berhasil dihapus.");
    }
});

document.getElementById("copyBountyCommands").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(document.getElementById("bountyCommands").textContent);
        notify("Perintah pemeriksaan ringan disalin.");
    } catch {
        notify("Clipboard tidak tersedia. Salin perintah dari kotak teks.");
    }
});

// DATE

document.getElementById("currentDate").textContent =
    new Date().toLocaleDateString("id-ID", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric"
    });

document.getElementById("expenseDate").value = today();

// EXPENSE

document.getElementById("expenseForm").addEventListener("submit", event => {
    event.preventDefault();

    const description = document.getElementById("description").value.trim();
    const amount = Number(document.getElementById("amount").value);
    const category = document.getElementById("category").value;
    const date = document.getElementById("expenseDate").value;

    if (!description || !Number.isSafeInteger(amount) || amount <= 0 || !date) {
        notify("Periksa kembali data pengeluaran.");
        return;
    }

    data.expenses.push({
        id: crypto.randomUUID(),
        description,
        amount,
        category,
        date,
        createdAt: new Date().toISOString()
    });

    saveData();

    event.target.reset();
    document.getElementById("expenseDate").value = today();

    notify("Pengeluaran berhasil disimpan.");
});

async function deleteExpense(id) {
    const confirmed = await askConfirmation({
        title: "Hapus transaksi?",
        message: "Transaksi ini akan dihapus dari catatan pengeluaran.",
        confirmLabel: "Hapus transaksi"
    });
    if (!confirmed) return;

    data.expenses = data.expenses.filter(item => item.id !== id);

    saveData();
    notify("Transaksi berhasil dihapus.");
}

document.getElementById("clearTransactions").addEventListener("click", async () => {
    if (!data.expenses.length) {
        notify("Belum ada transaksi.");
        return;
    }

    const confirmed = await askConfirmation({
        title: "Hapus semua transaksi?",
        message: "Semua catatan pengeluaran akan dihapus dan tindakan ini tidak dapat dibatalkan.",
        confirmLabel: "Hapus semua"
    });
    if (!confirmed) return;

    data.expenses = [];
    saveData();
    notify("Semua transaksi telah dihapus.");
});

// BUDGET

document.getElementById("budgetForm").addEventListener("submit", event => {
    event.preventDefault();

    const value = Number(document.getElementById("budgetInput").value);

    if (!Number.isSafeInteger(value) || value < 0) {
        notify("Anggaran tidak valid.");
        return;
    }

    data.budget = value;
    saveData();
    notify("Anggaran berhasil diperbarui.");
});

document.getElementById("deleteBudget").addEventListener("click", async () => {
    if (data.budget <= 0) return;

    const confirmed = await askConfirmation({
        title: "Hapus anggaran?",
        message: "Anggaran akan dihapus. Catatan pengeluaran tetap tersimpan.",
        confirmLabel: "Hapus anggaran"
    });
    if (!confirmed) return;

    data.budget = 0;
    saveData();
    notify("Anggaran dihapus. Catatan pengeluaran tetap tersimpan.");
});

// PKL

document.getElementById("pklForm").addEventListener("submit", event => {
    event.preventDefault();

    const start = document.getElementById("startDate").value;
    const end = document.getElementById("endDate").value;

    if (start && end && end < start) {
        notify("Tanggal selesai tidak boleh sebelum tanggal mulai.");
        return;
    }

    data.pkl = {
        name: document.getElementById("studentName").value.trim(),
        company: document.getElementById("companyName").value.trim(),
        location: document.getElementById("location").value.trim(),
        start,
        end
    };

    saveData();
    notify("Informasi PKL berhasil disimpan.");
});

function getDuration() {
    const { start, end } = data.pkl;

    if (!start || !end || end < start) {
        return { total: 0, passed: 0, remaining: 0, percent: 0 };
    }

    const startDate = new Date(start + "T00:00:00");
    const endDate = new Date(end + "T00:00:00");
    const current = new Date(today() + "T00:00:00");

    const total = Math.floor((endDate - startDate) / 86400000) + 1;

    const passed = Math.max(
        0,
        Math.min(total, Math.floor((current - startDate) / 86400000) + 1)
    );

    const remaining = Math.max(0, total - passed);
    const percent = total ? (passed / total) * 100 : 0;

    return { total, passed, remaining, percent };
}

document.getElementById("openLocation").addEventListener("click", () => {
    if (!data.pkl.location) {
        notify("Lokasi PKL belum diatur.");
        return;
    }

    const url = "https://www.google.com/maps/search/?api=1&query=" +
        encodeURIComponent(data.pkl.location);

    window.open(url, "_blank", "noopener,noreferrer");
});

// RENDER DASHBOARD

function getTotalExpense() {
    return data.expenses.reduce((sum, item) => sum + Number(item.amount), 0);
}

function renderDashboard() {
    const total = getTotalExpense();
    const remaining = data.budget - total;

    document.getElementById("totalBudget").textContent = rupiah(data.budget);
    document.getElementById("totalExpense").textContent = rupiah(total);
    document.getElementById("remainingBudget").textContent = data.budget > 0
        ? rupiah(remaining)
        : "Belum diatur";
    document.getElementById("totalTransactions").textContent = data.expenses.length;

    document.getElementById("dashCompany").textContent =
        data.pkl.company || "Belum diatur";

    document.getElementById("dashLocation").textContent =
        data.pkl.location || "Belum diatur";

    document.getElementById("dashStart").textContent =
        data.pkl.start || "-";

    document.getElementById("dashEnd").textContent =
        data.pkl.end || "-";

    const duration = getDuration();

    document.getElementById("dashDuration").textContent =
        duration.total + " hari";

    const recent = [...data.expenses]
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, 5);

    document.getElementById("recentTable").innerHTML = recent.length
        ? recent.map(item => `
            <tr>
                <td>${escapeHTML(item.date)}</td>
                <td>${escapeHTML(item.description)}</td>
                <td>${escapeHTML(item.category)}</td>
                <td class="amount-text">${rupiah(item.amount)}</td>
            </tr>
        `).join("")
        : `<tr><td colspan="4" class="empty">Belum ada transaksi.</td></tr>`;

    renderChart();
}

// TRANSACTION TABLE

function renderExpenses() {
    const sorted = [...data.expenses]
        .sort((a, b) => b.date.localeCompare(a.date));

    document.getElementById("expenseTable").innerHTML = sorted.length
        ? sorted.map(item => `
            <tr>
                <td>${escapeHTML(item.date)}</td>
                <td>${escapeHTML(item.description)}</td>
                <td>${escapeHTML(item.category)}</td>
                <td class="amount-text">${rupiah(item.amount)}</td>
                <td>
                    <button class="delete-btn"
                        data-delete="${escapeHTML(item.id)}">
                        Hapus
                    </button>
                </td>
            </tr>
        `).join("")
        : `<tr><td colspan="5" class="empty">Belum ada pengeluaran.</td></tr>`;
}

// CHART

function parseChartDate(value) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return null;

    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Number.isNaN(date.getTime()) || chartDateKey(date) !== value ? null : date;
}

function chartDateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function shiftChartDate(value, days) {
    const date = parseChartDate(value);
    if (!date) return value;
    date.setDate(date.getDate() + days);
    return chartDateKey(date);
}

function formatChartDate(value, options) {
    const date = parseChartDate(value);
    return date
        ? date.toLocaleDateString("id-ID", options)
        : String(value || "");
}

function renderChart() {
    const canvas = document.getElementById("financeChart");
    if (!canvas) return;

    const grouped = new Map();

    data.expenses.forEach(item => {
        if (!parseChartDate(item.date)) return;

        const amount = Number(item.amount);
        if (!Number.isFinite(amount)) return;

        grouped.set(item.date, (grouped.get(item.date) || 0) + amount);
    });

    const expenseDates = [...grouped.keys()].sort();
    let labels = ["Belum ada data"];
    let values = [0];

    if (expenseDates.length) {
        let firstDate = expenseDates[0];
        const lastExpenseDate = expenseDates[expenseDates.length - 1];
        const endDate = lastExpenseDate > today() ? lastExpenseDate : today();

        // Give a single-day chart some context so spending can be compared with zero-spend days.
        if (firstDate === endDate) firstDate = shiftChartDate(endDate, -6);

        labels = [];
        for (let date = firstDate; date <= endDate; date = shiftChartDate(date, 1)) {
            labels.push(date);
        }
        values = labels.map(date => grouped.get(date) || 0);
    }

    const dark = document.body.classList.contains("dark");

    if (chart) chart.destroy();

    chart = new Chart(canvas, {
        type: "line",
        data: {
            labels,
            datasets: [{
                label: "Pengeluaran",
                data: values,
                borderColor: "#4263eb",
                backgroundColor: "rgba(66,99,235,.12)",
                fill: true,
                tension: .35,
                pointRadius: values.length === 1 ? 4 : 0,
                pointHoverRadius: 6,
                pointHitRadius: 12,
                pointBackgroundColor: "#4263eb"
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: "nearest",
                axis: "x",
                intersect: false
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        title: items => items.length
                            ? formatChartDate(items[0].label, {
                                weekday: "long",
                                day: "numeric",
                                month: "long",
                                year: "numeric"
                            })
                            : "",
                        label: context => `Pengeluaran: ${rupiah(context.parsed.y)}`
                    }
                }
            },
            scales: {
                x: {
                    ticks: {
                        color: dark ? "#a0acc0" : "#8992a5",
                        autoSkip: true,
                        maxTicksLimit: 8,
                        callback(value) {
                            return formatChartDate(this.getLabelForValue(value), {
                                day: "numeric",
                                month: "short"
                            });
                        }
                    },
                    grid: { display: false }
                },
                y: {
                    beginAtZero: true,
                    ticks: {
                        color: dark ? "#a0acc0" : "#8992a5",
                        callback: value => "Rp" + value.toLocaleString("id-ID")
                    },
                    grid: {
                        color: dark ? "#303c50" : "#e8ebf2"
                    }
                }
            }
        }
    });
}

// BUDGET RENDER

function renderBudget() {
    const total = getTotalExpense();
    const remaining = data.budget - total;

    const percentage = data.budget > 0
        ? (total / data.budget) * 100
        : 0;

    document.getElementById("budgetInput").value = data.budget;
    document.getElementById("budgetSummary").textContent = rupiah(data.budget);
    document.getElementById("usedSummary").textContent = rupiah(total);
    document.getElementById("budgetRemaining").textContent =
        data.budget > 0 ? "Sisa " + rupiah(remaining) : "Anggaran belum diatur";
    document.getElementById("deleteBudget").disabled = data.budget <= 0;

    document.getElementById("budgetPercentage").textContent =
        percentage.toFixed(1) + "% digunakan";

    document.getElementById("budgetProgress").style.width =
        Math.min(percentage, 100) + "%";

    const warning = document.getElementById("budgetWarning");

    if (data.budget === 0) {
        warning.textContent = "Silakan tentukan anggaran terlebih dahulu.";
    } else if (total > data.budget) {
        warning.textContent = "Peringatan: Pengeluaran sudah melebihi anggaran!";
    } else if (percentage >= 80) {
        warning.textContent = "Perhatian: Anggaran hampir habis.";
    } else {
        warning.textContent = "Penggunaan anggaran masih dalam batas.";
    }
}

// PKL RENDER

function renderPKL() {
    const p = data.pkl;
    const duration = getDuration();

    document.getElementById("studentName").value = p.name;
    document.getElementById("companyName").value = p.company;
    document.getElementById("location").value = p.location;
    document.getElementById("startDate").value = p.start;
    document.getElementById("endDate").value = p.end;

    document.getElementById("durationTotal").textContent =
        duration.total + " Hari";

    document.getElementById("durationPassed").textContent =
        duration.passed + " Hari";

    document.getElementById("durationRemaining").textContent =
        duration.remaining + " Hari";

    document.getElementById("pklProgress").style.width =
        duration.percent + "%";

    document.getElementById("pklProgressText").textContent =
        duration.total
            ? duration.percent.toFixed(1) + "% perjalanan PKL telah berjalan."
            : "Silakan isi tanggal mulai dan selesai PKL.";
}

// REPORT

function renderReport() {
    const total = getTotalExpense();

    document.getElementById("reportExpense").textContent = rupiah(total);
    document.getElementById("reportCount").textContent = data.expenses.length;

    const rows = [...data.expenses]
        .sort((a, b) => a.date.localeCompare(b.date));

    document.getElementById("reportPreview").innerHTML = `
        <h3>LAPORAN KEUANGAN PKL</h3>
        <p>Nama: ${escapeHTML(data.pkl.name || "-")}</p>
        <p>Perusahaan: ${escapeHTML(data.pkl.company || "-")}</p>
        <p>Lokasi: ${escapeHTML(data.pkl.location || "-")}</p>
        <p>Periode: ${escapeHTML(data.pkl.start || "-")} sampai
        ${escapeHTML(data.pkl.end || "-")}</p>
        <hr>
        <p>Total Anggaran: ${rupiah(data.budget)}</p>
        <p>Total Pengeluaran: ${rupiah(total)}</p>
        <p>Sisa Anggaran: ${rupiah(data.budget - total)}</p>
        <br>
        <table>
            <thead>
                <tr>
                    <th>Tanggal</th>
                    <th>Keterangan</th>
                    <th>Kategori</th>
                    <th>Nominal</th>
                </tr>
            </thead>
            <tbody>
                ${rows.length ? rows.map(item => `
                    <tr>
                        <td>${escapeHTML(item.date)}</td>
                        <td>${escapeHTML(item.description)}</td>
                        <td>${escapeHTML(item.category)}</td>
                        <td>${rupiah(item.amount)}</td>
                    </tr>
                `).join("") : `
                    <tr><td colspan="4">Belum ada transaksi.</td></tr>
                `}
            </tbody>
        </table>
    `;
}

// EXPORT JSON

function downloadFile(content, filename, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);

    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.getElementById("exportJSON").addEventListener("click", () => {
    downloadFile(
        JSON.stringify(data, null, 2),
        "backup-pkl.json",
        "application/json"
    );

    notify("Backup JSON berhasil dibuat.");
});

// EXPORT CSV

document.getElementById("exportCSV").addEventListener("click", () => {
    const rows = [
        ["Tanggal", "Keterangan", "Kategori", "Nominal"],
        ...data.expenses.map(item => [
            item.date,
            item.description,
            item.category,
            item.amount
        ])
    ];

    const csv = rows.map(row =>
        row.map(value => {
            let text = String(value).replace(/"/g, '""');

            if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;

            return `"${text}"`;
        }).join(",")
    ).join("\r\n");

    downloadFile(
        "\uFEFF" + csv,
        "laporan-pengeluaran-pkl.csv",
        "text/csv;charset=utf-8"
    );

    notify("File CSV berhasil dibuat.");
});

// IMPORT JSON

document.getElementById("importButton").addEventListener("click", () => {
    document.getElementById("importFile").click();
});

document.getElementById("importFile").addEventListener("change", async event => {
    const file = event.target.files[0];

    if (!file) return;

    try {
        const imported = JSON.parse(await file.text());

        if (
            !imported ||
            typeof imported !== "object" ||
            !Array.isArray(imported.expenses) ||
            typeof imported.pkl !== "object" ||
            !Array.isArray(imported.bans) ||
            !Number.isSafeInteger(imported.budget) ||
            imported.budget < 0
        ) {
            throw new Error("Format tidak valid");
        }

        const validExpenses = imported.expenses.every(item =>
            item &&
            typeof item.id === "string" &&
            typeof item.description === "string" &&
            Number.isSafeInteger(item.amount) &&
            item.amount > 0 &&
            typeof item.category === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(item.date)
        );

        if (!validExpenses) throw new Error("Data transaksi tidak valid");

        const confirmed = await askConfirmation({
            title: "Pulihkan backup?",
            message: "Data saat ini akan digantikan oleh data dari file backup.",
            confirmLabel: "Pulihkan backup"
        });
        if (!confirmed) return;

        data = {
            ...structuredClone(defaultData),
            ...imported
        };

        saveData();
        notify("Backup berhasil dipulihkan.");

    } catch {
        notify("File backup tidak valid.");
    } finally {
        event.target.value = "";
    }
});

// PRINT

document.getElementById("printReport").addEventListener("click", () => {
    renderReport();
    window.print();
});

// ADMIN SYSTEM

let adminAuthenticated = false;

async function callAdminAPI(method, payload) {
    const response = await fetch("/api/admin", {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
        body: method === "POST" ? JSON.stringify(payload || {}) : undefined
    });

    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(result.error || "Permintaan admin gagal.");
        error.status = response.status;
        throw error;
    }

    return result;
}

function showAdminLogin() {
    adminAuthenticated = false;
    document.getElementById("adminLogin").hidden = false;
    document.getElementById("adminDashboard").hidden = true;
}

document.getElementById("adminLoginForm").addEventListener("submit", async event => {
    event.preventDefault();

    const pin = document.getElementById("adminPin").value;

    try {
        const result = await callAdminAPI("POST", { action: "login", pin });
        adminAuthenticated = true;
        document.getElementById("adminLogin").hidden = true;
        document.getElementById("adminDashboard").hidden = false;
        document.getElementById("adminPin").value = "";
        notify("Berhasil masuk sebagai administrator.");
        renderAdmin(result.bans, result.visitors);
    } catch (error) {
        notify(error.message);
    }
});

const banType = document.getElementById("banType");
const banDurationGroup = document.getElementById("banDurationGroup");
const banDuration = document.getElementById("banDuration");
const banDurationUnit = document.getElementById("banDurationUnit");
const maxBanDuration = { minutes: 5256000, hours: 87600, days: 3650 };

function syncBanDurationControls() {
    banDurationGroup.style.display = banType.value === "temporary" ? "flex" : "none";

    const max = maxBanDuration[banDurationUnit.value] || maxBanDuration.hours;
    banDuration.max = String(max);
    if (Number(banDuration.value) > max) banDuration.value = String(max);
}

banType.addEventListener("change", syncBanDurationControls);
banDurationUnit.addEventListener("change", syncBanDurationControls);
syncBanDurationControls();

document.getElementById("banForm").addEventListener("submit", async event => {
    event.preventDefault();

    if (!adminAuthenticated) return;

    const ip = document.getElementById("banIP").value.trim();
    const type = document.getElementById("banType").value;
    const reason = document.getElementById("banReason").value.trim();

    const duration = Number(banDuration.value);
    const unit = banDurationUnit.value;
    try {
        const result = await callAdminAPI("POST", {
            action: "ban", ip, type, reason, duration, unit
        });
        event.target.reset();
        syncBanDurationControls();
        renderAdmin(result.bans);
        notify("IP berhasil diblokir.");
    } catch (error) {
        notify(error.message);
    }
});

async function unbanIP(ip) {
    if (!adminAuthenticated) return;

    const confirmed = await askConfirmation({
        title: "Cabut blokir IP?",
        message: "IP ini akan diizinkan mengakses situs kembali.",
        confirmLabel: "Cabut blokir"
    });
    if (!confirmed) return;

    try {
        const result = await callAdminAPI("POST", { action: "unban", ip });
        renderAdmin(result.bans);
        notify("Blokir berhasil dicabut.");
    } catch (error) {
        notify(error.message);
    }
}

async function renderAdmin(bans, visitors) {
    if (!adminAuthenticated) return;

    try {
        if (!Array.isArray(bans) || !Array.isArray(visitors)) {
            const result = await callAdminAPI("GET");
            if (!Array.isArray(bans)) bans = result.bans;
            if (!Array.isArray(visitors)) visitors = result.visitors;
        }
    } catch (error) {
        if (error.status === 401) showAdminLogin();
        notify(error.message);
        return;
    }

    const active = bans.filter(item => item.status === "active");

    document.getElementById("totalBans").textContent = bans.length;
    document.getElementById("activeBans").textContent = active.length;

    document.getElementById("visitorTable").innerHTML = visitors.length
        ? visitors.map(visitor => `
            <tr>
                <td>${escapeHTML(visitor.ip)}</td>
                <td>${escapeHTML(`${visitor.device} · ${visitor.browser}`)}</td>
                <td>${formatVisitorTime(visitor.lastSeen)}</td>
            </tr>
        `).join("")
        : `<tr><td colspan="3" class="empty">Belum ada pengunjung yang tercatat dalam 15 menit terakhir.</td></tr>`;

    document.getElementById("banTable").innerHTML = bans.length
        ? bans.map(item => `
            <tr>
                <td>${escapeHTML(item.ip)}</td>
                <td>${item.type === "permanent" ? "Permanen" : "Sementara"}</td>
                <td>${escapeHTML(item.reason)}</td>
                <td>
                    ${!item.expiresAt
                        ? "Tidak ada"
                        : new Date(item.expiresAt).toLocaleString("id-ID")}
                </td>
                <td>
                    ${item.status === "active"
                        ? `<button class="delete-btn"
                            data-unban="${escapeHTML(item.ip)}">Cabut</button>`
                        : escapeHTML(item.status)}
                </td>
            </tr>
        `).join("")
        : `<tr><td colspan="5" class="empty">Belum ada IP terblokir.</td></tr>`;

}

function formatVisitorTime(timestamp) {
    const lastSeen = Number(timestamp);
    if (!Number.isFinite(lastSeen)) return "Waktu tidak diketahui";

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - lastSeen) / 1000));
    if (elapsedSeconds < 60) return "Baru saja";

    const minutes = Math.floor(elapsedSeconds / 60);
    return `${minutes} menit yang lalu`;
}

document.getElementById("refreshVisitors").addEventListener("click", async () => {
    if (!adminAuthenticated) return;

    try {
        const result = await callAdminAPI("GET");
        renderAdmin(result.bans, result.visitors);
    } catch (error) {
        if (error.status === 401) showAdminLogin();
        notify(error.message);
    }
});

document.getElementById("changePinForm").addEventListener("submit", async event => {
    event.preventDefault();

    if (!adminAuthenticated) return;

    const oldPin = document.getElementById("oldPin").value;
    const newPin = document.getElementById("newPin").value;

    try {
        await callAdminAPI("POST", { action: "change-pin", oldPin, newPin });
        event.target.reset();
        notify("PIN berhasil diperbarui.");
    } catch (error) {
        notify(error.message);
    }
});

document.getElementById("adminLogout").addEventListener("click", async () => {
    try {
        await callAdminAPI("POST", { action: "logout" });
    } finally {
        showAdminLogin();
        notify("Berhasil keluar dari administrator.");
    }
});

// EVENT DELEGATION

document.addEventListener("click", event => {
    const deleteButton = event.target.closest("[data-delete]");
    const unbanButton = event.target.closest("[data-unban]");

    if (deleteButton) {
        deleteExpense(deleteButton.dataset.delete);
    }

    if (unbanButton) {
        unbanIP(unbanButton.dataset.unban);
    }
});

// RENDER ALL

function renderAll() {
    renderDashboard();
    renderExpenses();
    renderBudget();
    renderPKL();
    renderReport();

    if (adminAuthenticated) renderAdmin();
}

function showAccessBlocked() {
    if (document.getElementById("accessBlockedOverlay")) return;

    const overlay = document.createElement("div");
    overlay.id = "accessBlockedOverlay";
    overlay.className = "access-block-overlay";
    overlay.setAttribute("role", "alertdialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "accessBlockedTitle");
    overlay.innerHTML = `
        <div class="access-block-card">
            <h2 id="accessBlockedTitle">Akses diblokir</h2>
            <p>Akses ke situs ini diblokir oleh administrator.</p>
        </div>
    `;
    document.body.appendChild(overlay);
}

function clearAccessBlocked() {
    document.getElementById("accessBlockedOverlay")?.remove();
}

async function checkAccessStatus() {
    try {
        const response = await fetch("/api/access", {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
            headers: { Accept: "application/json" }
        });

        if (response.status === 403) {
            showAccessBlocked();
        } else if (response.ok) {
            clearAccessBlocked();
        }
    } catch {
        // Keep the current page state if a temporary network issue prevents the check.
    }
}

function startAccessMonitor() {
    checkAccessStatus();
    window.setInterval(checkAccessStatus, 5000);
}

renderAll();
openPageFromURL();
startAccessMonitor();
