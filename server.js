const http = require("http");
const https = require("https");
const WebSocket = require("ws");
const express = require("express");
const crypto = require("crypto");
const { createRateGuard } = require("./signal-rate-guard");
const { createPersistentPages } = require("./page-stats");
const { createAdminStore } = require("./admin-store");
const { createLiveAdminDelivery } = require("./live-admin-delivery");
const {createRecentReportTargets}=require("./recent-report-targets");
const {reportEvidence,clean:reportClean}=require("./report-evidence");
const {uuid:caseUuid,guestRef,caseOwnerHash,caseRouteInput,textOk:caseTextOk,seenAtOk:caseSeenAtOk,legacyTarget}=require("./case-routing");
const liveAdminDelivery=createLiveAdminDelivery({send:sendJson});

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false });
const MAX_SIGNAL_QUEUE = 512 * 1024;

// Anonymous aggregate operational counters. No visitor IDs, IPs, URLs, or message bodies are kept here.
const statsStarted = Date.now();
const statsDayFormat = new Intl.DateTimeFormat("en-CA", { timeZone:"Europe/Berlin", year:"numeric", month:"2-digit", day:"2-digit" });
function statsDay(ts) {
    const parts = Object.fromEntries(statsDayFormat.formatToParts(ts).map(p=>[p.type,p.value]));
    return parts.year+"-"+parts.month+"-"+parts.day;
}
function previousStatsDay(day) {
    const date = new Date(day+"T12:00:00Z");
    date.setUTCDate(date.getUTCDate()-1);
    return date.toISOString().slice(0,10);
}

const technicalCounts = { http5xx:0, videoSocket:0, textSocket:0, videoTimeout:0 };
let cpuPercent = null, cpuPrevious = process.cpuUsage(), cpuTime = process.hrtime.bigint();
const cpuSampler = setInterval(()=>{
    const now = process.hrtime.bigint(), elapsed = Number(now-cpuTime)/1000;
    const delta = process.cpuUsage(cpuPrevious);
    cpuPrevious = process.cpuUsage(); cpuTime = now;
    if (elapsed>0) cpuPercent = Math.round((delta.user+delta.system)/elapsed*1000)/10;
},5000);
cpuSampler.unref();
// Country totals reuse the existing in-memory WebSocket geolocation cache.
const pendingVisitCountries=new Set();
function finishVisitCountry(entry) {
    if(!pendingVisitCountries.delete(entry))return;
    clearTimeout(entry.timer);
    const geo=cacheRead(geoCache,entry.address);
    persistentPages.recordCountry(entry.day,geo?.country||"Unbekannt");
}
function recordVisit(req,now=Date.now()) {
    const day=statsDay(now);
    persistentPages.record(day);
    const address=normalizeIp(getClientAddress(req));
    const geo=cacheRead(geoCache,address);
    if(geo || pendingVisitCountries.size>=1024) {
        persistentPages.recordCountry(day,geo?.country||"Unbekannt");
        return;
    }
    // Allow existing asynchronous geo lookups to complete. Never initiate an extra IP lookup.
    const entry={day,address,timer:null};
    pendingVisitCountries.add(entry);
    entry.timer=setTimeout(()=>finishVisitCountry(entry),6500);
    entry.timer.unref?.();
}
function observeOnlineRecord() {
    persistentPages.observeOnline(countVideoBrowsers(wss.clients),community.count());
}
function operationalStats(now=Date.now()) {
    const mem=process.memoryUsage();
    return {
        startedAt:new Date(statsStarted).toISOString(),
        sampledAt:new Date(now).toISOString(),
        pages:persistentPages.view(now),
        memoryMb:Math.round(mem.rss/1048576*10)/10, heapMb:Math.round(mem.heapUsed/1048576*10)/10,
        cpuPercent, uptimeSeconds:Math.floor(process.uptime()),
        errors:{...technicalCounts}
    };
}
app.use((req,res,next)=>{
    res.on("finish",()=>{
        if(res.statusCode>=500 && res.statusCode<600)technicalCounts.http5xx++;

    });
    next();
});

// A same-origin browser reports one visit per tab session. No visitor ID or raw address is stored.
app.post("/api/visit-session", (req,res)=>{
    res.set("Cache-Control","no-store");
    let origin;
    try { origin=new URL(req.headers.origin); } catch { return res.sendStatus(403); }
    if(origin.host!==req.headers.host || !["http:","https:"].includes(origin.protocol) ||
       req.get("x-galaxy-visit")!=="1" ||
       (req.get("sec-fetch-site") && req.get("sec-fetch-site")!=="same-origin")) return res.sendStatus(403);
    recordVisit(req);
    return res.sendStatus(204);
});
// Private TV sender, mounted before the shared JSON parser to isolate its request bodies.
const tvPush = require("./arton-tv-push").createHandler({WebSocketServer:WebSocket.Server});
app.use("/tv-push",tvPush);
app.use(express.json({ limit: "15mb" }));
require("./tv-push-test")(app);
// Anonymous browser identity survives refresh/reconnect; no message or media data.
const QUOTA_MAX = 10;
const QUOTA_WINDOW = 5 * 60 * 1000;
const quotaSecret = crypto.randomBytes(32);
const quotas = new Map();
const quotaReservations = new Map();

function signedQuotaId(id) {
    return id + "." + crypto.createHmac("sha256", quotaSecret).update(id).digest("hex");
}
function readQuotaId(req) {
    const value = (req.headers.cookie || "").split(/;\s*/).find(part => part.startsWith("rouletteQuota="))?.slice(14);
    if (!value || !/^[0-9a-f-]{36}\.[0-9a-f]{64}$/.test(value)) return null;
    const id = value.split(".")[0];
    const expected = signedQuotaId(id);
    return crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected)) ? id : null;
}
app.use((req, res, next) => {
    if (req.method === "GET" && (req.path === "/" || req.path === "/index.html") && !readQuotaId(req)) {
        res.cookie("rouletteQuota", signedQuotaId(crypto.randomUUID()), {
            httpOnly: true, sameSite: "lax", secure: req.secure || req.headers["x-forwarded-proto"] === "https",
            maxAge: 30 * 24 * 60 * 60 * 1000, path: "/"
        });
        res.setHeader("Cache-Control", "no-store");
    }
    next();
});
// Keep administrative and backup pages out of search indexes; sensitive admin responses must not be cached.
app.use((req, res, next) => {
    const path = req.path.toLowerCase();
    if (/^\/admin(?:\.html|\/|$)/.test(path)) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
        res.setHeader("Cache-Control", "no-store");
    } else if (/^\/index[23]\.html$/.test(path)) {
        res.setHeader("X-Robots-Tag", "noindex, nofollow");
    }
    next();
});
// Anonymous static shells for an installed PWA. No identity cookie or user data.
for (const [route,file] of [["/app-shell/start","index.html"],["/app-shell/chat","community.html"]]) {
    app.get(route,(req,res)=>{
        res.setHeader("X-Robots-Tag","noindex, nofollow");
        res.setHeader("Cache-Control","no-cache");
        res.sendFile(require("path").join(__dirname,"public",file));
    });
}
app.use(express.static("public"));

function quotaFor(ws) {
    let q = quotas.get(ws.quotaKey);
    if (!q) {
        q = { remaining: QUOTA_MAX, resetAt: 0, exhaustions: 0, holds: new Set(), touched: Date.now() };
        quotas.set(ws.quotaKey, q);
    }
    if (q.resetAt && q.resetAt <= Date.now()) {
        q.remaining = QUOTA_MAX;
        q.resetAt = 0;
    }
    q.touched = Date.now();
    return q;
}
function quotaState(ws) {
    const q = quotaFor(ws);
    return { remaining: Math.max(0, q.remaining - q.holds.size), max: QUOTA_MAX,
        resetAt: q.resetAt, cooldownMinutes: (q.exhaustions || 0) * 5 };
}
function sendQuota(ws) {
    sendJson(ws, { type: "quota-state", ...quotaState(ws) });
}
function broadcastQuota(key) {
    for (const client of wss.clients) if (isOpen(client) && client.quotaKey === key) sendQuota(client);
}
function needsQuota(ws, partner) {
    return profiles.get(ws)?.search === "female" && profiles.get(partner)?.gender === "female";
}
function canPayForPair(a, b) {
    if (!a || !b) return false;
    const required = new Map();
    for (const [ws, partner] of [[a,b],[b,a]]) {
        if (!needsQuota(ws, partner)) continue;
        const q = quotaFor(ws);
        required.set(q, (required.get(q) || 0) + 1);
    }
    return [...required].every(([q, count]) => q.remaining - q.holds.size >= count);
}
function reserveMatchQuota(a, b, matchId) {
    const holds = [];
    for (const [ws, partner] of [[a,b],[b,a]]) {
        if (!needsQuota(ws, partner)) continue;
        const q = quotaFor(ws);
        const hold = matchId + ":" + ws.clientId;
        q.holds.add(hold);
        holds.push({ ws, hold });
    }
    if (holds.length) {
        quotaReservations.set(matchId, holds);
        for (const {ws} of holds) broadcastQuota(ws.quotaKey);
    }
}
function settleMatchQuota(matchId, connected) {
    const holds = quotaReservations.get(matchId);
    if (!holds) return;
    quotaReservations.delete(matchId);
    for (const { ws, hold } of holds) {
        const q = quotaFor(ws);
        q.holds.delete(hold);
        if (connected) {
            q.remaining = Math.max(0, q.remaining - 1);
            if (q.remaining === 0 && !q.resetAt) {
                q.exhaustions++;
                q.resetAt = Date.now() + QUOTA_WINDOW * q.exhaustions;
            }
        }
    }
    for (const {ws} of holds) broadcastQuota(ws.quotaKey);
}
function hasSearchQuota(ws) {
    const q = quotaFor(ws);
    return profiles.get(ws)?.search !== "female" || q.remaining - q.holds.size > 0;
}
function limitSearch(ws) {
    const profile = profiles.get(ws);
    if (!profile || profile.search !== "female") return;
    profile.search = "all";
    sendJson(ws, { type: "quota-limit", fallback: "all", ...quotaState(ws) });
}
const quotaCleanup = setInterval(() => {
    const activeKeys = new Set([...wss.clients].map(client => client.quotaKey));
    for (const [key, q] of quotas) {
        if (q.resetAt && q.resetAt <= Date.now()) {
            q.remaining = QUOTA_MAX;
            q.resetAt = 0;
            broadcastQuota(key);
        }
        if (!activeKeys.has(key) && !q.resetAt && !q.holds.size && Date.now() - q.touched > 24 * 60 * 60 * 1000) quotas.delete(key);
    }
}, 5000);
quotaCleanup.unref?.();

const waitingClients = [];
const pairs = new Map();
const profiles = new Map();
// Ephemeral video-chat history: no database, media, chat text or IPs in entries.
const HISTORY_TTL = 15 * 60 * 1000;
const REQUEST_TTL = 25 * 1000;
const historySessions = new Map();
const reconnectRequests = new Map();

function pruneHistory(ws) {
    ws.recentPartners = (ws.recentPartners || []).filter(entry =>
        Date.now() - entry.at < HISTORY_TTL
    ).slice(0, 10);
    return ws.recentPartners;
}

function rememberPartner(ws, partner) {
    if (!ws.historyEnabled || !partner.historyEnabled || isBlocked(ws, partner)) return;
    ws.recentPartners = [
        { id: crypto.randomUUID(), target: partner.historySession, at: Date.now(), nickname: profiles.get(partner)?.nickname || "" },
        ...pruneHistory(ws).filter(entry => entry.target !== partner.historySession)
    ].slice(0, 10);
}

function canReconnect(a, b) {
    return a !== b && isOpen(a) && isOpen(b) && a.historyEnabled && b.historyEnabled &&
        a.chatActive && b.chatActive && !a.startPending && !b.startPending &&
        !isAddressBanned(a.clientAddress) && !isAddressBanned(b.clientAddress) &&
        pairs.get(a) !== b && !isBlocked(a, b) && canPayForPair(a, b);
}

function sendHistory(ws) {
    if (!ws.historyEnabled) return;
    sendJson(ws, { type: "history", entries: pruneHistory(ws).map(entry => ({
        id: entry.id, at: entry.at, nickname: entry.nickname || "",
        available: Boolean(!entry.requested && canReconnect(ws, historySessions.get(entry.target)))
    })) });
}

function endReconnect(request, message) {
    if (reconnectRequests.get(request.id) !== request) return;
    reconnectRequests.delete(request.id);
    clearTimeout(request.timer);
    for (const ws of [request.from, request.to]) {
        if (ws.pendingReconnect === request) ws.pendingReconnect = null;
        sendJson(ws, { type: "reconnect-result", id: request.id, message });
        sendHistory(ws);
    }
}

function cancelReconnect(ws) {
    if (ws.pendingReconnect) endReconnect(ws.pendingReconnect, "Anfrage beendet.");
}

function requestReconnect(ws, id) {
    const entry = pruneHistory(ws).find(item => item.id === id);
    const target = entry && historySessions.get(entry.target);
    if (!entry || entry.requested || !canReconnect(ws, target) ||
        ws.pendingReconnect || target.pendingReconnect ||
        Date.now() - (ws.lastReconnectAt || 0) < 15000) {
        sendJson(ws, { type: "reconnect-result", message: "Dieser Chatpartner ist gerade nicht verfügbar." });
        sendHistory(ws);
        return;
    }
    entry.requested = true; // one invitation per encounter, including refusals
    ws.lastReconnectAt = Date.now();
    const request = { id: crypto.randomUUID(), from: ws, to: target, entryId: entry.id };
    request.timer = setTimeout(() => endReconnect(request, "Anfrage abgelaufen."), REQUEST_TTL);
    request.timer.unref?.();
    reconnectRequests.set(request.id, request);
    ws.pendingReconnect = target.pendingReconnect = request;
    sendJson(ws, { type: "reconnect-sent", id: request.id });
    sendJson(target, { type: "reconnect-invite", id: request.id, at: entry.at });
    sendHistory(ws);
}

function respondReconnect(ws, data) {
    const request = reconnectRequests.get(data.id);
    if (!request || request.to !== ws) return;
    if (data.accept !== true) return endReconnect(request, "Anfrage abgelehnt.");
    const { from, to } = request;
    if (!canReconnect(from, to) || !pruneHistory(from).some(entry => entry.id === request.entryId)) {
        return endReconnect(request, "Chatpartner nicht mehr verfügbar.");
    }
    endReconnect(request, "Anfrage angenommen. Verbindung wird aufgebaut.");
    releaseClient(from, true, true);
    releaseClient(to, true, true);
    matchClients(from, to);
}

const historyCleanup = setInterval(() => {
    for (const ws of historySessions.values()) pruneHistory(ws);
}, 60000);
historyCleanup.unref?.();
const adminMessages = [];
const bannedAddresses = new Map();
function isAddressBanned(address){const h=adminStore.enabled?adminStore.addressHash(address):null;return !!h&&(bannedAddresses.get(h)||0)>Date.now();}
const blockedAddresses = new Map();
const adminSessions = new Map();
const geoCache = new Map();
const locationCache = new Map();
const GEO_CACHE_LIMIT = 1024;
const GEO_CACHE_TTL = 60 * 60 * 1000;
function cacheRead(cache,key){
    const entry=cache.get(key);
    if(!entry)return undefined;
    if(entry.until<=Date.now()){cache.delete(key);return undefined;}
    return entry.value;
}
function cacheWrite(cache,key,value){
    cache.delete(key);
    while(cache.size>=GEO_CACHE_LIMIT)cache.delete(cache.keys().next().value);
    cache.set(key,{value,until:Date.now()+GEO_CACHE_TTL});
}
const geoCleanup=setInterval(()=>{
    const now=Date.now();
    for(const cache of [geoCache,locationCache])for(const [key,entry] of cache)if(entry.until<=now)cache.delete(key);
},60000);
geoCleanup.unref?.();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const ADMIN_LOGIN_WINDOW_MS = 5 * 60 * 1000;
const ADMIN_LOGIN_MAX_FAILURES = 8;
const ADMIN_LOGIN_GLOBAL_MAX = 80;
const adminLoginAttempts = new Map();
let adminGlobalAttempts = { count: 0, resetAt: 0 };
function adminLoginBucket(req, now) {
    // Use the nearest forwarded address rather than trusting a client-supplied first entry.
    const forwarded = req.headers["x-forwarded-for"];
    const address = normalizeIp(typeof forwarded === "string" && forwarded.trim()
        ? forwarded.split(",").pop().trim() : req.socket.remoteAddress);
    for (const [key, bucket] of adminLoginAttempts) {
        if (bucket.resetAt <= now) adminLoginAttempts.delete(key);
    }
    if (adminGlobalAttempts.resetAt <= now) adminGlobalAttempts = { count: 0, resetAt: now + ADMIN_LOGIN_WINDOW_MS };
    let bucket = adminLoginAttempts.get(address);
    if (!bucket) {
        bucket = { count: 0, resetAt: now + ADMIN_LOGIN_WINDOW_MS };
        if (adminLoginAttempts.size < 512) adminLoginAttempts.set(address, bucket);
    }
    return bucket;
}
const ADMIN_SESSION_TTL_MS = 1000 * 60 * 60 * 12;
const SUPABASE_URL = process.env.SUPABASE_URL || "https://zwiasfpcqfvrzaoqpaky.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_wmBkxyoqQk8ySg6K2tQ7pw_3tkYS7Pw";
const adminStore=createAdminStore({url:SUPABASE_URL+"/functions/v1/galaxy-admin-store", token:process.env.GALAXY_PAGE_STATS_TOKEN||"", apikey:SUPABASE_ANON_KEY});
const runnerTV=require("./runner-tv")(app,{token:process.env.GALAXY_PAGE_STATS_TOKEN||"",addressOf:req=>normalizeIp(getClientAddress(req)),blocked:address=>isAddressBanned(address)});
require("./runner-ranking")(app,{tvAuth:runnerTV.resolve,url:SUPABASE_URL+"/functions/v1/galaxy-runner-ranking",apikey:SUPABASE_ANON_KEY,token:process.env.GALAXY_PAGE_STATS_TOKEN||"",addressOf:req=>normalizeIp(getClientAddress(req)),blocked:address=>isAddressBanned(address)});
require("./runner-wallet")(app,{tvAuth:runnerTV.resolve,url:SUPABASE_URL+"/functions/v1/galaxy-runner-wallet",apikey:SUPABASE_ANON_KEY,token:process.env.GALAXY_PAGE_STATS_TOKEN||"",addressOf:req=>normalizeIp(getClientAddress(req)),blocked:address=>isAddressBanned(address)});
require("./runner-admin")(app,{requireAdmin,url:SUPABASE_URL+"/functions/v1/galaxy-runner-admin",apikey:SUPABASE_ANON_KEY,token:process.env.GALAXY_PAGE_STATS_TOKEN||""});
const galaxyShop=require("./galaxy-shop")(app,{url:SUPABASE_URL+"/functions/v1/galaxy-shop",apikey:SUPABASE_ANON_KEY,token:process.env.GALAXY_PAGE_STATS_TOKEN||"",addressOf:req=>normalizeIp(getClientAddress(req)),blocked:address=>isAddressBanned(address)});
const guestSuspensions=new Map();
const contactProof=require("./moderation-contact").createContactProof((kind,value)=>adminStore.hash(kind,value));
let bansReady=false;
async function syncBans(){try{const [rows,guests]=await Promise.all([adminStore.call("bans"),adminStore.call("guestBans")]);guestSuspensions.clear();for(const g of guests)guestSuspensions.set(g.guest_id,g);bannedAddresses.clear();for(const b of rows)bannedAddresses.set(b.address_hash,Date.parse(b.expires_at));bansReady=true;}catch{bansReady=false;console.warn("Moderation ban storage unavailable");}}
const persistentPages = createPersistentPages({
    url:"https://zwiasfpcqfvrzaoqpaky.supabase.co/functions/v1/galaxy-visit-stats",
    token:process.env.GALAXY_PAGE_STATS_TOKEN || "",
    apikey:SUPABASE_ANON_KEY,
    analytics:true
});
if(persistentPages.enabled) {
    const syncTimer=setInterval(()=>{observeOnlineRecord();void persistentPages.sync();},10000);
    syncTimer.unref();
    void persistentPages.sync(true);
    let stopping=false;
    const shutdown=async()=>{
        if(stopping)return;
        stopping=true;
        clearInterval(syncTimer);
        for(const entry of pendingVisitCountries)finishVisitCountry(entry);
        const deadline=setTimeout(()=>process.exit(0),4500);
        deadline.unref();
        try { await persistentPages.sync(true); await persistentPages.sync(true); } finally { clearTimeout(deadline); process.exit(0); }
    };
    process.once("SIGTERM",shutdown);
    process.once("SIGINT",shutdown);
}

let nextClientId = 1;
let nextAdminMessageId = 1;

// Separate guest text-chat transport; the original video signaling stays on its existing URL.
const community = require("./community-server")({
    verifyShopFrame:galaxyShop.verify,
    addressOf: req => normalizeIp(getClientAddress(req)),
    onCountChange: observeOnlineRecord,
    isBanned: address => isAddressBanned(address),
    guestBan: id=>{const b=guestSuspensions.get(id);return b&&Date.parse(b.expires_at)>Date.now()?b:null;},
    contactProof,
    caseChatList: ref=>adminStore.call("caseTextMine",{ref}),
    caseChatReply: (ref,id,message)=>adminStore.call("caseTextReply",{ref,id,message}),
    caseChatSeen: (ref,id,seenAt)=>adminStore.call("caseTextSeen",{ref,id,seenAt}),
    warnings: id=>adminStore.call("guestWarnings",{ref:id}),
    warningAck: (id,noticeId)=>adminStore.call("guestWarningAck",{ref:id,id:noticeId}),
    hashAddress: address=>adminStore.enabled?adminStore.addressHash(address):null,
    onReport: async (reporter,target,reason,data) => {
        const details="Gastkennung: "+target.id+" · "+(target.offline?"Offline":"Online")+(target.verified?"":" · Zielkennung nicht mehr serverseitig überprüfbar; keine automatische Adresssperre möglich.");
        await adminStore.call("report",{id:crypto.randomUUID(),channel:"text",reason,hash:target.hash,details,reporterName:reportClean(reporter.name,40),targetName:reportClean(target.name,40),nameSource:target.nameSource,caseOwnerHash:caseOwnerHash(adminStore,data.caseToken),reporterRef:reporter.id,targetRef:target.id,targetResolved:target.verified,targetSnapshot:target.profile||{},reporterSnapshot:{name:reportClean(reporter.name,40),gender:reporter.gender,city:reportClean(reporter.city,40),age:reportClean(reporter.age,3),interests:reportClean(reporter.interests,80),bio:reportClean(reporter.bio,160),kind:'Textchat-Gast'},...reportEvidence(data)});
    }
});
community.wss.on("connection",ws=>ws.on("error",()=>{technicalCounts.textSocket++;}));
server.on("upgrade", (req, socket, head) => {
    const path = String(req.url || "").split("?")[0];
    if (path === "/tv-push/video-ws") {
        return tvPush.handleVideoUpgrade(req,socket,head);
    }
    if (path === "/native-tv-ws") {
        const session=tvPush.nativeTVAuth(req);
        if (!session) { socket.destroy(); return; }
        return community.wss.handleUpgrade(req,socket,head,ws=>{
            tvPush.bindNativeTVSession(session,ws);
            // Opt-in from the authenticated private TV app only.
            ws.galaxyLegacyOffer=Boolean(session.deviceLogin&&req.url==="/native-tv-ws?webrtc=legacy-offer-v1");
            community.wss.emit("connection",ws,req);
        });
    }
    if (path === "/community-ws") {
        let origin;
        try { origin = new URL(req.headers.origin); } catch { socket.destroy(); return; }
        const allowed = new Set([req.headers.host]);
        try { if (process.env.RENDER_EXTERNAL_URL) allowed.add(new URL(process.env.RENDER_EXTERNAL_URL).host); } catch {}
        if (!allowed.has(origin.host) || !["http:","https:"].includes(origin.protocol)) { socket.destroy(); return; }
        community.wss.handleUpgrade(req,socket,head,ws=>community.wss.emit("connection",ws,req));
    } else {
        wss.handleUpgrade(req,socket,head,ws=>wss.emit("connection",ws,req));
    }
});
app.get("/api/community/count", (req,res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ count:community.count() });
});
app.get("/api/video/count", (req,res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ count:countVideoBrowsers(wss.clients) });
});


function getClientAddress(req) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
    }

    return req.socket.remoteAddress || "unbekannt";
}

function normalizeIp(address) {
    if (!address) return "unbekannt";
    if (address.startsWith("::ffff:")) {
        return address.slice(7);
    }
    return address;
}

function isPrivateIp(address) {
    if (!address || address === "unbekannt") return true;

    return (
        address === "::1" ||
        address === "127.0.0.1" ||
        address.startsWith("10.") ||
        address.startsWith("192.168.") ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(address) ||
        address.startsWith("fc") ||
        address.startsWith("fd")
    );
}

function httpsJson(url) {
    return new Promise((resolve, reject) => {
        https.get(url, {
            headers: {
                "User-Agent": "MiniChatroulette/1.0 (admin@mini-chatroulette.local)",
                "Accept": "application/json"
            }
        }, (res) => {
            let raw = "";
            res.on("data", (chunk) => {
                raw += chunk;
            });
            res.on("end", () => {
                try {
                    resolve(JSON.parse(raw));
                } catch (error) {
                    reject(error);
                }
            });
        }).on("error", reject);
    });
}

function httpsRequestJson(url, options = {}, body = null) {
    return new Promise((resolve, reject) => {
        const req = https.request(url, options, (res) => {
            let raw = "";
            res.on("data", (chunk) => {
                raw += chunk;
            });
            res.on("end", () => {
                let parsed = null;
                if (raw) {
                    try {
                        parsed = JSON.parse(raw);
                    } catch (error) {
                        return reject(error);
                    }
                }

                if (res.statusCode >= 400) {
                    const message =
                        parsed?.message ||
                        parsed?.error_description ||
                        parsed?.error ||
                        `Supabase request failed with status ${res.statusCode}`;
                    return reject(new Error(message));
                }

                resolve(parsed);
            });
        });

        req.on("error", reject);

        if (body) {
            req.write(body);
        }

        req.end();
    });
}

function httpsRequestRaw(url, options = {}, body = null) {
    return new Promise((resolve, reject) => {
        const req = https.request(url, options, (res) => {
            const chunks = [];
            res.on("data", (chunk) => {
                chunks.push(chunk);
            });
            res.on("end", () => {
                const rawBuffer = Buffer.concat(chunks);
                const rawText = rawBuffer.toString("utf8");

                if (res.statusCode >= 400) {
                    let message = rawText || `Request failed with status ${res.statusCode}`;
                    try {
                        const parsed = rawText ? JSON.parse(rawText) : null;
                        message =
                            parsed?.message ||
                            parsed?.error_description ||
                            parsed?.error ||
                            message;
                    } catch (_) {
                        // keep rawText
                    }
                    return reject(new Error(message));
                }

                resolve({ statusCode: res.statusCode, rawBuffer, rawText });
            });
        });

        req.on("error", reject);

        if (body) {
            req.write(body);
        }

        req.end();
    });
}

function toRadians(value) {
    return (value * Math.PI) / 180;
}

function calculateDistanceKm(firstCoords, secondCoords) {
    if (!firstCoords || !secondCoords) return null;

    const earthRadiusKm = 6371;
    const deltaLat = toRadians(secondCoords.lat - firstCoords.lat);
    const deltaLon = toRadians(secondCoords.lon - firstCoords.lon);
    const lat1 = toRadians(firstCoords.lat);
    const lat2 = toRadians(secondCoords.lat);

    const a =
        Math.sin(deltaLat / 2) * Math.sin(deltaLat / 2) +
        Math.cos(lat1) * Math.cos(lat2) *
        Math.sin(deltaLon / 2) * Math.sin(deltaLon / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(earthRadiusKm * c);
}

async function geocodeLocationText(rawLocation) {
    const location = String(rawLocation || "").trim();
    if (!location) return null;

    const cacheKey = location.toLowerCase();
    const cachedLocation = cacheRead(locationCache, cacheKey);
    if (cachedLocation !== undefined) return cachedLocation;

    try {
        const results = await httpsJson(
            `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=de&q=${encodeURIComponent(location)}`
        );

        const first = Array.isArray(results) ? results[0] : null;
        if (!first) {
            cacheWrite(locationCache, cacheKey, null);
            return null;
        }

        const normalized = {
            label: first.display_name || location,
            lat: Number(first.lat),
            lon: Number(first.lon)
        };

        cacheWrite(locationCache, cacheKey, normalized);
        return normalized;
    } catch (_) {
        return null;
    }
}

async function lookupGeoInfo(address) {
    const ip = normalizeIp(address);

    const cachedGeo = cacheRead(geoCache, ip);
    if (cachedGeo !== undefined) return cachedGeo;

    let info;

    if (isPrivateIp(ip)) {
        info = {
            country: "Lokal / Unbekannt",
            region: "-",
            city: "-",
            asn: "-"
        };
    } else {
        try {
            const data = await httpsJson(`https://ipwho.is/${encodeURIComponent(ip)}?fields=country,region,city,connection`);
            info = {
                country: data.country || "Unbekannt",
                region: data.region || "-",
                city: data.city || "-",
                asn: data.connection?.isp || data.connection?.org || data.connection?.asn || "-"
            };
        } catch (_) {
            info = {
                country: "Unbekannt",
                region: "-",
                city: "-",
                asn: "-"
            };
        }
    }

    cacheWrite(geoCache, ip, info);
    return info;
}

function createAdminToken() {
    return crypto.randomBytes(24).toString("hex");
}

function isOpen(ws) {
    return ws && ws.readyState === WebSocket.OPEN;
}

function sendJson(ws, payload) {
    if (!isOpen(ws)) return false;
    if (ws.bufferedAmount > MAX_SIGNAL_QUEUE) { ws.terminate(); return false; }
    try { ws.send(JSON.stringify(payload)); return true; } catch { ws.terminate(); return false; }
}

function parseIncomingMessage(rawMessage) {
    try {
        return JSON.parse(rawMessage);
    } catch (_) {
        return null;
    }
}

function cleanupAdminSessions() {
    const now = Date.now();

    for (const [token, createdAt] of adminSessions.entries()) {
        if (now - createdAt > ADMIN_SESSION_TTL_MS) {
            adminSessions.delete(token);
        }
    }
}

function getSupabaseAccessToken(req) {
    const bearer = req.headers.authorization;
    if (typeof bearer === "string" && bearer.startsWith("Bearer ")) {
        return bearer.slice(7).trim();
    }

    const headerToken = req.headers["x-supabase-access-token"];
    if (typeof headerToken === "string" && headerToken.trim()) {
        return headerToken.trim();
    }

    return "";
}

async function callSupabaseRpc(functionName, accessToken, params = {}) {
    if (!accessToken) {
        throw new Error("Supabase Admin-Session fehlt");
    }

    const body = JSON.stringify(params);
    return httpsRequestJson(`${SUPABASE_URL}/rest/v1/rpc/${functionName}`, {
        method: "POST",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body)
        }
    }, body);
}

async function patchSupabaseProfile(accessToken, userId, payload) {
    const body = JSON.stringify(payload);
    return httpsRequestJson(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
            "Prefer": "return=representation"
        }
    }, body);
}

async function insertSupabaseProfile(accessToken, payload) {
    const body = JSON.stringify(payload);
    return httpsRequestJson(`${SUPABASE_URL}/rest/v1/profiles`, {
        method: "POST",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
            "Prefer": "return=representation"
        }
    }, body);
}

async function fetchSupabaseProfile(accessToken, userId) {
    return httpsRequestJson(`${SUPABASE_URL}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=*`, {
        method: "GET",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Accept": "application/json"
        }
    });
}

async function deleteSupabaseDirectMessages(accessToken, filterQuery) {
    return httpsRequestJson(`${SUPABASE_URL}/rest/v1/direct_messages?${filterQuery}`, {
        method: "DELETE",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            "Prefer": "return=representation"
        }
    });
}

function normalizeProfileSavePayload(body = {}) {
    const username = String(body.username || "").trim() || null;
    const displayName = String(body.display_name || "").trim() || null;
    const phoneNumber = String(body.phone_number || "").trim() || null;
    const ageValue = Number(body.age);
    const age = Number.isFinite(ageValue) && ageValue >= 18 && ageValue <= 120 ? ageValue : null;
    const city = String(body.city || "").trim() || null;
    const country = String(body.country || "").trim() || null;
    const bio = String(body.bio || "").trim() || null;
    const gender = String(body.gender || "").trim() || null;
    const seekingGender = String(body.seeking_gender || "").trim() || null;
    const locationLabel = String(body.location_label || "").trim() || null;

    return {
        username,
        display_name: displayName,
        phone_number: phoneNumber,
        age,
        city,
        country,
        bio,
        gender,
        seeking_gender: seekingGender,
        location_label: locationLabel
    };
}

function parseImageDataUrl(dataUrl) {
    const raw = String(dataUrl || "").trim();
    const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) return null;

    const mimeType = match[1].toLowerCase();
    const base64 = match[2];
    return {
        mimeType,
        buffer: Buffer.from(base64, "base64")
    };
}

function getImageExtension(mimeType) {
    switch (mimeType) {
        case "image/jpeg":
            return "jpg";
        case "image/png":
            return "png";
        case "image/webp":
            return "webp";
        case "image/gif":
            return "gif";
        default:
            return "bin";
    }
}

async function uploadProfileAvatar(accessToken, userId, dataUrl) {
    const parsed = parseImageDataUrl(dataUrl);
    if (!parsed) {
        return String(dataUrl || "").trim() || null;
    }

    const extension = getImageExtension(parsed.mimeType);
    const objectPath = `${userId}/profile/avatar-${Date.now()}.${extension}`;
    const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");

    await httpsRequestRaw(`${SUPABASE_URL}/storage/v1/object/status-media/${encodedPath}`, {
        method: "POST",
        headers: {
            "apikey": SUPABASE_ANON_KEY,
            "Authorization": `Bearer ${accessToken}`,
            "Content-Type": parsed.mimeType,
            "Content-Length": parsed.buffer.length,
            "x-upsert": "true"
        }
    }, parsed.buffer);

    return `${SUPABASE_URL}/storage/v1/object/public/status-media/${encodedPath}`;
}

function requireAdmin(req, res, next) {
    cleanupAdminSessions();
    const token = req.headers["x-admin-token"];

    if (!token || !adminSessions.has(token)) {
        return res.status(401).json({ ok: false, error: "Nicht autorisiert" });
    }

    next();
}

function getClientState(ws) {
    if (pairs.has(ws)) return "verbunden";
    if (waitingClients.includes(ws)) return "wartet";
    return "bereit";
}

function addMutualBlock(firstAddress, secondAddress) {
    if (!firstAddress || !secondAddress || firstAddress === secondAddress) return;

    if (!blockedAddresses.has(firstAddress)) {
        blockedAddresses.set(firstAddress, new Set());
    }

    if (!blockedAddresses.has(secondAddress)) {
        blockedAddresses.set(secondAddress, new Set());
    }

    blockedAddresses.get(firstAddress).add(secondAddress);
    blockedAddresses.get(secondAddress).add(firstAddress);
}

function isBlocked(firstWs, secondWs) {
    const firstAddress = firstWs?.clientAddress;
    const secondAddress = secondWs?.clientAddress;

    if (firstWs?.sessionBlocks?.has(secondWs?.historySession) ||
        secondWs?.sessionBlocks?.has(firstWs?.historySession)) return true;
    if (!firstAddress || !secondAddress) return false;

    return (
        blockedAddresses.get(firstAddress)?.has(secondAddress) ||
        blockedAddresses.get(secondAddress)?.has(firstAddress) ||
        false
    );
}

function collectAdminOverview() {
    const users = Array.from(wss.clients)
        .filter((client) => client.readyState === WebSocket.OPEN)
        .map((client) => {
            const partner = pairs.get(client);
            const profile = profiles.get(client);

            return {
                id: client.clientId,
                messageTarget: client.historySession,
                view: client.presenceMode==="landing"?"Startseite":"Videochat",
                address: client.clientAddress,
                geo: client.geo || {
                    country: "Lädt...",
                    region: "-",
                    city: "-",
                    asn: "-"
                },
                connectedAt: client.connectedAt,
                state: getClientState(client),
                partnerId: partner?.clientId || null,
                partnerAddress: partner?.clientAddress || null,
                gender: profile?.gender || "unknown",
                search: profile?.search || "unknown",
                country: profile?.country || "all",
                quota: quotaState(client)
            };
        });

    const uniquePairs = [];
    const seen = new Set();

    pairs.forEach((partner, client) => {
        const key = [client.clientId, partner.clientId].sort((a, b) => a - b).join(":");
        if (seen.has(key)) return;
        seen.add(key);
        uniquePairs.push({
            firstId: client.clientId,
            secondId: partner.clientId
        });
    });

    return {
        stats: {
            online: countVideoBrowsers(wss.clients),
            textOnline: community.count(),
            waiting: waitingClients.filter((client) => client.readyState === WebSocket.OPEN).length,
            connectedPairs: uniquePairs.length,
            reports: null,
            bans: bannedAddresses.size
        },
        operations: operationalStats(),
        users,
        pairs: uniquePairs,
        reports: [],
        bans: [],
        adminMessages: adminMessages.slice(-50).reverse()
    };
}

function countVideoBrowsers(clients) {
    // Count browser identities, not individual WebSockets; never group unrelated people by their IP.
    return new Set([...clients].filter(c=>isOpen(c)&&c.presenceMode!=="landing").map(c=>c.presenceKey||"connection:"+c.clientId)).size;
}

function readVideoPresence(req, clientId) {
    let url;
    try { url=new URL(req.url||"/","http://localhost"); } catch { url=new URL("http://localhost/"); }
    const cookie=readQuotaId(req);
    const browser=url.searchParams.get("presenceId")||"";
    const fallback=/^[a-f0-9]{32}$/i.test(browser)?browser.toLowerCase():"";
    return {
        key: cookie?"browser:"+cookie:fallback?"local:"+fallback:"connection:"+clientId,
        mode: url.searchParams.get("view")==="landing"?"landing":"video"
    };
}

function broadcastUserCount() {
    const count = countVideoBrowsers(wss.clients);
    persistentPages.observeOnline(count,community.count());
    wss.clients.forEach((client) => sendJson(client, { type: "user-count", count }));
}

function normalizeRouletteNickname(value) {
    if (typeof value !== "string") return "";
    const name = Array.from(value.normalize("NFC").replace(/[\p{Cc}\p{Cf}<>]/gu, "").replace(/\s+/gu, " ").trim()).slice(0, 24).join("").trim();
    // Do not allow guest names that imitate built-in system labels.
    if (/^(admin(?:istrator)?|system|moderator|support|ich|partner)$/iu.test(name)) return "";
    return name;
}

function normalizeProfile(data = {}) {
    const safeGender = data.gender === "female" ? "female" : "male";
    const safeSearch = ["male","female","all"].includes(data.search) ? data.search : "female";
    const safeCountry = typeof data.country === "string" && data.country.trim()
        ? data.country.trim()
        : "all";
    const safeLocationText = String(data.locationText || "").trim().slice(0, 120);

    return {
        gender: safeGender,
        search: safeSearch,
        country: safeCountry,
        locationText: safeLocationText,
        nickname: normalizeRouletteNickname(data.nickname),
        location: null
    };
}

function getPublicProfile(profile, includeNickname = true) {
    if (!profile) {
        return { gender: "unknown", country: "Unbekannt", locationLabel: "", nickname: "" };
    }

    return {
        gender: profile.gender || "unknown",
        country: profile.country && profile.country !== "all" ? profile.country : "Unbekannt",
        locationLabel: profile.location?.label || profile.locationText || "",
        ...(includeNickname ? { nickname: profile.nickname || "" } : {})
    };
}

function removeFromWaiting(ws) {
    const index = waitingClients.indexOf(ws);
    if (index !== -1) {
        waitingClients.splice(index, 1);
    }
}

function countriesCompatible(firstProfile, secondProfile) {
    if (!firstProfile || !secondProfile) return true;

    const firstCountry = firstProfile.country || "all";
    const secondCountry = secondProfile.country || "all";

    return (
        firstCountry === "all" ||
        secondCountry === "all" ||
        firstCountry === secondCountry
    );
}

function strictlyMatches(firstWs, secondWs) {
    const firstProfile = profiles.get(firstWs);
    const secondProfile = profiles.get(secondWs);

    if (!firstProfile || !secondProfile) return false;
    if (isBlocked(firstWs, secondWs)) return false;

    return (
        (firstProfile.search === "all" || firstProfile.search === secondProfile.gender) &&
        (secondProfile.search === "all" || secondProfile.search === firstProfile.gender) &&
        firstWs.lastSkippedPartner !== secondWs && secondWs.lastSkippedPartner !== firstWs &&
        countriesCompatible(firstProfile, secondProfile) && canPayForPair(firstWs, secondWs)
    );
}

function canFallbackMatch(firstWs, secondWs) {
    return false;
}

function findWaitingMatch(ws) {
    for (const candidate of [...waitingClients]) {
        if (candidate === ws || candidate.readyState !== WebSocket.OPEN) continue;

        if (!hasSearchQuota(candidate)) limitSearch(candidate);
        if (strictlyMatches(ws, candidate)) {
            return candidate;
        }
    }

    return null;
}

function queueSearch(ws) {
    if (!isOpen(ws) || !ws.chatActive || ws.startPending || pairs.has(ws) || !profiles.has(ws) || isAddressBanned(ws.clientAddress)) return;
    removeFromWaiting(ws);
    if (!hasSearchQuota(ws)) limitSearch(ws);
    const partner = findWaitingMatch(ws);
    if (partner) matchClients(ws, partner);
    else {
        waitingClients.push(ws);
        sendJson(ws, { type: "no-match" });
    }
}
function matchClients(firstWs, secondWs) {
    if (!canPayForPair(firstWs, secondWs)) return false;
    cancelReconnect(firstWs);
    cancelReconnect(secondWs);
    const matchId = crypto.randomUUID();
    firstWs.lastSkippedPartner = secondWs.lastSkippedPartner = null;
    firstWs.matchId = secondWs.matchId = matchId;
    for(const [reporter,target] of [[firstWs,secondWs],[secondWs,firstWs]]){
        if(!reporter.reportTargets)reporter.reportTargets=createRecentReportTargets({ttlMs:30*60*1000,max:10});
        reporter.reportTargets.set(matchId,adminStore.enabled?adminStore.addressHash(target.clientAddress):null,{targetName:profiles.get(target)?.nickname||'Gast',reporterName:profiles.get(reporter)?.nickname||'Gast',targetRef:target.historySession,reporterRef:reporter.historySession});
    }
    reserveMatchQuota(firstWs, secondWs, matchId);
    removeFromWaiting(firstWs);
    removeFromWaiting(secondWs);

    pairs.set(firstWs, secondWs);
    pairs.set(secondWs, firstWs);

    const firstProfile = profiles.get(firstWs);
    const secondProfile = profiles.get(secondWs);
    const distanceKm = calculateDistanceKm(firstProfile?.location, secondProfile?.location);

    firstWs.send(JSON.stringify({
        type: "matched",
        matchId,
        should_offer: true,
        partner: getPublicProfile(secondProfile),
        distanceKm
    }));
    secondWs.send(JSON.stringify({
        type: "matched",
        matchId,
        should_offer: false,
        partner: getPublicProfile(firstProfile),
        distanceKm
    }));
}

function releaseClient(ws, notifyPartner = true, resumePartner = false) {
    cancelReconnect(ws);
    removeFromWaiting(ws);

    const partner = pairs.get(ws);
    if (!partner) return;

    cancelReconnect(partner);
    pairs.delete(ws);
    pairs.delete(partner);
    settleMatchQuota(ws.matchId, false);
    ws.matchId = partner.matchId = null;
    rememberPartner(ws, partner);
    rememberPartner(partner, ws);
    sendHistory(ws);
    sendHistory(partner);

    if (notifyPartner && isOpen(partner)) {
        sendJson(partner, { type: "partner-left" });
        if (resumePartner) setImmediate(() => queueSearch(partner));
    }
}

function banClientByAddress(address) {
    if (!address) return;

    community.ban(address);

    Array.from(wss.clients).forEach((client) => {
        if (client.clientAddress !== address) return;

        releaseClient(client, true);
        removeFromWaiting(client);
        profiles.delete(client);

        if (client.readyState === WebSocket.OPEN) {
            sendJson(client, { type: "banned" });
            client.close();
        }
    });
}

app.post("/admin/login", (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!ADMIN_PASSWORD) {
        return res.status(503).json({ ok: false, error: "Admin-Login ist nicht eingerichtet." });
    }
    const now = Date.now();
    const bucket = adminLoginBucket(req, now);
    if (bucket.count >= ADMIN_LOGIN_MAX_FAILURES || adminGlobalAttempts.count >= ADMIN_LOGIN_GLOBAL_MAX) {
        const resetAt = Math.max(bucket.count >= ADMIN_LOGIN_MAX_FAILURES ? bucket.resetAt : now,
            adminGlobalAttempts.count >= ADMIN_LOGIN_GLOBAL_MAX ? adminGlobalAttempts.resetAt : now);
        res.set("Retry-After", String(Math.max(1, Math.ceil((resetAt - now) / 1000))));
        return res.status(429).json({ ok: false, error: "Zu viele Anmeldeversuche. Bitte warte einige Minuten." });
    }
    const password = req.body?.password;
    const valid = typeof password === "string" && password.length <= 1024 &&
        crypto.timingSafeEqual(
            crypto.createHash("sha256").update(password).digest(),
            crypto.createHash("sha256").update(ADMIN_PASSWORD).digest()
        );
    if (!valid) {
        bucket.count++;
        adminGlobalAttempts.count++;
        return res.status(401).json({ ok: false, error: "Falsches Passwort" });
    }
    bucket.count = 0;

    const token = createAdminToken();
    adminSessions.set(token, Date.now());
    res.json({ ok: true, token });
});

app.post("/admin/logout", requireAdmin, (req, res) => {
    const token = req.headers["x-admin-token"];
    adminSessions.delete(token);
    res.json({ ok: true });
});

app.get("/admin/overview", requireAdmin, async (req, res) => {
    const result=collectAdminOverview();
    try { result.moderation=await adminStore.call("overview"); result.moderation.bansReady=bansReady; }
    catch { result.moderation={error:"Moderationsspeicher nicht erreichbar. Keine falschen Nullwerte."}; }
    res.json({ok:true,...result});
});

app.post("/admin/quota", requireAdmin, (req, res) => {
    const { clientId, action } = req.body || {};
    const client = [...wss.clients].find(ws => isOpen(ws) && ws.clientId === Number(clientId));
    if (!client) return res.status(404).json({ ok: false, error: "Nutzer nicht gefunden" });
    if (action !== "refill") return res.status(400).json({ ok: false, error: "Ungültige Aktion" });
    const q = quotaFor(client);
    q.remaining = QUOTA_MAX;
    q.resetAt = 0;
    q.exhaustions = 0;
    broadcastQuota(client.quotaKey);
    res.json({ ok: true, quota: quotaState(client) });
});

app.post("/admin/ban",requireAdmin,async(req,res)=>{
 const {address,clientId,hash}=req.body||{};
 try{
 const targetAddress=address||Array.from(wss.clients).find(c=>c.clientId===Number(clientId))?.clientAddress;
 const h=hash||adminStore.addressHash(targetAddress);
 if(!/^[a-f0-9]{64}$/.test(h||""))return res.status(400).json({error:"Kein gültiges Sperrziel"});
 await adminStore.call("ban",{hash:h});
 bannedAddresses.set(h,Date.now()+30*86400000);
 const addresses=new Set([...wss.clients].map(c=>c.clientAddress).concat([...community.wss.clients].map(c=>c.address)));
 for(const a of addresses)if(adminStore.addressHash(a)===h)banClientByAddress(a);
 broadcastUserCount();res.json({ok:true});
 }catch{res.status(503).json({error:"Sperre konnte nicht dauerhaft gespeichert werden"});}
});
app.post("/admin/guest-unban",requireAdmin,async(req,res)=>{
 const ref=req.body?.ref;if(!guestRef(ref))return res.status(400).json({error:"Ungültige Gastkennung"});
 try{await adminStore.call("guestLift",{ref});guestSuspensions.delete(ref);res.json({ok:true});}catch{res.status(503).json({error:"Entsperren fehlgeschlagen"});}
});
app.post("/admin/unban",requireAdmin,async(req,res)=>{
 try{const h=req.body?.hash||adminStore.addressHash(req.body?.address);
 if(!/^[a-f0-9]{64}$/.test(h||""))return res.status(400).json({error:"Ungültige Sperre"});
 await adminStore.call("unban",{hash:h});bannedAddresses.delete(h);res.json({ok:true});}
 catch{res.status(503).json({error:"Entsperren fehlgeschlagen"});}
});
app.post("/admin/moderation",requireAdmin,async(req,res)=>{
 const {action,id,status,reply}=req.body||{};
 const valid={reportStatus:["open","reviewed","dismissed","actioned"],accountReportStatus:["open","reviewing","closed"],supportUpdate:["open","reviewing","closed"],accountMessage:["open"]};
 if(!valid[action]?.includes(status)||!(/^[a-f0-9-]{36}$/i.test(id||""))||(reply!==undefined&&(!["supportUpdate","accountMessage"].includes(action)||typeof reply!=="string"||!reply.trim()||reply.length>2000)))return res.status(400).json({error:"Ungültige Aktion"});
 try{await adminStore.call(action,{id,status,...(reply!==undefined?{reply:reply.trim(),message:reply.trim()}:{})});res.json({ok:true});}
 catch{res.status(503).json({error:"Änderung konnte nicht gespeichert werden"});}
});
// A case mailbox uses a browser-generated secret, never a nickname or IP as identity.
function caseLiveParticipant(channel,ref){
 if(channel==="text"&&guestRef(ref))return community.moderationUser(ref);
 if(channel==="video"&&caseUuid(ref)){
  const client=[...wss.clients].find(c=>isOpen(c)&&c.historySession===ref);
  if(client)return {name:profiles.get(client)?.nickname||"Gast",online:true,status:getClientState(client),gender:profiles.get(client)?.gender,kind:"Videochat-Gast",clientId:client.clientId};
 }
 return null;
}
app.post("/admin/cases",requireAdmin,async(req,res)=>{
 res.set("Cache-Control","no-store");
 const {action,id,account,note,priority,message,seenAt}=req.body||{};
 if(!caseUuid(id))return res.status(400).json({error:"Ungültige Fallnummer"});
 try{
  if(action==="get"){
   const c=await adminStore.call(account===true?"accountCaseGet":"caseGet",{id});
   if(account===true)return res.json({case:c});
   const legacy=legacyTarget(c),targetRef=c.target_ref||legacy;
   const target=caseLiveParticipant(c.channel,targetRef);
   const reporter=caseLiveParticipant(c.channel,c.reporter_ref);
   return res.json({case:{...c,target_profile:target|| (c.target_snapshot?.name?{...c.target_snapshot,online:false}:null),reporter_profile:reporter||(c.reporter_snapshot?.name?{...c.reporter_snapshot,online:false}:null),legacy_ref:!c.target_ref?legacy:null}});
  }
  if(["suspend","lift","warn"].includes(action)&&account!==true){
   const {minutes,reason}=req.body;
   if(action==="suspend"&&![60,1440,10080,43200,129600].includes(minutes))return res.status(400).json({error:"Ungültige Sperrfrist"});
   if(action!=="lift"&&(typeof reason!=="string"||!reason.trim()||reason.length>500))return res.status(400).json({error:"Bitte einen Grund eingeben"});
   const b=await adminStore.call("caseSanction",{id,action,minutes,reason});
   if(b.scope==="text"){
    if(action==="suspend"){guestSuspensions.set(b.ref,{expires_at:b.expires_at,reason});community.suspendGuest(b.ref);}
    else if(action==="lift")guestSuspensions.delete(b.ref);
    else community.deliverWarnings(b.ref);
   }else if(b.scope==="address"){
    if(action==="suspend"){bannedAddresses.set(b.ref,Date.parse(b.expires_at));const addresses=new Set([...wss.clients].map(c=>c.clientAddress).concat([...community.wss.clients].map(c=>c.address)));for(const a of addresses)if(adminStore.addressHash(a)===b.ref)banClientByAddress(a);}
    else if(action==="lift")bannedAddresses.delete(b.ref);
   }
   broadcastUserCount();return res.json({ok:true});
  }
  if(action==="reply"&&caseTextOk(message)){
   const sent=await adminStore.call("caseReplyAdmin",{id,message:message.trim()});
   if(sent?.channel==="text"&&guestRef(sent.reporter_ref))void community.refreshCaseChat(sent.reporter_ref);
  }else if(action==="note"&&typeof note==="string"&&note.length<=1000&&["normal","high","urgent"].includes(priority)){
   await adminStore.call("caseNote",{id,note:note.trim(),priority});
  }else if(action==="seen"&&caseSeenAtOk(seenAt)){
   await adminStore.call("caseAdminSeen",{id,seenAt});
  }else return res.status(400).json({error:"Ungültige Fallaktion"});
  return res.json({ok:true});
 }catch{return res.status(503).json({error:"Fall nicht verfügbar oder Änderung nicht gespeichert. Bei Antworten: maximal 30 Nachrichten je Fall."});}
});
const caseRate=new Map();
app.post("/api/report-cases",async(req,res)=>{
 res.set("Cache-Control","no-store");
 let origin;try{origin=new URL(req.headers.origin);}catch{return res.sendStatus(403);}
 if(origin.host!==req.headers.host||!["http:","https:"].includes(origin.protocol))return res.sendStatus(403);
 const input=caseRouteInput(req.body);
 if(!input)return res.status(400).json({error:"Ungültiger Zugang oder Nachricht"});
 if(!adminStore.enabled)return res.status(503).json({error:"Meldungs-Postfach vorübergehend nicht verfügbar"});
 const now=Date.now(),key=adminStore.hash("case-rate",normalizeIp(getClientAddress(req))||"unknown");
 for(const [k,v] of caseRate)if(v.until<=now)caseRate.delete(k);
 if(!caseRate.has(key)&&caseRate.size>=10000)return res.status(429).json({error:"Bitte später erneut versuchen"});
 const b=caseRate.get(key)||{reads:0,writes:0,until:now+3600000};caseRate.set(key,b);
 if(++b.reads>240||(input.action==="caseReplyGuest"&&++b.writes>20))return res.status(429).json({error:"Bitte später erneut versuchen"});
 const {action,...data}=input;
 try{
  const result=await adminStore.call(action,{...data,hash:caseOwnerHash(adminStore,req.body.token)});
  return res.json(action==="caseMine"?{items:result}:action==="caseUnread"?result:{ok:true});
 }catch{return res.status(503).json({error:"Fall nicht verfügbar oder Nachricht nicht gespeichert. Bitte später prüfen."});}
});
const supportRate=new Map();
app.post("/api/support",async(req,res)=>{
 res.set("Cache-Control","no-store");
 let origin;try{origin=new URL(req.headers.origin);}catch{return res.sendStatus(403);}
 if(origin.host!==req.headers.host||!(["http:","https:"].includes(origin.protocol)))return res.sendStatus(403);
 const {action,token,message,kind,id}=req.body||{};
 if(!/^[a-f0-9]{64}$/.test(token||""))return res.status(400).json({error:"Ungültiger Zugang"});
 const now=Date.now(),address=normalizeIp(getClientAddress(req)),key=adminStore.enabled?adminStore.hash("support-rate",address):"unavailable";
 for(const [k,v] of supportRate)if(v.until<=now)supportRate.delete(k);
 if(!supportRate.has(key)&&supportRate.size>=10000)return res.status(429).json({error:"Bitte später versuchen"});
 const bucket=supportRate.get(key)||{reads:0,writes:0,until:now+3600000};supportRate.set(key,bucket);
 if(++bucket.reads>240||(action==="new"&&++bucket.writes>15))return res.status(429).json({error:"Bitte später erneut versuchen"});
 try{
  const hash=adminStore.hash("support-owner",token);
  if(action==="mine")return res.json({items:await adminStore.call("supportMine",{hash})});
  if(action!=="new"||!["support","bug"].includes(kind)||typeof message!=="string"||!message.trim()||message.length>2000||!/^[a-f0-9-]{36}$/i.test(id||""))return res.status(400).json({error:"Ungültige Nachricht"});
  await adminStore.call("supportNew",{hash,kind,message:message.trim(),id});
  res.json({ok:true});
 }catch{res.status(503).json({error:"Speicherung fehlgeschlagen. Bitte später erneut versuchen."});}
});

app.post("/admin/disconnect", requireAdmin, (req, res) => {
    const { clientId } = req.body || {};
    const targetClient = Array.from(wss.clients).find((client) => client.clientId === Number(clientId));

    if (!targetClient) {
        return res.status(404).json({ ok: false, error: "Nutzer nicht gefunden" });
    }

    targetClient.chatActive = false;
    targetClient.startRevision++;
    targetClient.startPending = false;
    releaseClient(targetClient, true);
    removeFromWaiting(targetClient);

    if (targetClient.readyState === WebSocket.OPEN) {
        targetClient.send(JSON.stringify({ type: "partner-left" }));
    }

    broadcastUserCount();
    res.json({ ok: true });
});

app.post("/admin/message", requireAdmin, async (req, res) => {
    const { clientId, text, messageTarget } = req.body || {};
    const targetClient = Array.from(wss.clients).find((client) => client.clientId === Number(clientId) && client.historySession===messageTarget);
    const messageText = String(text || "").trim();

    if (!targetClient || !isOpen(targetClient)) {
        return res.status(404).json({ ok: false, error: "Nutzer nicht gefunden" });
    }

    if (!messageText || messageText.length>2000) {
        return res.status(400).json({ ok: false, error: "Nachricht muss 1 bis 2000 Zeichen enthalten" });
    }

    const adminMessage = {
        id: nextAdminMessageId++,
        createdAt: new Date().toISOString(),
        clientId: targetClient.clientId,
        address: targetClient.clientAddress,
        text: messageText
    };

    const receipt=await liveAdminDelivery.deliver(targetClient,messageText);
    if(receipt.status==="failed"||receipt.status==="busy")return res.status(503).json({error:receipt.status==="busy"?"Zu viele Nachrichten gleichzeitig. Bitte erneut versuchen.":"Verbindung zum Nutzer unterbrochen. Zustellung nicht bestätigt."});
    adminMessage.delivery=receipt.status;
    adminMessages.push(adminMessage);
    if(adminMessages.length>50)adminMessages.shift();

    res.json({ ok: true, delivery:receipt.status, message:adminMessage });
});

app.get("/admin/supabase/overview", requireAdmin, async (req, res) => {
    try {
        const accessToken = getSupabaseAccessToken(req);
        const [stats, profilesOverview] = await Promise.all([
            callSupabaseRpc("admin_dashboard_stats", accessToken),
            callSupabaseRpc("admin_profiles_overview", accessToken)
        ]);

        res.json({
            ok: true,
            stats,
            profiles: Array.isArray(profilesOverview) ? profilesOverview : []
        });
    } catch (error) {
        res.status(400).json({
            ok: false,
            error: error.message || "Supabase-Daten konnten nicht geladen werden"
        });
    }
});

app.post("/api/profile/save", async (req, res) => {
    const accessToken = getSupabaseAccessToken(req);
    if (!accessToken) {
        return res.status(401).json({ ok: false, error: "Supabase-Session fehlt" });
    }

    const userId = String(req.body?.id || "").trim();
    if (!userId) {
        return res.status(400).json({ ok: false, error: "Profil-ID fehlt" });
    }

    const payload = normalizeProfileSavePayload(req.body);
    const requestedAvatar = String(req.body?.avatar_url || "").trim();
    let phase = "start";

    try {
        if (requestedAvatar.startsWith("data:image/")) {
            phase = "avatar_upload";
            payload.avatar_url = await uploadProfileAvatar(accessToken, userId, requestedAvatar);
        } else if (requestedAvatar) {
            payload.avatar_url = requestedAvatar;
        }

        let savedProfile = null;

        phase = "rest_patch_profile";
        let patchResult = await patchSupabaseProfile(accessToken, userId, payload);
        if (!Array.isArray(patchResult) || patchResult.length === 0) {
            phase = "rest_insert_profile";
            patchResult = await insertSupabaseProfile(accessToken, { id: userId, ...payload });
        }
        savedProfile = Array.isArray(patchResult) ? (patchResult[0] || null) : patchResult;

        if (!savedProfile) {
            phase = "rest_fetch_profile";
            const fetched = await fetchSupabaseProfile(accessToken, userId);
            savedProfile = Array.isArray(fetched) ? (fetched[0] || null) : fetched;
        }

        if (!savedProfile) {
            return res.status(500).json({
                ok: false,
                error: "Profil wurde nicht zurückgegeben. Bitte Render-Logs prüfen."
            });
        }

        if (requestedAvatar && !savedProfile.avatar_url) {
            return res.status(500).json({
                ok: false,
                error: "Profilbild-Upload wurde angefordert, aber avatar_url blieb in Supabase leer."
            });
        }

        return res.json({ ok: true, profile: savedProfile });
    } catch (error) {
        const message = error?.message || "Profil konnte serverseitig nicht gespeichert werden.";
        console.error("[profile-save]", {
            phase,
            userId,
            hasAvatar: Boolean(requestedAvatar),
            message
        });
        return res.status(500).json({
            ok: false,
            error: `[${phase}] ${message}`
        });
    }
});

app.post("/api/direct-chat/delete-message", async (req, res) => {
    const accessToken = getSupabaseAccessToken(req);
    const messageId = String(req.body?.messageId || "").trim();

    if (!accessToken) {
        return res.status(401).json({ ok: false, error: "Supabase-Session fehlt" });
    }

    if (!messageId) {
        return res.status(400).json({ ok: false, error: "Nachrichten-ID fehlt" });
    }

    try {
        const result = await deleteSupabaseDirectMessages(
            accessToken,
            `id=eq.${encodeURIComponent(messageId)}&select=id`
        );
        return res.json({ ok: true, deleted: Array.isArray(result) ? result.length : 0 });
    } catch (error) {
        return res.status(500).json({
            ok: false,
            error: error.message || "Nachricht konnte nicht gelöscht werden"
        });
    }
});

app.post("/api/direct-chat/clear", async (req, res) => {
    const accessToken = getSupabaseAccessToken(req);
    const contactId = String(req.body?.contactId || "").trim();

    if (!accessToken) {
        return res.status(401).json({ ok: false, error: "Supabase-Session fehlt" });
    }

    if (!contactId) {
        return res.status(400).json({ ok: false, error: "Kontakt-ID fehlt" });
    }

    try {
        const userData = await httpsRequestJson(`${SUPABASE_URL}/auth/v1/user`, {
            method: "GET",
            headers: {
                "apikey": SUPABASE_ANON_KEY,
                "Authorization": `Bearer ${accessToken}`
            }
        });
        const userId = String(userData?.id || "").trim();
        if (!userId) {
            return res.status(401).json({ ok: false, error: "Benutzer konnte nicht ermittelt werden" });
        }

        const filter = [
            `or=(and(sender_id.eq.${encodeURIComponent(userId)},recipient_id.eq.${encodeURIComponent(contactId)}),and(sender_id.eq.${encodeURIComponent(contactId)},recipient_id.eq.${encodeURIComponent(userId)}))`,
            "select=id"
        ].join("&");

        const result = await deleteSupabaseDirectMessages(accessToken, filter);
        return res.json({ ok: true, deleted: Array.isArray(result) ? result.length : 0 });
    } catch (error) {
        return res.status(500).json({
            ok: false,
            error: error.message || "Chat konnte nicht gelöscht werden"
        });
    }
});

wss.on("connection", (ws, req) => {
    ws.clientId = nextClientId++;
    const presence=readVideoPresence(req,ws.clientId);
    ws.presenceKey=presence.key;
    ws.presenceMode=presence.mode;
    ws.historySession = crypto.randomUUID();
    ws.recentPartners = [];
    ws.sessionBlocks = new Set();
    historySessions.set(ws.historySession, ws);
    ws.chatActive = false;
    ws.startRevision = 0;
    ws.clientAddress = normalizeIp(getClientAddress(req));
    ws.quotaKey = readQuotaId(req) || "legacy:" + ws.clientAddress;
    ws.connectedAt = new Date().toISOString();
    ws.geo = {
        country: "Lädt...",
        region: "-",
        city: "-",
        asn: "-"
    };

    lookupGeoInfo(ws.clientAddress)
        .then((geo) => {
            ws.geo = geo;
        })
        .catch(() => {});

    if (isAddressBanned(ws.clientAddress)) {
        sendJson(ws, { type: "banned" });
        historySessions.delete(ws.historySession);
        ws.close();
        return;
    }

    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
    ws.on("error", () => { technicalCounts.videoSocket++; ws.terminate(); });
    console.log("Neuer Client verbunden");
    broadcastUserCount();
    sendQuota(ws);

    const checkSignal = createRateGuard();
    ws.on("message", async (msg) => {
        const data = parseIncomingMessage(msg);
        const rate = checkSignal(data?.type);
        if (rate === "close") { ws.terminate(); return; }
        if(rate!=="allow"&&data?.type==="report"){sendJson(ws,{type:"report-error",requestId:typeof data.requestId==="string"?data.requestId.slice(0,64):"",message:"Zu viele Meldungen. Bitte kurz warten."});return;}
        if (rate === "warn") sendJson(ws, { type: "error", message: "Zu viele Anfragen. Bitte kurz warten." });
        if (rate !== "allow") return;

        if (!data || typeof data.type !== "string") {
            sendJson(ws, { type: "error", message: "Ungültige Nachricht." });
            return;
        }

        if (data.type === "admin-message-received") {
            liveAdminDelivery.acknowledge(ws,data.id);
        } else if (data.type === "presence-ping") {
            if (["video","landing"].includes(data.view)) {
                const mode=ws.chatActive||pairs.has(ws)?"video":data.view;
                if(ws.presenceMode!==mode){ws.presenceMode=mode;broadcastUserCount();}
            }
            sendJson(ws, { type: "presence-pong" });
        } else if (data.type === "quota-get") {
            sendQuota(ws);
        } else if (data.type === "match-connected") {
            if (data.matchId === ws.matchId && pairs.has(ws)) settleMatchQuota(ws.matchId, true);
        } else if (data.type === "match-failed") {
            if (data.matchId !== ws.matchId || !pairs.has(ws)) return;
            ws.lastSkippedPartner = pairs.get(ws);
            releaseClient(ws, true, true);
            queueSearch(ws);
        } else if (data.type === "start") {
            const revision = ++ws.startRevision;
            ws.historyEnabled = data.historyV1 === true;
            ws.chatActive = true;
            if(ws.presenceMode!=="video"){ws.presenceMode="video";broadcastUserCount();}
            ws.startPending = true;
            releaseClient(ws, true, true);
            const profile = normalizeProfile(data);
            if (profile.locationText) {
                profile.location = await geocodeLocationText(profile.locationText);
            }

            if (!isOpen(ws) || ws.startRevision !== revision || isAddressBanned(ws.clientAddress)) return;
            ws.startPending = false;
            profiles.set(ws, profile);
            sendHistory(ws);
            removeFromWaiting(ws);

            queueSearch(ws);
        } else if (data.type === "history-get") {
            sendHistory(ws);
        } else if (data.type === "reconnect-request") {
            requestReconnect(ws, data.id);
        } else if (data.type === "reconnect-response") {
            respondReconnect(ws, data);
        } else if (data.type === "reconnect-cancel") {
            if (ws.pendingReconnect?.id === data.id) cancelReconnect(ws);
        } else if (data.type === "next" || data.type === "stop") {
            ws.startRevision++;
            ws.startPending = false;
            ws.chatActive = false;
            if (data.type === "next") {
                const partner = pairs.get(ws);
                if (partner) ws.lastSkippedPartner = partner;
            } else ws.lastSkippedPartner = null;
            releaseClient(ws, true, true);

            if (data.type === "stop") {
                removeFromWaiting(ws);
            }
        } else if (data.type === "report") {
            const requestId=typeof data.requestId==="string"?data.requestId.slice(0,64):"";
            const matchId=typeof data.matchId==="string"?data.matchId:ws.matchId;
            const target=ws.reportTargets?.get(matchId);
            if(!target){sendJson(ws,{type:"report-error",requestId,message:"Dieser Videochatpartner ist nicht mehr sicher zuordenbar. Bitte nutze gegebenenfalls den Support."});return;}
            const reason=String(data.reason||"Sonstiges").trim().slice(0,120)||"Sonstiges";
            const offline=ws.matchId!==matchId||!pairs.has(ws);
            const details=(offline?"Letzter/ früherer Videokontakt (nicht mehr verbunden). ":"")+String(data.details||"").trim().slice(0,930);
            try{
                await adminStore.call("report",{id:crypto.randomUUID(),channel:"video",reason,details,hash:target.hash,reporterName:reportClean(target.reporterName,40),targetName:reportClean(target.targetName,40),nameSource:"server",caseOwnerHash:caseOwnerHash(adminStore,data.caseToken),reporterRef:target.reporterRef||ws.historySession,targetRef:target.targetRef||null,targetResolved:!!target.targetRef,...reportEvidence({...data,description:data.description??data.details})});
                sendJson(ws,{type:"report-saved",requestId});
            }catch{sendJson(ws,{type:"report-error",requestId,message:"Meldung konnte nicht gespeichert werden. Bitte erneut versuchen."});}
        } else if (data.type === "block") {
            const partner = pairs.get(ws);

            if (partner) {
                ws.sessionBlocks.add(partner.historySession);
                partner.sessionBlocks.add(ws.historySession);
                ws.recentPartners = pruneHistory(ws).filter(entry => entry.target !== partner.historySession);
                partner.recentPartners = pruneHistory(partner).filter(entry => entry.target !== ws.historySession);
                addMutualBlock(ws.clientAddress, partner.clientAddress);
                releaseClient(ws, true, true);

                sendJson(ws, { type: "blocked" });
                if (ws.chatActive) queueSearch(ws);
            }
        } else if (["offer", "answer", "candidate"].includes(data.type)) {
            const partner = pairs.get(ws);
            if (isOpen(partner) && (!ws.historyEnabled || data.matchId === ws.matchId)) {
                sendJson(partner, { ...data, matchId: ws.matchId });
            }
        } else {
            sendJson(ws, { type: "error", message: `Unbekannter Nachrichtentyp: ${data.type}` });
        }
    });

    ws.on("close", () => {
        liveAdminDelivery.disconnect(ws);
        console.log("Client getrennt");
        ws.chatActive = false;
        ws.startRevision++;
        historySessions.delete(ws.historySession);
        releaseClient(ws, true, true);
        ws.recentPartners = [];
        for (const client of historySessions.values()) {
            client.sessionBlocks.delete(ws.historySession);
            if (client.lastSkippedPartner === ws) client.lastSkippedPartner = null;
        }
        removeFromWaiting(ws);
        profiles.delete(ws);
        broadcastUserCount();
    });
});

// Native WebSocket ping/pong detects abandoned tabs and lost network links.
// Browsers reply automatically, even if their JavaScript timers are throttled.
const presenceHeartbeat = setInterval(() => {
    for (const client of wss.clients) {
        if (!isOpen(client)) continue;
        if (client.isAlive === false) {
            technicalCounts.videoTimeout++;
            client.terminate();
            continue;
        }
        client.isAlive = false;
        client.ping();
    }
}, 10000);
wss.on("close", () => clearInterval(presenceHeartbeat));

const PORT = process.env.PORT || 3000;
syncBans().finally(()=>{server.listen(PORT, () => console.log(`Signalisierungsserver läuft auf Port ${PORT}`));});
const banRetry=setInterval(()=>{if(!bansReady)void syncBans();},30000);banRetry.unref();
const expiryTimer=setInterval(()=>{if(bansReady){void adminStore.call("bans").catch(()=>{});void adminStore.call("guestBans").catch(()=>{});}},3600000);expiryTimer.unref();







