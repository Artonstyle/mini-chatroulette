// ACHTUNG: VERWENDEN SIE IHRE ECHTE RENDER-URL!
const WS_URL =
    window.location.protocol === "http:" || window.location.protocol === "https:"
        ? `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}`
        : "wss://mini-chatroulette.onrender.com";
try {
    localStorage.removeItem("mini-chatroulette-custom-bg");
    localStorage.removeItem("mini-chatroulette-background");
    document.body?.classList.remove("custom-bg-active");
    document.body?.style.removeProperty("--custom-bg-image");
} catch (_) {}
// A stable, anonymous browser ID is used only when the server's signed cookie is unavailable.
let presenceBrowserId="";
try {
    presenceBrowserId=localStorage.getItem("roulette-presence-id")||"";
    if(!/^[a-f0-9]{32}$/i.test(presenceBrowserId)){
        presenceBrowserId=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,"0")).join("");
        localStorage.setItem("roulette-presence-id",presenceBrowserId);
    }
} catch (_) {}
function videoPresenceView(){
    const root=document.documentElement;
    return root.classList.contains("community-landing")&&!root.classList.contains("mini-native-app")?"landing":"video";
}
function openSignalingSocket(){
    const url=new URL(WS_URL);
    url.searchParams.set("view",videoPresenceView());
    if(presenceBrowserId)url.searchParams.set("presenceId",presenceBrowserId);
    return new WebSocket(url.toString());
}
let pageLeaving=false;
let ws = openSignalingSocket();
let signalingBanned = false;
let reconnectTimer = null;
let reconnectDelay = 1000;
let presenceDeadline = null;
let presenceInterval = null;
let cameraStartPending = false;

function setOnlineCount(count = null) {
    const value = Number.isInteger(count) && count >= 50
        ? "Aktuell " + count.toLocaleString("de-DE") + " Nutzer online"
        : "Willkommen im Videochat";
    for (const id of ["onlineCount", "onlineCountMobile"]) {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    }
}

function stopPresenceMonitor() {
    clearTimeout(presenceDeadline);
    clearInterval(presenceInterval);
    presenceDeadline = presenceInterval = null;
}

function pingPresence(socket) {
    if (socket !== ws || socket.readyState !== WebSocket.OPEN || document.hidden || presenceDeadline !== null) return;
    try {
        socket.send(JSON.stringify({ type: "presence-ping", view:videoPresenceView() }));
        presenceDeadline = setTimeout(() => {
            presenceDeadline = null;
            if (socket === ws && socket.readyState === WebSocket.OPEN && !document.hidden) {
                socket.close(4000, "Presence timeout");
            }
        }, 12000);
    } catch (_) {
        socket.close();
    }
}

function scheduleSignalingReconnect(immediate = false) {
    if (pageLeaving || signalingBanned || navigator.onLine === false) return;
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) return;
    if (reconnectTimer !== null) {
        if (!immediate) return;
        clearTimeout(reconnectTimer);
    }
    const delay = immediate ? 0 : reconnectDelay + Math.floor(Math.random() * 400);
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (pageLeaving || signalingBanned || navigator.onLine === false ||
            ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) return;
        reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        ws = openSignalingSocket();
        bindSignalingSocket(ws);
    }, delay);
}
const titleEl = document.querySelector("header");

let localStream;
let peerConnection;
let dataChannel;
let isMuted = false;
let isVideoMuted = false;
let currentFacingMode = "user";
let currentVideoDeviceId = null;
let titleDragState = null;
let disconnectGraceTimer = null;
let remoteButtonsRevealTimer = null;
let manualStopRequested = false;
let manualNextRequested = false;
let mobileControlsRevealTimer = null;
let matchMetaRevealTimer = null;
let currentMatchMetaText = "";
let currentMatchId = null;
let lastReportMatchId=null,reportMatchId=null,pendingVideoReport=null,videoReportWidget=null;
const reportChatByMatch=new Map();
let currentPartnerNickname = "";

function setPartnerNickname(value = "") {
    currentPartnerNickname = typeof value === "string" ? value.trim() : "";
    const heading = document.getElementById("videoChatHeading");
    if (heading) heading.textContent = currentPartnerNickname ? "Nachrichten · " + currentPartnerNickname : "Nachrichten";
}
let queuedIce = [];
let videoHistory = [];
let reconnectState = null;
let historyNotice = "";
const historyDialog = document.getElementById("rouletteHistoryDialog");
const historyList = document.getElementById("rouletteHistoryList");
const historyStatus = document.getElementById("rouletteHistoryStatus");
const historyButtons = [document.getElementById("rouletteHistoryButton"), document.getElementById("rouletteHistoryMobile")].filter(Boolean);

function sendHistoryEvent(payload) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(payload));
    return true;
}

function renderVideoHistory() {
    if (!historyDialog) return;
    historyList.replaceChildren();
    historyStatus.textContent = historyNotice;
    historyButtons.forEach(button => { button.disabled = ws.readyState !== WebSocket.OPEN; });

    const action = (label, fn, disabled = false) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.disabled = disabled;
        button.addEventListener("click", fn);
        return button;
    };
    if (reconnectState?.incoming) {
        const prompt = document.createElement("p");
        prompt.textContent = "Ein früherer Chatpartner möchte dich erneut verbinden. Wenn du annimmst, endet dein aktueller Videochat.";
        historyList.append(prompt,
            action("Annehmen", () => replyToReconnect(true)),
            action("Ablehnen", () => replyToReconnect(false)));
        return;
    }
    if (reconnectState) {
        historyList.append(action("Anfrage abbrechen", () => {
            sendHistoryEvent({ type: "reconnect-cancel", id: reconnectState.id });
            reconnectState = null;
            historyNotice = "Anfrage abgebrochen.";
            renderVideoHistory();
        }, !reconnectState.id));
    }
    if (!videoHistory.length) {
        const empty = document.createElement("p");
        empty.textContent = "Noch keine früheren Chatpartner.";
        historyList.append(empty);
    }
    for (const [index, entry] of videoHistory.entries()) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "roulette-history-entry";
        row.disabled = !entry.available || !!reconnectState;
        const person = document.createElement("span");
        person.className = "roulette-history-person";
        const label = document.createElement("strong");
        label.textContent = entry.nickname || "Chatpartner " + (index + 1);
        const time = document.createElement("small");
        time.textContent = new Date(entry.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) + (index === 0 ? " Uhr · Letzter Chat" : " Uhr");
        person.append(label, time);
        const state = document.createElement("span");
        state.className = "roulette-history-action";
        state.textContent = entry.available ? "Erneut verbinden ›" : "Nicht verfügbar";
        row.append(person, state);
        row.addEventListener("click", () => inviteRecentPartner(entry));
        historyList.append(row);
    }
}

function openVideoHistory() {
    sendHistoryEvent({ type: "history-get" });
    if (historyDialog && !historyDialog.open) historyDialog.showModal();
    renderVideoHistory();
}

function inviteRecentPartner(entry) {
    if (!entry || reconnectState) return;
    historyNotice = "Anfrage wird gesendet …";
    // Lock the buttons until the server confirms or rejects the invitation.
    reconnectState = { id: null, incoming: false };
    if (!sendHistoryEvent({ type: "reconnect-request", id: entry.id })) {
        reconnectState = null;
        historyNotice = "Server nicht erreichbar.";
    }
    openVideoHistory();
}

function replyToReconnect(accept) {
    if (!reconnectState?.incoming) return;
    sendHistoryEvent({ type: "reconnect-response", id: reconnectState.id, accept });
    reconnectState = null;
    historyNotice = accept ? "Verbindung wird angefragt …" : "Anfrage abgelehnt.";
    renderVideoHistory();
}

if (historyDialog) {
    historyButtons.forEach(button => button.addEventListener("click", openVideoHistory));
    document.getElementById("rouletteHistoryClose").addEventListener("click", () => {
        if (reconnectState?.incoming) replyToReconnect(false);
        historyDialog.close();
    });
    historyDialog.addEventListener("cancel", () => {
        if (reconnectState?.incoming) replyToReconnect(false);
    });
    // Refresh availability while the controls are present, including after a skip.
    setInterval(() => {
        if (historyDialog.open) sendHistoryEvent({ type: "history-get" });
    }, 5000);
}

function setMobileBottomMenuVisible(visible) {
    window.dispatchEvent(new CustomEvent("mini-chatroulette:set-mobile-menu-visibility", {
        detail: { visible: !!visible }
    }));
}

// DOM-Elemente
const localVideo = document.getElementById("localVideo");
const remoteVideo = document.getElementById("remoteVideo");
const messagesDiv = document.querySelector(".chat-messages");
const input = document.querySelector(".chat-input input");
const sendBtn = document.querySelector(".btn-send");
const startBtn = document.querySelector(".btn-start");
const nextBtn = document.querySelector(".btn-next");
const stopBtn = document.querySelector(".btn-stop");
const reportBtn = document.querySelector(".btn-report");
const blockBtn = document.querySelector(".btn-block");
const moderationMenuBtn = document.querySelector(".btn-moderation-menu");
const moderationActions = document.querySelector(".moderation-actions");
const moderationMenu = document.querySelector(".moderation-menu");
const reportPanel = document.querySelector(".report-panel");
const reportReasonSelect = document.getElementById("reportReason");
const reportTextInput = document.getElementById("reportText");
const reportSendBtn = document.querySelector(".btn-report-send");
const reportCancelBtn = document.querySelector(".btn-report-cancel");
const muteBtn = document.getElementById("btnMute");
const videoBtn = document.getElementById("btnVideo");
const cameraBtn = document.getElementById("btnCamera");
const layoutBtn = document.getElementById("btnLayout");
const desktopLayoutToggle = document.getElementById("desktopLayoutToggle");
const themeToggleDesktop = document.getElementById("themeToggleDesktop");
const themeToggleMobile = document.getElementById("themeToggleMobile");
const bgToggleDesktop = document.getElementById("bgToggleDesktop");
const bgToggleMobile = document.getElementById("bgToggleMobile");
const localBgInput = document.getElementById("localBgInput");
const remoteWrap = document.querySelector(".remote-wrap");
const localVideoWrap = document.querySelector(".local-video-wrap");
const localVideoControls = document.querySelector(".local-video-controls");

// Overlay-Elemente
const remoteStatus = document.getElementById("remoteStatus");
const remoteStatusTitle = document.querySelector(".remote-status-title");
const remoteStatusSub = document.querySelector(".remote-status-sub");
const matchMetaBar = document.getElementById("matchMetaBar");

// Für Profil-Logik
const genderSelect = document.getElementById("gender");
const searchSelect = document.getElementById("search");
let womenQuota = null;
let quotaRefreshRequested = false;
let quotaFallback = false;
function updateQuotaDisplay() {
    const info = document.getElementById("womenQuota");
    const live = document.getElementById("liveWomenQuota");
    const selected = searchSelect.value === "female";
    const cooling = Boolean(womenQuota?.resetAt && womenQuota.resetAt > Date.now());
    if (!cooling && womenQuota?.remaining > 0) quotaFallback = false;
    const visible = selected || quotaFallback;
    if (info) info.hidden = !visible;
    if (live) live.hidden = !visible;
    if (!visible && !womenQuota?.resetAt) return;
    let short = "Tokens: –", detail = "Token-Stand wird geladen …";
    if (womenQuota) {
        const seconds = Math.max(0, Math.ceil((womenQuota.resetAt - Date.now()) / 1000));
        short = womenQuota.remaining + "/" + womenQuota.max + " Tokens";
        const time = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
        detail = short + (seconds ? " · Frauen wieder in " + time : " · nur bei verbundenem Frauen-Chat");
        if (quotaFallback) {
            short = "Zufall · " + (seconds ? time : short);
            detail = "Zufallssuche aktiv · " + detail;
        }
        if (womenQuota.resetAt && seconds === 0 && !quotaRefreshRequested) {
            quotaRefreshRequested = sendHistoryEvent({type:"quota-get"});
        }
    }
    if (info) info.textContent = detail;
    if (live) live.textContent = short;
}
function applyQuota(data) {
    womenQuota = { remaining: data.remaining, max: data.max, resetAt: data.resetAt };
    quotaRefreshRequested = false;
    updateQuotaDisplay();
}
function quotaExhausted() {
    return searchSelect.value === "female" && womenQuota && womenQuota.remaining <= 0 &&
        (!womenQuota.resetAt || womenQuota.resetAt > Date.now());
}
function switchToRandomSearch() {
    quotaFallback = true;
    searchSelect.value = "all";
    searchSelect.dispatchEvent(new Event("change", { bubbles:true }));
    updateQuotaDisplay();
}
searchSelect.addEventListener("change", updateQuotaDisplay);
setInterval(updateQuotaDisplay, 1000);
updateQuotaDisplay();
const countrySelect = document.getElementById("country");
const locationInput = document.getElementById("locationText");
const nicknameInput = document.getElementById("rouletteNickname");
try {
    if (nicknameInput) {
        nicknameInput.value = sessionStorage.getItem("rouletteGuestNickname") || "";
        nicknameInput.addEventListener("input", () => {
            try { sessionStorage.setItem("rouletteGuestNickname", nicknameInput.value); } catch (_) {}
        });
    }
} catch (_) {}

let enterToSendEnabled = false;

function initMobileInlineSelects() {
    if (window.innerWidth > 800) return;

    const inlineSelects = [genderSelect, searchSelect, countrySelect].filter(Boolean);
    if (!inlineSelects.length) return;

    let activeMenu = null;

    const closeMenus = () => {
        inlineSelects.forEach((select) => {
            const host = select.closest(".mobile-inline-select");
            if (!host) return;
            host.classList.remove("open");
            const button = host.querySelector(".mobile-inline-select-btn");
            if (button) button.setAttribute("aria-expanded", "false");
        });
        activeMenu = null;
    };

    inlineSelects.forEach((select) => {
        if (select.dataset.mobileInlineReady === "true") return;

        const host = document.createElement("div");
        host.className = "mobile-inline-select";

        const button = document.createElement("button");
        button.type = "button";
        button.className = "mobile-inline-select-btn";
        button.setAttribute("aria-haspopup", "listbox");
        button.setAttribute("aria-expanded", "false");

        const valueText = document.createElement("span");
        valueText.className = "mobile-inline-select-value";
        valueText.textContent = select.options[select.selectedIndex]?.textContent || "";

        const chevron = document.createElement("span");
        chevron.className = "mobile-inline-select-chevron";
        chevron.innerHTML = "&#9662;";

        button.append(valueText, chevron);

        const menu = document.createElement("div");
        menu.className = "mobile-inline-select-menu";
        menu.setAttribute("role", "listbox");

        Array.from(select.options).forEach((option) => {
            const optionButton = document.createElement("button");
            optionButton.type = "button";
            optionButton.className = "mobile-inline-select-option";
            optionButton.textContent = option.textContent || "";
            optionButton.dataset.value = option.value;
            optionButton.setAttribute("role", "option");
            optionButton.setAttribute("aria-selected", option.selected ? "true" : "false");

            if (option.selected) {
                optionButton.classList.add("selected");
            }

            optionButton.addEventListener("click", () => {
                select.value = option.value;
                valueText.textContent = option.textContent || "";
                menu.querySelectorAll(".mobile-inline-select-option").forEach((entry) => {
                    const selected = entry.dataset.value === option.value;
                    entry.classList.toggle("selected", selected);
                    entry.setAttribute("aria-selected", selected ? "true" : "false");
                });
                select.dispatchEvent(new Event("change", { bubbles: true }));
                closeMenus();
            });

            menu.appendChild(optionButton);
        });

        button.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            const willOpen = activeMenu !== menu;
            closeMenus();
            if (!willOpen) return;
            host.classList.add("open");
            button.setAttribute("aria-expanded", "true");
            activeMenu = menu;
        });

        select.addEventListener("change", () => {
            valueText.textContent = select.options[select.selectedIndex]?.textContent || "";
            menu.querySelectorAll(".mobile-inline-select-option").forEach((entry) => {
                const selected = entry.dataset.value === select.value;
                entry.classList.toggle("selected", selected);
                entry.setAttribute("aria-selected", selected ? "true" : "false");
            });
        });

        select.parentNode.insertBefore(host, select);
        host.append(button, menu, select);
        select.dataset.mobileInlineReady = "true";
    });

    document.body.classList.add("mobile-inline-selects-ready");

    document.addEventListener("click", (event) => {
        if (event.target.closest(".mobile-inline-select")) return;
        closeMenus();
    });

    window.addEventListener("resize", () => {
        if (window.innerWidth > 800) {
            document.body.classList.remove("mobile-inline-selects-ready");
            closeMenus();
        }
    });
}

const config = {
    iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:stun2.l.google.com:19302" }
    ]
};

const SEARCHING_VIDEO_SRC = "/assets/searching.mp4";
// Lucide 0.456.0, ISC license; see lucide-license.txt. Only mobile uses these icons.
const MOBILE_CONTROL_ICONS = Object.freeze({
  "mic": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z\" />\n  <path d=\"M19 10v2a7 7 0 0 1-14 0v-2\" />\n  <line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\" />\n</svg>",
  "mic-off": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <line x1=\"2\" x2=\"22\" y1=\"2\" y2=\"22\" />\n  <path d=\"M18.89 13.23A7.12 7.12 0 0 0 19 12v-2\" />\n  <path d=\"M5 10v2a7 7 0 0 0 12 5\" />\n  <path d=\"M15 9.34V5a3 3 0 0 0-5.68-1.33\" />\n  <path d=\"M9 9v3a3 3 0 0 0 5.12 2.12\" />\n  <line x1=\"12\" x2=\"12\" y1=\"19\" y2=\"22\" />\n</svg>",
  "video": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5\" />\n  <rect x=\"2\" y=\"6\" width=\"14\" height=\"12\" rx=\"2\" />\n</svg>",
  "video-off": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"M10.66 6H14a2 2 0 0 1 2 2v2.5l5.248-3.062A.5.5 0 0 1 22 7.87v8.196\" />\n  <path d=\"M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2\" />\n  <path d=\"m2 2 20 20\" />\n</svg>",
  "switch-camera": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <path d=\"M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5\" />\n  <path d=\"M13 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5\" />\n  <circle cx=\"12\" cy=\"12\" r=\"3\" />\n  <path d=\"m18 22-3-3 3-3\" />\n  <path d=\"m6 2 3 3-3 3\" />\n</svg>",
  "panels-top-left": "<svg aria-hidden=\"true\" class=\"mobile-control-icon\"\n  xmlns=\"http://www.w3.org/2000/svg\"\n  width=\"24\"\n  height=\"24\"\n  viewBox=\"0 0 24 24\"\n  fill=\"none\"\n  stroke=\"currentColor\"\n  stroke-width=\"2\"\n  stroke-linecap=\"round\"\n  stroke-linejoin=\"round\"\n>\n  <rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" />\n  <path d=\"M3 9h18\" />\n  <path d=\"M9 21V9\" />\n</svg>"
});
function controlIcon(desktopIcon, mobileName) {
    return desktopIcon.replace("<svg", '<svg class="desktop-control-icon"') + MOBILE_CONTROL_ICONS[mobileName];
}

const MIC_ON_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 15a3 3 0 0 0 3-3V7a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Z" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M6.5 11.5a5.5 5.5 0 0 0 11 0" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M12 17v3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M9.5 20h5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
    </svg>
`;
const MIC_OFF_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 15a3 3 0 0 0 2.68-1.65" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M9 9.5V7a3 3 0 1 1 6 0v3.2" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M6.5 11.5a5.5 5.5 0 0 0 8.16 4.81" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M12 17v3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M9.5 20h5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="m5 5 14 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
    </svg>
`;
const VIDEO_ON_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4.5 7.5h10A1.5 1.5 0 0 1 16 9v6a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 15V9a1.5 1.5 0 0 1 1.5-1.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="m16 10.2 4-2.2v8l-4-2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
`;
const VIDEO_OFF_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4.5 7.5h10A1.5 1.5 0 0 1 16 9v6a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 3 15V9a1.5 1.5 0 0 1 1.5-1.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="m16 10.2 4-2.2v8l-4-2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="m5 5 14 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
    </svg>
`;
const CAMERA_SWITCH_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4.5 9.5h10.2a2 2 0 0 0 1.45-.62l1.15-1.2H20a1.5 1.5 0 0 1 1.5 1.5v7.32A1.5 1.5 0 0 1 20 18H4.5A1.5 1.5 0 0 1 3 16.5V11A1.5 1.5 0 0 1 4.5 9.5Z" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M8.2 14.1a3.1 3.1 0 0 0 5.56 1.22" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M15.6 15.3 14 15l-.34 1.62" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="M15.8 12.3a3.1 3.1 0 0 0-5.56-1.22" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
        <path d="m8.4 11.1 1.6.3.34-1.62" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"/>
    </svg>
`;
const LAYOUT_1_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="5" width="16" height="12" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <rect x="13.5" y="13.5" width="6.5" height="5.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M9.2 10.4h1.7v5.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
`;
const LAYOUT_2_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="5" width="16" height="6.2" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <rect x="4" y="13" width="16" height="6.2" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.8"/>
        <path d="M10 9.2c.45-.53.96-.8 1.56-.8.84 0 1.44.44 1.44 1.15 0 .56-.34.92-.92 1.3l-.57.37c-.68.45-.97.84-.97 1.46v.12h2.6" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
`;
const LAYOUT_3_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4.5 7.2 12 4l7.5 3.2v9.6L12 20l-7.5-3.2Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M12 4v16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M4.5 7.2 12 10.4l7.5-3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
`;
const THEME_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.6a8.4 8.4 0 1 0 8.4 8.4c0-.23-.01-.46-.03-.68a2.17 2.17 0 0 0-2.86-1.78l-1.28.45a1.9 1.9 0 0 1-2.48-1.8V6.8a2.2 2.2 0 0 0-1.7-2.14 8.73 8.73 0 0 0-1.09-.06Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="8.25" cy="10.3" r="1.15" fill="currentColor"/>
        <circle cx="11.4" cy="7.2" r="1.15" fill="currentColor"/>
        <circle cx="15.55" cy="14.2" r="1.15" fill="currentColor"/>
    </svg>
`;
const BG_ICON = `
    <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4.5 18.5h15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="m6.5 18.5 4.2-5.3a1 1 0 0 1 1.58.02l2.2 2.82a1 1 0 0 0 1.58-.03l2.42-3.16a1 1 0 0 1 1.6.1l1.4 2.08" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="9" cy="8.2" r="1.4" fill="currentColor"/>
        <path d="M4.5 6.2A1.7 1.7 0 0 1 6.2 4.5h11.6a1.7 1.7 0 0 1 1.7 1.7v11.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
`;
let mobileLayoutMode = "overlay";
let overlayLayoutState = null;
let desktopLayoutMode = "desktop-layout-1";
const THEMES = ["theme-1", "theme-2", "theme-3"];
const BACKGROUNDS = ["bg-1", "bg-2", "bg-3", "bg-4", "bg-5", "bg-6", "bg-7", "bg-8", "bg-9", "bg-10"];
const availableBackgrounds = () => window.innerWidth > 800 ? BACKGROUNDS : BACKGROUNDS.slice(0, 5);
const DESKTOP_LAYOUTS = ["desktop-layout-1", "desktop-layout-2", "desktop-layout-3", "desktop-layout-4"];
const THEME_STORAGE_KEY = "mini-chatroulette-theme";
const BG_STORAGE_KEY = "mini-chatroulette-background";
const LOCAL_BG_STORAGE_KEY = "mini-chatroulette-custom-bg";
const LAYOUT_STORAGE_KEY = "mini-chatroulette-layout";
const DESKTOP_LAYOUT_STORAGE_KEY = "mini-chatroulette-desktop-layout";

function updateThemeButtons(themeName) {
    const themeNumber = Math.max(1, THEMES.indexOf(themeName) + 1);
    const themeLabel = ["Neon Ice", "Neon Purple", "Neon Mint"][themeNumber - 1];
    [themeToggleDesktop, themeToggleMobile].forEach((button) => {
        if (!button) return;
        button.innerHTML = `${THEME_ICON}<span>${themeNumber}</span>`;
        button.setAttribute("aria-label", `Theme wechseln, aktuell ${themeLabel} (${themeNumber})`);
        button.title = `Theme wechseln, aktuell ${themeLabel} (${themeNumber})`;
    });
}

function applyTheme(themeName) {
    const safeTheme = THEMES.includes(themeName) ? themeName : "theme-1";
    document.body.classList.remove(...THEMES, "theme-4", "theme-5", "theme-6");
    document.body.classList.add(safeTheme);
    localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
    updateThemeButtons(safeTheme);
}

function cycleTheme() {
    const currentTheme = THEMES.find((themeName) => document.body.classList.contains(themeName)) || "theme-1";
    const currentIndex = THEMES.indexOf(currentTheme);
    const nextTheme = THEMES[(currentIndex + 1) % THEMES.length];
    applyTheme(nextTheme);
}

function updateBackgroundButtons(backgroundName) {
    const backgroundNumber = BACKGROUNDS.indexOf(backgroundName) + 1;
    const backgroundLabel = {"bg-6":"Neon City", "bg-7":"Cosmic Planets", "bg-8":"3D Light Waves", "bg-9":"Aurora", "bg-10":"Neonstadt Video"}[backgroundName] || "Hintergrund";
    [bgToggleDesktop, bgToggleMobile].forEach((button) => {
        if (!button) return;
        button.innerHTML = `${BG_ICON}<span>${backgroundNumber}</span>`;
        button.setAttribute("aria-label", `Hintergrund wechseln, aktuell ${backgroundLabel} ${backgroundNumber}`);
        button.title = `Hintergrund wechseln, aktuell ${backgroundLabel} ${backgroundNumber}`;
    });
}

let backgroundVideo;
function syncBackgroundVideo() {
    const active = window.innerWidth > 800 && document.body.classList.contains('bg-10');
    if (!active) {
        if (backgroundVideo) { backgroundVideo.pause(); backgroundVideo.removeAttribute('src'); backgroundVideo.load(); backgroundVideo.remove(); backgroundVideo = null; }
        return;
    }
    if (!backgroundVideo) {
        backgroundVideo = document.createElement('video');
        backgroundVideo.className = 'city-background-video';
        backgroundVideo.muted = true;
        backgroundVideo.loop = true;
        backgroundVideo.playsInline = true;
        backgroundVideo.setAttribute('aria-hidden', 'true');
        backgroundVideo.poster = 'backgrounds/neon-city.png';
        backgroundVideo.src = 'backgrounds/neon-city-rain.mp4';
        document.body.prepend(backgroundVideo);
    }
    if (document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) backgroundVideo.pause();
    else backgroundVideo.play().catch(() => {});
}
document.addEventListener('visibilitychange', syncBackgroundVideo);
const reducedMotionQuery=window.matchMedia('(prefers-reduced-motion: reduce)');
if(reducedMotionQuery.addEventListener)reducedMotionQuery.addEventListener('change',syncBackgroundVideo);
else reducedMotionQuery.addListener?.(syncBackgroundVideo);

function applyBackground(backgroundName) {
    const safeBackground = availableBackgrounds().includes(backgroundName) ? backgroundName : "bg-1";
    document.body.classList.remove(...BACKGROUNDS);
    document.body.classList.add(safeBackground);
    localStorage.setItem(BG_STORAGE_KEY, safeBackground);
    updateBackgroundButtons(safeBackground);
    syncBackgroundVideo();
}

function cycleBackground() {
    const currentBackground = BACKGROUNDS.find((bgName) => document.body.classList.contains(bgName)) || "bg-1";
    const choices = availableBackgrounds();
    const currentIndex = choices.indexOf(currentBackground);
    const nextBackground = choices[(currentIndex + 1) % choices.length];
    applyBackground(nextBackground);
}

initMobileInlineSelects();

function applyLocalBackground(imageDataUrl) {
    document.body.classList.remove("custom-bg-active");
    document.body.style.removeProperty("--custom-bg-image");
    localStorage.removeItem(LOCAL_BG_STORAGE_KEY);
}

function clearVideoElement(videoEl) {
    if (!videoEl) return;
    try {
        videoEl.pause();
    } catch (_) {}
    videoEl.srcObject = null;
    videoEl.removeAttribute("src");
    try {
        videoEl.load();
    } catch (_) {}
}

function updateMsnVideoLaunchers() {
    if (localVideoWrap) {
        const hasLocalMedia = Boolean(localStream && localVideo.srcObject);
        localVideoWrap.classList.toggle("has-live-video", hasLocalMedia);
        localVideoWrap.classList.toggle("has-media", hasLocalMedia);
    }

    const remoteHasLiveVideo = Boolean(remoteVideo && remoteVideo.srcObject);
    if (remoteVideo.parentElement) {
        remoteVideo.parentElement.classList.toggle("has-live-video", remoteHasLiveVideo);
        remoteVideo.parentElement.classList.toggle("has-media", remoteHasLiveVideo);
    }
}

async function ensureLocalVideoPreview() {
    if (!localVideo || !localStream) return;

    if (localVideo.srcObject !== localStream) {
        localVideo.srcObject = localStream;
    }

    localVideo.muted = true;
    localVideo.autoplay = true;
    localVideo.playsInline = true;

    localVideo.setAttribute("playsinline","");
    localVideo.setAttribute("webkit-playsinline","");
    if (localVideoWrap) {
        localVideoWrap.classList.add("has-live-video", "has-media");
    }
    // A hidden video can leave play() pending on mobile Safari/Chrome.
    // Do not block starting the actual chat on playback of the local preview.
    try { localVideo.play()?.catch(()=>{}); } catch (_) {}
}

function updatePartnerMeta(partner) {
}

function handleLocalBackgroundSelection(event) {
    void event;
    applyLocalBackground("");
    event.target.value = "";
}

function openLocalBackgroundPicker() {
    applyLocalBackground("");
}

function updateDesktopLayoutButton() {
    if (!desktopLayoutToggle) return;

    if (desktopLayoutMode === "desktop-layout-4") {
        desktopLayoutToggle.innerHTML = `${LAYOUT_1_ICON}<span>4</span>`;
        desktopLayoutToggle.title = "Desktop Layout 4 aktiv";
        desktopLayoutToggle.setAttribute("aria-label", "Desktop Layout 4 aktiv, zum nächsten Layout wechseln");
    } else if (desktopLayoutMode === "desktop-layout-3") {
        desktopLayoutToggle.innerHTML = `${LAYOUT_3_ICON}<span>3</span>`;
        desktopLayoutToggle.title = "Desktop Layout 3 aktiv";
        desktopLayoutToggle.setAttribute("aria-label", "Desktop Layout 3 aktiv, zum nächsten Layout wechseln");
    } else if (desktopLayoutMode === "desktop-layout-2") {
        desktopLayoutToggle.innerHTML = `${LAYOUT_2_ICON}<span>2</span>`;
        desktopLayoutToggle.title = "Desktop Layout 2 aktiv";
        desktopLayoutToggle.setAttribute("aria-label", "Desktop Layout 2 aktiv, zum nächsten Layout wechseln");
    } else {
        desktopLayoutToggle.innerHTML = `${LAYOUT_1_ICON}<span>1</span>`;
        desktopLayoutToggle.title = "Desktop Layout 1 aktiv";
        desktopLayoutToggle.setAttribute("aria-label", "Desktop Layout 1 aktiv, zum nächsten Layout wechseln");
    }
}

function applyDesktopLayout(layoutName) {
    const safeLayout = DESKTOP_LAYOUTS.includes(layoutName) ? layoutName : "desktop-layout-1";
    desktopLayoutMode = safeLayout;
    document.body.classList.remove(...DESKTOP_LAYOUTS);
    document.body.classList.add(safeLayout);
    if (safeLayout !== "desktop-layout-3" && remoteWrap) {
        remoteWrap.style.removeProperty("aspect-ratio");
    }
    localStorage.setItem(DESKTOP_LAYOUT_STORAGE_KEY, safeLayout);
    updateDesktopLayoutButton();
}

function cycleDesktopLayout() {
    const currentIndex = DESKTOP_LAYOUTS.indexOf(desktopLayoutMode);
    const nextLayout = DESKTOP_LAYOUTS[(currentIndex + 1) % DESKTOP_LAYOUTS.length];
    applyDesktopLayout(nextLayout);
}

function initTitleDrag() {
    if (!titleEl) return;

    titleEl.addEventListener("pointerdown", (event) => {
        if (window.innerWidth <= 800) return;

        const styles = getComputedStyle(document.documentElement);
        const currentX = parseFloat(styles.getPropertyValue("--title-offset-x")) || 0;
        const currentY = parseFloat(styles.getPropertyValue("--title-offset-y")) || 0;

        titleDragState = {
            startX: event.clientX,
            startY: event.clientY,
            offsetX: currentX,
            offsetY: currentY
        };

        titleEl.classList.add("dragging");
        titleEl.setPointerCapture?.(event.pointerId);
    });

    titleEl.addEventListener("pointermove", (event) => {
        if (!titleDragState) return;

        const deltaX = event.clientX - titleDragState.startX;
        const deltaY = event.clientY - titleDragState.startY;

        document.documentElement.style.setProperty("--title-offset-x", `${titleDragState.offsetX + deltaX}px`);
        document.documentElement.style.setProperty("--title-offset-y", `${titleDragState.offsetY + deltaY}px`);
    });

    const stopDrag = (event) => {
        if (!titleDragState) return;
        titleDragState = null;
        titleEl.classList.remove("dragging");
        if (event?.pointerId !== undefined) {
            titleEl.releasePointerCapture?.(event.pointerId);
        }
    };

    titleEl.addEventListener("pointerup", stopDrag);
    titleEl.addEventListener("pointercancel", stopDrag);
}

// Admin notices are separate from the partner chat and stay visible until dismissed.
const galaxyAdminNotices=[];
let galaxyAdminNoticePanel=null;
let galaxyAdminNoticeMessage=null;
let galaxyAdminNoticeTitle=null;
function showGalaxyAdminNotice(text){
    if(typeof text!=="string"||!text.trim())return false;
    if(!galaxyAdminNoticePanel){
        const panel=document.createElement("section");
        panel.id="galaxyAdminNotice";
        panel.setAttribute("role","region");
        panel.setAttribute("aria-label","Nachricht von Galaxy Admin");
        panel.style.cssText="position:fixed;top:max(12px,env(safe-area-inset-top));right:12px;left:auto;bottom:auto;margin:0;width:min(410px,calc(100vw - 24px));max-width:calc(100vw - 24px);z-index:2147483647;box-sizing:border-box;padding:16px;background:#17283e;color:#f5f8ff;border:2px solid #78c9f8;border-radius:14px;box-shadow:0 12px 40px #000b;font:16px/1.45 system-ui,sans-serif;visibility:visible !important;text-align:left";
        const heading=document.createElement("strong");
        heading.textContent="Nachricht vom Galaxy Admin";
        heading.style.cssText="display:block;color:#9be0ff;font-size:17px;margin-bottom:8px";
        const message=document.createElement("div");
        message.setAttribute("role","alert");
        message.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;max-height:42vh;overflow:auto;color:#fff";
        const close=document.createElement("button");
        close.type="button";close.textContent="OK · Schließen";
        close.style.cssText="display:block;margin:14px 0 0 auto;padding:10px 18px;font:inherit;font-weight:bold;border:1px solid #9be0ff;border-radius:9px;color:#0b1a2c;background:#9be0ff;cursor:pointer";
        close.addEventListener("click",()=>{
            galaxyAdminNotices.shift();
            if(galaxyAdminNotices.length){renderGalaxyAdminNotice();return;}
            if(typeof panel.hidePopover==="function"){try{panel.hidePopover();}catch(_){}}
            panel.hidden=true;
            panel.style.display="none";
        });
        panel.append(heading,message,close);
        document.body.appendChild(panel);
        galaxyAdminNoticePanel=panel;galaxyAdminNoticeMessage=message;galaxyAdminNoticeTitle=heading;
    }
    galaxyAdminNotices.push(text.slice(0,2000));
    // Keep an explicit bounded queue; the partner chat also retains received messages.
    if(galaxyAdminNotices.length>20)galaxyAdminNotices.splice(1,1);
    renderGalaxyAdminNotice();
    return true;
}
function renderGalaxyAdminNotice(){
    const panel=galaxyAdminNoticePanel;
    galaxyAdminNoticeTitle.textContent="Nachricht vom Galaxy Admin"+(galaxyAdminNotices.length>1?" · "+galaxyAdminNotices.length+" Nachrichten":"");
    galaxyAdminNoticeMessage.textContent=galaxyAdminNotices[0];
    panel.hidden=false;panel.style.display="block";
    if(typeof panel.showPopover==="function"){
        try{
            panel.setAttribute("popover","manual");
            if(!panel.matches(":popover-open"))panel.showPopover();
        }catch(_){panel.removeAttribute("popover");}
    }
}

function addMessage(sender, text, isSystem = false) {
    if(!isSystem&&currentMatchId&&typeof text==="string"&&(sender==="Ich"||sender==="Partner")){
        let items=reportChatByMatch.get(currentMatchId)||[];
        items.push({direction:sender==="Ich"?"sent":"received",text:text.slice(0,350),at:Date.now()});if(items.length>25)items.shift();
        reportChatByMatch.set(currentMatchId,items);while(reportChatByMatch.size>3)reportChatByMatch.delete(reportChatByMatch.keys().next().value);
    }
    const wrapper = document.createElement("div");
    wrapper.classList.add("chat-message");

    const label = document.createElement("div");
    label.classList.add("chat-label");

    const content = document.createElement("div");
    content.classList.add("chat-text");

    if (isSystem || sender === "System") {
        wrapper.classList.add("partner");
        label.textContent = "System:";
    } else if (sender === "Admin") {
        wrapper.classList.add("partner");
        label.textContent = "Admin:";
    } else if (sender === "Ich") {
        wrapper.classList.add("me");
        label.textContent = "Ich:";
    } else {
        wrapper.classList.add("partner");
        label.textContent = (currentPartnerNickname || "Partner") + ":";
    }

    content.textContent = text;

    wrapper.appendChild(label);
    wrapper.appendChild(content);
    messagesDiv.appendChild(wrapper);
    messagesDiv.scrollTop = messagesDiv.scrollHeight;

    if (sender === "Partner") {
        window.dispatchEvent(new CustomEvent("partner-message-received"));
    }
}

function setRemoteStatus(title, sub = "", show = true, loading = true) {
    if (!remoteStatus) return;
    remoteStatus.dataset.loading = String(Boolean(show && loading));
    remoteStatus.dataset.phase = show && loading && /Partner wird gesucht/i.test(title) ? "search" : "";

    if (remoteStatusTitle) {
        remoteStatusTitle.textContent = title || "";
    }

    if (remoteStatusSub) {
        remoteStatusSub.textContent = sub || "";
    }

    const spinner = remoteStatus.querySelector(".spinner");
    if (spinner) {
        spinner.style.display = loading ? "block" : "none";
    }

    if (show) {
        remoteStatus.classList.add("show");
    } else {
        remoteStatus.classList.remove("show");
    }
}

function updateMuteButton() {
    if (!muteBtn) return;

    if (isMuted) {
        muteBtn.innerHTML = controlIcon(MIC_OFF_ICON, "mic-off");
        muteBtn.classList.add("active");
        muteBtn.title = "Mikrofon an";
        muteBtn.setAttribute("aria-label", "Mikrofon aktivieren");
    } else {
        muteBtn.innerHTML = controlIcon(MIC_ON_ICON, "mic");
        muteBtn.classList.remove("active");
        muteBtn.title = "Mikrofon aus";
        muteBtn.setAttribute("aria-label", "Mikrofon stummschalten");
    }
}

function updateCameraButton() {
    if (!cameraBtn) return;

    cameraBtn.innerHTML = controlIcon(CAMERA_SWITCH_ICON, "switch-camera");

    if (currentFacingMode === "environment") {
        cameraBtn.classList.add("active");
        cameraBtn.title = "Vorderkamera";
        cameraBtn.setAttribute("aria-label", "Zur Vorderkamera wechseln");
    } else {
        cameraBtn.classList.remove("active");
        cameraBtn.title = "Rückkamera";
        cameraBtn.setAttribute("aria-label", "Zur Rückkamera wechseln");
    }
}

function updateVideoButton() {
    if (!videoBtn) return;

    if (isVideoMuted) {
        videoBtn.innerHTML = controlIcon(VIDEO_OFF_ICON, "video-off");
        videoBtn.classList.add("active");
        videoBtn.title = "Kamera einschalten";
        videoBtn.setAttribute("aria-label", "Kamera einschalten");
    } else {
        videoBtn.innerHTML = controlIcon(VIDEO_ON_ICON, "video");
        videoBtn.classList.remove("active");
        videoBtn.title = "Kamera ausschalten";
        videoBtn.setAttribute("aria-label", "Kamera ausschalten");
    }
}

function isMobile() {
    return window.innerWidth <= 800;
}

function syncLocalVideoAspectRatio() {
    if (!localVideoWrap || !localVideo) return;
    if (!localVideo.videoWidth || !localVideo.videoHeight) return;
    if (isMobile() && isSplitLayout()) return;

    if (isMobile()) {
        localVideoWrap.style.aspectRatio = "3 / 4";
        return;
    }

    localVideoWrap.style.aspectRatio = `${localVideo.videoWidth} / ${localVideo.videoHeight}`;
}

function syncRemoteVideoAspectRatio() {
    if (!remoteWrap || !remoteVideo) return;
    if (isMobile()) return;
    if (!document.body.classList.contains("desktop-layout-3")) return;
    if (!remoteVideo.videoWidth || !remoteVideo.videoHeight) return;

    remoteWrap.style.aspectRatio = `${remoteVideo.videoWidth} / ${remoteVideo.videoHeight}`;
}

function isSplitLayout() {
    return mobileLayoutMode === "split";
}

function setMobileControlsVisible(visible) {
    if (!localVideoWrap || !localVideoControls) return;
    if (!isMobile()) visible = false;

    localVideoWrap.classList.toggle("mobile-controls-open", visible);
    document.body.classList.toggle("mobile-video-controls-open", visible);

    if (mobileControlsRevealTimer) {
        clearTimeout(mobileControlsRevealTimer);
        mobileControlsRevealTimer = null;
    }

    if (visible && document.body.classList.contains("chatting")) {
        mobileControlsRevealTimer = setTimeout(() => {
            localVideoWrap.classList.remove("mobile-controls-open");
            document.body.classList.remove("mobile-video-controls-open");
            mobileControlsRevealTimer = null;
        }, 3000);
    }
}

function setRemoteButtonsVisible(visible, autoHide = false) {
    const controls = document.querySelectorAll(".remote-buttons, .moderation-actions");
    if (!controls.length) return;

    controls.forEach((control) => control.classList.toggle("revealed", visible));

    if (remoteButtonsRevealTimer) {
        clearTimeout(remoteButtonsRevealTimer);
        remoteButtonsRevealTimer = null;
    }

    if (visible && autoHide && document.body.classList.contains("chatting")) {
        remoteButtonsRevealTimer = setTimeout(() => {
            controls.forEach((control) => control.classList.remove("revealed"));
            remoteButtonsRevealTimer = null;
        }, 3000);
    }
}

function setMatchMeta(text = "", reveal = false) {
    if (!matchMetaBar) return;
    currentMatchMetaText = text || "";
    matchMetaBar.textContent = text || "";
    matchMetaBar.classList.toggle("show", Boolean(text) && reveal);

    if (matchMetaRevealTimer) {
        clearTimeout(matchMetaRevealTimer);
        matchMetaRevealTimer = null;
    }

    if (text && reveal) {
        matchMetaRevealTimer = setTimeout(() => {
            matchMetaBar.classList.remove("show");
            matchMetaRevealTimer = null;
        }, 3000);
    }
}

function revealMatchMeta() {
    if (!matchMetaBar) return;
    const text = currentMatchMetaText || matchMetaBar.textContent?.trim();
    if (!text) return;
    setMatchMeta(text, true);
}

function setModerationMenuOpen(open) {
    if (!moderationActions) return;
    moderationActions.classList.toggle("menu-open", open);
    if (!open) {
        moderationActions.classList.remove("report-open");
    }
}

function setReportPanelOpen(open) {
    if (!moderationActions) return;
    moderationActions.classList.toggle("report-open", open);
    if (open) {
        moderationActions.classList.add("menu-open");
    }
}

function updateLayoutButton() {
    if (!layoutBtn) return;

    if (isSplitLayout()) {
        layoutBtn.innerHTML = controlIcon(LAYOUT_2_ICON, "panels-top-left");
        layoutBtn.classList.add("active");
        layoutBtn.title = "Layout 2: Partner oben, du unten";
        layoutBtn.setAttribute("aria-label", "Partner oben, du unten – zu Vollbild wechseln");
    } else {
        layoutBtn.innerHTML = controlIcon(LAYOUT_1_ICON, "panels-top-left");
        layoutBtn.classList.remove("active");
        layoutBtn.title = "Layout 1: Vollbild";
        layoutBtn.setAttribute("aria-label", "Vollbild aktiv, zu Partner oben und du unten wechseln");
    }
}

function applyMobileLayoutMode() {
    const wasSplit = document.body.classList.contains("mobile-split-view");
    const activeSplitLayout = isMobile() && isSplitLayout();
    document.body.classList.toggle("mobile-split-view", activeSplitLayout);
    document.body.classList.remove("mobile-focus-view");

    if (!localVideoWrap) return;

    if (activeSplitLayout) {
        if (!wasSplit || !overlayLayoutState) overlayLayoutState = {
            left: localVideoWrap.style.left,
            top: localVideoWrap.style.top,
            right: localVideoWrap.style.right,
            width: localVideoWrap.style.width
        };

        localVideoWrap.style.left = "";
        localVideoWrap.style.top = "";
        localVideoWrap.style.right = "";
        localVideoWrap.style.width = "";
    } else if (wasSplit && overlayLayoutState) {
        localVideoWrap.style.left = overlayLayoutState.left || "";
        localVideoWrap.style.top = overlayLayoutState.top || "";
        localVideoWrap.style.right = overlayLayoutState.right || "";
        localVideoWrap.style.width = overlayLayoutState.width || "";
    }

    setMobileControlsVisible(false);
    updateLayoutButton();
    localStorage.setItem(LAYOUT_STORAGE_KEY, mobileLayoutMode);
}

function resetControlState() {
    isMuted = false;
    isVideoMuted = false;
    currentFacingMode = "user";
    currentVideoDeviceId = null;
    updateMuteButton();
    updateVideoButton();
    updateCameraButton();

    if (muteBtn) muteBtn.disabled = true;
    if (videoBtn) videoBtn.disabled = true;
    if (cameraBtn) cameraBtn.disabled = true;
    updateLayoutButton();
}

function enableVideoControls() {
    if (muteBtn) muteBtn.disabled = false;
    if (videoBtn) videoBtn.disabled = false;
    if (cameraBtn) cameraBtn.disabled = false;
    updateMuteButton();
    updateVideoButton();
    updateCameraButton();
}

function applyMuteToStream(stream) {
    if (!stream) return;
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return;
    audioTrack.enabled = !isMuted;
}

function applyVideoStateToStream(stream) {
    if (!stream) return;
    const videoTrack = stream.getVideoTracks()[0];
    if (!videoTrack) return;
    videoTrack.enabled = !isVideoMuted;
}

async function getMediaStreamForFacingMode(facingMode) {
    if(!navigator.mediaDevices?.getUserMedia){
        throw new DOMException("Kamerazugriff nicht verfügbar","NotSupportedError");
    }
    try {
        return await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: facingMode } },
            audio: true
        });
    } catch (err) {
        // Only relax unsupported camera constraints, never repeat denied permission requests.
        if(!["OverconstrainedError","ConstraintNotSatisfiedError","TypeError"].includes(err?.name))throw err;
        return await navigator.mediaDevices.getUserMedia({video:true,audio:true});
    }
}
function cameraErrorText(err){
    switch(err?.name){
        case "NotAllowedError": case "PermissionDeniedError": case "SecurityError":
            return "Kamera oder Mikrofon nicht freigegeben. Erlaube beides in den Browser- und Geräteeinstellungen und tippe erneut auf Start.";
        case "NotFoundError": case "DevicesNotFoundError":
            return "Keine Kamera oder kein Mikrofon gefunden. Prüfe, ob beide Geräte verfügbar sind.";
        case "NotReadableError": case "TrackStartError": case "AbortError":
            return "Kamera oder Mikrofon konnte nicht gestartet werden. Schließe andere Kamera-Apps und versuche es erneut.";
        case "NotSupportedError":
            return "Dieser Browser unterstützt den Kamerazugriff hier nicht. Öffne den Link direkt in Safari oder Chrome.";
        default:
            return "Kamera oder Mikrofon konnte nicht gestartet werden. Prüfe die Freigaben und versuche es erneut.";
    }
}
function showCameraNotice(message=""){
    const notice=document.getElementById("cameraStartNotice");
    if(notice){notice.textContent=message;notice.hidden=!message;}
}

async function getVideoStreamForFacingMode(facingMode) {
    try {
        return await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { exact: facingMode } },
            audio: false
        });
    } catch {
        return await navigator.mediaDevices.getUserMedia({
            video: { facingMode },
            audio: false
        });
    }
}

async function getNextVideoDeviceId() {
    if (!navigator.mediaDevices?.enumerateDevices) return null;

    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((device) => device.kind === "videoinput");

    if (videoInputs.length < 2) return null;

    const currentIndex = videoInputs.findIndex((device) => device.deviceId === currentVideoDeviceId);

    if (currentIndex === -1) {
        return videoInputs[1]?.deviceId || videoInputs[0]?.deviceId || null;
    }

    return videoInputs[(currentIndex + 1) % videoInputs.length]?.deviceId || null;
}

async function getMediaStreamForNextCamera() {
    const nextDeviceId = await getNextVideoDeviceId();

    if (!nextDeviceId) return null;

    return navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: nextDeviceId } },
        audio: true
    });
}

async function getVideoStreamForNextCamera() {
    const nextDeviceId = await getNextVideoDeviceId();

    if (!nextDeviceId) return null;

    return navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: nextDeviceId } },
        audio: false
    });
}

function combineVideoWithCurrentAudio(videoStream) {
    const tracks = [...videoStream.getVideoTracks()];

    if (localStream) {
        tracks.push(...localStream.getAudioTracks());
    }

    return new MediaStream(tracks);
}

async function replaceTracksInPeerConnection(newStream) {
    if (!peerConnection) return;

    const senders = peerConnection.getSenders();

    for (const track of newStream.getTracks()) {
        const sender = senders.find((s) => s.track && s.track.kind === track.kind);

        if (sender) {
            await sender.replaceTrack(track);
        } else {
            peerConnection.addTrack(track, newStream);
        }
    }
}

async function setLocalStream(newStream, stopOld = true) {
    const oldStream = localStream;
    const videoTrack = newStream.getVideoTracks()[0];

    localStream = newStream;
    localVideo.muted = true;
    localVideo.playsInline = true;
    localVideo.autoplay = true;
    localVideo.srcObject = newStream;
    await ensureLocalVideoPreview();
    applyMuteToStream(newStream);
    applyVideoStateToStream(newStream);
    currentVideoDeviceId = videoTrack?.getSettings?.().deviceId || currentVideoDeviceId;
    syncLocalVideoAspectRatio();

    if (peerConnection) {
        await replaceTracksInPeerConnection(newStream);
    }

    if (stopOld && oldStream) {
        oldStream.getTracks().forEach(track => track.stop());
    }

    updateMsnVideoLaunchers();
}

function showSearchingOverlay(title = "Partner wird gesucht...", sub = "Bitte kurz warten") {
    clearVideoElement(remoteVideo);
    if (remoteWrap) {
        remoteWrap.style.removeProperty("aspect-ratio");
    }
    setMatchMeta("");
    setRemoteStatus(title, sub, true, true);
    updateMsnVideoLaunchers();
}

function showStoppedOverlay() {
    clearVideoElement(remoteVideo);
    if (remoteWrap) {
        remoteWrap.style.removeProperty("aspect-ratio");
    }
    setMatchMeta("");
    setRemoteStatus(
        "Suche wurde gestoppt",
        "Drücke Start, um erneut zu suchen",
        true,
        false
    );
    updateMsnVideoLaunchers();
}

function hasActiveSession() {
    return Boolean(
        remoteVideo?.srcObject ||
        dataChannel?.readyState === "open" ||
        peerConnection?.connectionState === "connected" ||
        peerConnection?.iceConnectionState === "connected" ||
        peerConnection?.iceConnectionState === "completed"
    );
}

async function startCamera(forceRestart = false) {
    if (localStream && !forceRestart) {
        enableVideoControls();
        return true;
    }

    showCameraNotice();
    let newStream;
    try {
        newStream = await getMediaStreamForFacingMode(currentFacingMode);
        await setLocalStream(newStream, true);
        enableVideoControls();
        return true;
    } catch (err) {
        if(newStream){newStream.getTracks().forEach(track=>track.stop());if(localStream===newStream){localStream=null;clearVideoElement(localVideo);}}
        const message=cameraErrorText(err);
        showCameraNotice(message);
        addMessage("System", message, true);
        setRemoteStatus("Kamera oder Mikrofon nicht verfügbar", message, true, false);
        return false;
    }
}

async function switchCamera() {
    const previousFacingMode = currentFacingMode;
    currentFacingMode = currentFacingMode === "user" ? "environment" : "user";

    async function trySwitch(shouldStopCurrentVideo = false) {
        const currentVideoTracks = localStream ? localStream.getVideoTracks() : [];

        if (shouldStopCurrentVideo) {
            currentVideoTracks.forEach((track) => track.stop());
        }

        try {
            const videoStream = await getVideoStreamForFacingMode(currentFacingMode);
            const newStream = combineVideoWithCurrentAudio(videoStream);
            await setLocalStream(newStream, false);
            currentVideoTracks.forEach((track) => track.stop());
            return true;
        } catch {
            try {
                const videoStream = await getVideoStreamForNextCamera();

                if (!videoStream) {
                    return false;
                }

                const newStream = combineVideoWithCurrentAudio(videoStream);
                await setLocalStream(newStream, false);
                currentVideoTracks.forEach((track) => track.stop());
                return true;
            } catch {
                return false;
            }
        }
    }

    let ok = await trySwitch(false);

    if (!ok) {
        ok = await trySwitch(true);
    }

    if (!ok) {
        currentFacingMode = previousFacingMode;
        updateCameraButton();
        return;
    }

    enableVideoControls();
    updateCameraButton();
}

function clearPartnerSession() {
    setPartnerNickname();
    setMatchMeta("");
    messagesDiv.replaceChildren();
    input.value = "";
}

function closePeerConnection(showSearching = true, resetSession = true) {
    if (resetSession) clearPartnerSession();
    document.body.classList.remove("connected");

    if (disconnectGraceTimer) {
        clearTimeout(disconnectGraceTimer);
        disconnectGraceTimer = null;
    }

    setRemoteButtonsVisible(true, false);

    if (peerConnection) {
        if (remoteVideo.srcObject && remoteVideo.srcObject.getTracks) {
            remoteVideo.srcObject.getTracks().forEach(track => track.stop());
        }

        clearVideoElement(remoteVideo);

        if (showSearching && !manualStopRequested) {
            setRemoteStatus("Partner wird gesucht...", "Bitte kurz warten", true, true);
        }

        peerConnection.close();
        peerConnection = null;
    }

    dataChannel = null;
    nextBtn.disabled = true;
    sendBtn.disabled = true;
    input.disabled = true;
    updateMsnVideoLaunchers();
}

async function flushQueuedIce(pc) {
    const candidates = queuedIce.splice(0);
    for (const candidate of candidates) {
        if (pc !== peerConnection) return;
        try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch (_) {}
    }
}

function createPeerConnection() {
    closePeerConnection(false, false);
    peerConnection = new RTCPeerConnection(config);
    const pc = peerConnection;
    const matchId = currentMatchId;

    if (localStream) {
        localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));
    }

    peerConnection.ontrack = (event) => {
        if (pc !== peerConnection) return;
        document.body.classList.add("connected");
        remoteVideo.srcObject = event.streams[0];
        void ensureLocalVideoPreview();
        syncRemoteVideoAspectRatio();
        setRemoteStatus("", "", false, false);
        if (currentPartnerNickname) revealMatchMeta();
        updateMsnVideoLaunchers();
        setRemoteButtonsVisible(false, false);

        nextBtn.disabled = false;
        sendBtn.disabled = false;
        input.disabled = false;
    };

    peerConnection.onicecandidate = (event) => {
        if (event.candidate && pc === peerConnection && matchId === currentMatchId) {
            sendHistoryEvent({ type: "candidate", candidate: event.candidate, matchId });
        }
    };

    dataChannel = peerConnection.createDataChannel("chat");
    dataChannel.onmessage = (event) => {
        if (pc === peerConnection && matchId === currentMatchId) addMessage("Partner", event.data);
    };

    peerConnection.ondatachannel = (event) => {
        dataChannel = event.channel;
        dataChannel.onmessage = (e) => {
            if (pc === peerConnection && matchId === currentMatchId) addMessage("Partner", e.data);
        };
    };

    peerConnection.oniceconnectionstatechange = () => {
        if (pc !== peerConnection) return;

        const state = pc.iceConnectionState;

        if (state === "connected" || state === "completed") {
            if (matchId && matchId === currentMatchId) sendHistoryEvent({type:"match-connected",matchId});
            if (disconnectGraceTimer) {
                clearTimeout(disconnectGraceTimer);
                disconnectGraceTimer = null;
            }
            return;
        }

        if (state === "disconnected") {
            // Kurzzeitige ICE-Unterbrechungen sind auf Handy/Laptop normal.
            // Nicht sofort auf "Partner wird gesucht" springen.
            return;
        }

        if (state === "failed" || state === "closed") {
            if (state === "failed" && matchId && matchId === currentMatchId) sendHistoryEvent({type:"match-failed",matchId});
            if (disconnectGraceTimer) {
                clearTimeout(disconnectGraceTimer);
                disconnectGraceTimer = null;
            }
            closePeerConnection(true);
        }
    };
}

// --- WebSocket Events ---
function bindSignalingSocket(socket) {
    socket.onopen = () => {
        if (socket !== ws) return;
        reconnectDelay = 1000;
        historyNotice = "";
        quotaRefreshRequested = false;
        startBtn.disabled = cameraStartPending;
        stopBtn.disabled = false;
        renderVideoHistory();
        setRemoteStatus("Bereit", "Wähle Optionen und drücke Start", true, false);
        resetControlState();
        stopPresenceMonitor();
        presenceInterval = setInterval(() => pingPresence(socket), 20000);
        pingPresence(socket);
    };

    socket.onerror = () => {
        if (socket !== ws || signalingBanned) return;
        startBtn.disabled = true;
        setOnlineCount();
        if (!hasActiveSession()) setRemoteStatus("Verbindung unterbrochen", "Verbinde automatisch erneut …", true, true);
    };

    socket.onclose = () => {
        if (socket !== ws) return;
        if(pendingVideoReport)finishVideoReport("Verbindung getrennt. Speicherung nicht bestätigt.",false,pendingVideoReport.id);
        stopPresenceMonitor();
        setOnlineCount();
        womenQuota = null;
        updateQuotaDisplay();
        videoHistory = [];
        reconnectState = null;
        historyNotice = "Verbindung zum Server getrennt.";
        // The server no longer knows the old match. End it locally rather than
        // silently opening a new chat or leaving the camera running.
        if (document.body.classList.contains("chatting") || localStream || hasActiveSession()) stopBtn.onclick();
        currentMatchId = null;
        queuedIce = [];
        renderVideoHistory();
        startBtn.disabled = true;
        stopBtn.disabled = true;
        if (signalingBanned) {
            setRemoteStatus("Gerät gesperrt", "Dieses Gerät wurde gesperrt.", true, false);
            return;
        }
        setRemoteStatus("Verbindung getrennt", "Verbinde automatisch erneut …", true, true);
        scheduleSignalingReconnect();
    };

socket.onmessage = async (event) => {
    if (socket !== ws) return;
    const data = JSON.parse(event.data);
    if (data.type === "presence-pong") {
        clearTimeout(presenceDeadline);
        presenceDeadline = null;
        return;
    }
    if (data.type === "quota-state" || data.type === "quota-limit") {
        applyQuota(data);
        if (data.type === "quota-limit") switchToRandomSearch();
        return;
    }
    if (data.type === "history") {
        videoHistory = Array.isArray(data.entries) ? data.entries : [];
        renderVideoHistory();
        return;
    }
    if (data.type === "reconnect-invite") {
        reconnectState = { id: data.id, incoming: true };
        historyNotice = "Wiederverbindungsanfrage";
        openVideoHistory();
        return;
    }
    if (data.type === "reconnect-sent") {
        reconnectState = { id: data.id, incoming: false };
        historyNotice = "Warte auf Zustimmung. Bei Annahme wird dein aktueller Chat beendet.";
        renderVideoHistory();
        return;
    }
    if (data.type === "reconnect-result") {
        if (!data.id || reconnectState?.id === data.id || !reconnectState?.id) {
            reconnectState = null;
            historyNotice = data.message || "";
            renderVideoHistory();
        }
        return;
    }
    if (data.type === "matched") {
        closePeerConnection(false);
        currentMatchId = data.matchId;
        lastReportMatchId=data.matchId;
        setPartnerNickname(data.partner?.nickname);
        queuedIce = [];
        if (historyDialog?.open) historyDialog.close();
        document.body.classList.add("chatting");
        startBtn.disabled = true;
        stopBtn.disabled = false;
    }
    if (["offer", "answer", "candidate"].includes(data.type) && data.matchId !== currentMatchId) return;
    const partnerLocationLabel = data.partner?.locationLabel || "";
    const locationInfo =
        Number.isFinite(data.distanceKm) && partnerLocationLabel
            ? `${partnerLocationLabel} · Partner ist ca. ${data.distanceKm} km entfernt`
            : Number.isFinite(data.distanceKm)
                ? `Partner ist ca. ${data.distanceKm} km entfernt`
                : (partnerLocationLabel ? `Ort: ${partnerLocationLabel}` : "");
    const distanceInfo = [currentPartnerNickname, locationInfo].filter(Boolean).join(" · ");

    if (data.type === "matched" && data.should_offer) {
        manualStopRequested = false;
        manualNextRequested = false;
        createPeerConnection();
        setRemoteStatus("Partner gefunden", "Verbindung wird aufgebaut...", true, true);
        setMatchMeta(distanceInfo);

        const pc = peerConnection;
        const matchId = currentMatchId;
        try {
            const offer = await pc.createOffer();
            if (pc !== peerConnection || matchId !== currentMatchId) return;
            await pc.setLocalDescription(offer);
            if (pc === peerConnection && matchId === currentMatchId) sendHistoryEvent({ type: "offer", offer, matchId });
        } catch (error) {
            if (pc === peerConnection) console.warn("Video offer failed", error);
        }

    } else if (data.type === "matched" && !data.should_offer) {
        manualStopRequested = false;
        manualNextRequested = false;
        setRemoteStatus("Partner gefunden", "Warte auf Videoanruf...", true, true);
        setMatchMeta(distanceInfo);

    } else if (data.type === "offer") {
        if (!peerConnection) createPeerConnection();
        const pc = peerConnection;
        const matchId = currentMatchId;
        try {
            await pc.setRemoteDescription(new RTCSessionDescription(data.offer));
            if (pc !== peerConnection || matchId !== currentMatchId) return;
            await flushQueuedIce(pc);
            const answer = await pc.createAnswer();
            if (pc !== peerConnection || matchId !== currentMatchId) return;
            await pc.setLocalDescription(answer);
            if (pc === peerConnection && matchId === currentMatchId) sendHistoryEvent({ type: "answer", answer, matchId });
        } catch (error) {
            if (pc === peerConnection) console.warn("Video answer failed", error);
        }

    } else if (data.type === "answer" && peerConnection) {
        const pc = peerConnection;
        try {
            await pc.setRemoteDescription(new RTCSessionDescription(data.answer));
            if (pc === peerConnection) await flushQueuedIce(pc);
        } catch (error) {
            if (pc === peerConnection) console.warn("Video answer failed", error);
        }

    } else if (data.type === "candidate") {
        if (!peerConnection?.remoteDescription) {
            if (queuedIce.length < 100) queuedIce.push(data.candidate);
        } else {
            try {
                await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
            } catch (err) {
                console.warn("Fehler beim Hinzufügen des ICE Candidate:", err);
            }
        }

    } else if (data.type === "partner-left") {
        currentMatchId = null;
        queuedIce = [];
        if (manualStopRequested || manualNextRequested) return;
        closePeerConnection(true);

    } else if (data.type === "no-match") {
        if (manualStopRequested) return;
        manualNextRequested = false;
        setRemoteStatus("Partner wird gesucht...", "Bitte kurz warten", true, true);

    } else if (data.type === "user-count") {
        if (Number.isInteger(data.count) && data.count >= 0) setOnlineCount(data.count);
    } else if (data.type === "report-error") {
        finishVideoReport(data.message || "Meldung konnte nicht gespeichert werden.",false,data.requestId);
    } else if (data.type === "report-saved") {
        finishVideoReport("✓ Meldung gespeichert. Antworten findest du unter Meine Meldungen (Support).",true,data.requestId);
    } else if (data.type === "blocked") {
        addMessage("System", "Nutzer wurde blockiert.", true);
        manualNextRequested = false;
        showSearchingOverlay("Nutzer blockiert", "Suche einen neuen Partner...");
    } else if (data.type === "banned") {
        signalingBanned = true;
        setOnlineCount();
        stopPresenceMonitor();
        if (reconnectTimer !== null) clearTimeout(reconnectTimer);
        reconnectTimer = null;
        if (document.body.classList.contains("chatting") || localStream) stopBtn.onclick();
        startBtn.disabled = true;
        stopBtn.disabled = true;
        setRemoteStatus("Gerät gesperrt", "Dieses Gerät wurde gesperrt.", true, false);
        addMessage("System", "Dieses Gerät wurde gesperrt.", true);
    } else if (data.type === "admin-message") {
        const shown=showGalaxyAdminNotice(data.text);
        if(shown){
            try{addMessage("Admin",data.text,false);}catch(_){}
            if(typeof data.id==="string"&&socket.readyState===WebSocket.OPEN){try{socket.send(JSON.stringify({type:"admin-message-received",id:data.id}));}catch(_){}}
        }
    }
};

}

bindSignalingSocket(ws);
window.addEventListener("pagehide",()=>{pageLeaving=true;clearTimeout(reconnectTimer);reconnectTimer=null;stopPresenceMonitor();try{if(ws.readyState===WebSocket.OPEN||ws.readyState===WebSocket.CONNECTING)ws.close()}catch(_){} });
window.addEventListener("pageshow",()=>{if(pageLeaving){pageLeaving=false;scheduleSignalingReconnect(true)}});
window.addEventListener("mini-chatroulette:platform-ready",()=>{if(ws.readyState===WebSocket.OPEN){try{ws.send(JSON.stringify({type:"presence-ping",view:videoPresenceView()}))}catch(_){}}});
window.addEventListener("online", () => scheduleSignalingReconnect(true));
window.addEventListener("offline", () => {
    setOnlineCount();
    if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) ws.close();
});
document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
        clearTimeout(presenceDeadline);
        presenceDeadline = null;
        return;
    }
    if (ws.readyState === WebSocket.OPEN) pingPresence(ws);
    else scheduleSignalingReconnect(true);
});

// --- Buttons ---
// Start capture within the actual Start/Confirm gesture, not a later dialog close event.
function requireVideoAge(onConfirmed){
    if(window.MiniAgeConsent.has())return true;
    const dialog=document.getElementById("videoAgeDialog");
    const checkbox=document.getElementById("videoAgeConfirm");
    const form=document.getElementById("videoAgeForm");
    if(!dialog?.showModal){
        if(!window.confirm("Ich bin mindestens 18 Jahre alt."))return false;
        window.MiniAgeConsent.confirm();
        return true;
    }
    if(dialog.open)return false;
    checkbox.checked=false;
    form.onsubmit=e=>{
        e.preventDefault();
        if(!checkbox.checked)return;
        window.MiniAgeConsent.confirm();
        dialog.close("confirmed");
        // Preserve the click's user activation on iOS.
        onConfirmed();
    };
    document.getElementById("videoAgeCancel").onclick=()=>dialog.close("cancel");
    dialog.returnValue="";
    dialog.showModal();
    return false;
}
startBtn.onclick = async () => {
    if (cameraStartPending || signalingBanned) return;
    if (!requireVideoAge(()=>startBtn.onclick())) return;
    if (quotaExhausted()) switchToRandomSearch();
    manualStopRequested = false;
    manualNextRequested = false;
    if (ws.readyState !== WebSocket.OPEN) {
        setRemoteStatus(
            "Server nicht bereit",
            "Verbinde automatisch erneut …",
            true,
            false
        );
        return;
    }

    if (cameraStartPending) return;
    const startSocket = ws;
    cameraStartPending = true;
    startBtn.disabled = true;
    try {
        if (!await startCamera(false)) return;
        if (ws !== startSocket || ws.readyState !== WebSocket.OPEN || manualStopRequested || signalingBanned) {
            if (localStream) {
                localStream.getTracks().forEach(track => track.stop());
                clearVideoElement(localVideo);
                localStream = null;
            }
            resetControlState();
            return;
        }
    } finally {
        cameraStartPending = false;
        startBtn.disabled = ws.readyState !== WebSocket.OPEN || signalingBanned;
    }

    document.body.classList.add("chatting");
    document.body.classList.remove("filter-open");
    void ensureLocalVideoPreview();
    setRemoteButtonsVisible(false, false);
    setMatchMeta("");

    clearVideoElement(remoteVideo);
    setRemoteStatus("Partner wird gesucht...", "Bitte kurz warten", true, true);

    ws.send(JSON.stringify({
        type: "start",
        historyV1: Boolean(historyDialog),
        gender: genderSelect.value,
        search: searchSelect.value,
        country: countrySelect.value,
        locationText: locationInput?.value?.trim() || "",
        nickname: nicknameInput?.value?.trim() || ""
    }));

    setMobileBottomMenuVisible(false);
    startBtn.disabled = true;
    stopBtn.disabled = false;
    enableVideoControls();
};

nextBtn.onclick = async () => {
    if (!localStream && !requireVideoAge(()=>nextBtn.onclick())) return;
    if (quotaExhausted()) switchToRandomSearch();
    manualStopRequested = false;
    manualNextRequested = true;
    clearPartnerSession();
    if (!localStream) {
        const ok = await startCamera(false);
        if (!ok) return;
    }

    document.body.classList.add("chatting");
    document.body.classList.remove("filter-open");
    setRemoteButtonsVisible(false, false);
    setMatchMeta("");

    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify({ type: "next" }));
    currentMatchId = null;
    queuedIce = [];
    closePeerConnection(false);

    clearVideoElement(remoteVideo);
    setRemoteStatus("Neuer Partner wird gesucht...", "Bitte kurz warten", true, true);

    ws.send(JSON.stringify({
        type: "start",
        historyV1: Boolean(historyDialog),
        gender: genderSelect.value,
        search: searchSelect.value,
        country: countrySelect.value,
        locationText: locationInput?.value?.trim() || "",
        nickname: nicknameInput?.value?.trim() || ""
    }));

    setMobileBottomMenuVisible(false);
    nextBtn.disabled = true;
    stopBtn.disabled = false;
    enableVideoControls();
};

stopBtn.onclick = () => {
    manualStopRequested = true;
    manualNextRequested = false;
    currentMatchId = null;
    queuedIce = [];
    document.body.classList.remove("connected");
    document.body.classList.remove("chatting");
    document.body.classList.remove("filter-open");

    if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: "stop" }));
    }

    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        clearVideoElement(localVideo);
        localStream = null;
    }

    closePeerConnection(false);
    showStoppedOverlay();

    setMobileBottomMenuVisible(true);
    startBtn.disabled = ws.readyState !== WebSocket.OPEN || signalingBanned || cameraStartPending;
    stopBtn.disabled = true;
    nextBtn.disabled = true;
    sendBtn.disabled = true;
    input.disabled = true;

    resetControlState();
    setMobileControlsVisible(false);
    setRemoteButtonsVisible(true, false);
};

function videoReportFeedback(message){const el=document.getElementById("videoReportFeedback");if(el)el.textContent=message;}
function finishVideoReport(message,success=false,requestId=""){
    if(requestId&&pendingVideoReport?.id!==requestId)return;
    if(pendingVideoReport)clearTimeout(pendingVideoReport.timer);
    pendingVideoReport=null;
    if(reportSendBtn)reportSendBtn.disabled=false;
    videoReportFeedback(message);
    if(success){if(reportTextInput)reportTextInput.value="";setReportPanelOpen(false);}
    alert(message);
}
if (reportBtn) {
    reportBtn.onclick = () => {
        if(!pendingVideoReport){reportMatchId=currentMatchId||lastReportMatchId;videoReportWidget=window.GalaxyReportEvidence.mount(document.getElementById('videoReportEvidence'),reportChatByMatch.get(reportMatchId)||[],{description:reportTextInput});}
        setReportPanelOpen(true);
        if(!pendingVideoReport)videoReportFeedback(reportMatchId?(reportMatchId===currentMatchId?"Aktuellen Chatpartner melden.":"Letzten Chatpartner melden (nicht mehr verbunden)."):"Kein Chatpartner zum Melden vorhanden.");
    };
}

if (blockBtn) {
    blockBtn.onclick = () => {
        if (ws.readyState !== WebSocket.OPEN) return;
        manualNextRequested = true;
        ws.send(JSON.stringify({ type: "block" }));
        currentMatchId = null;
        queuedIce = [];
        closePeerConnection(true);
    };
}

if (moderationMenuBtn) {
    moderationMenuBtn.onclick = () => {
        const willOpen = !moderationActions.classList.contains("menu-open");
        setModerationMenuOpen(willOpen);
    };
}

if (reportCancelBtn) {
    reportCancelBtn.onclick = () => {
        setReportPanelOpen(false);
    };
}

if (reportSendBtn) {
    reportSendBtn.onclick = () => {
        if(pendingVideoReport)return;
        if(!reportMatchId){finishVideoReport("Kein Chatpartner zum Melden vorhanden.");return;}
        if(ws.readyState!==WebSocket.OPEN){finishVideoReport("Keine Verbindung zum Server. Meldung nicht gesendet.");return;}
        const reason=reportReasonSelect?.value||"Sonstiges";
        let evidence;try{evidence=videoReportWidget.collect();}catch(e){videoReportFeedback(e.message);return;}
        const id=crypto.randomUUID();
        pendingVideoReport={id,timer:setTimeout(()=>finishVideoReport("Keine Speicherbestätigung erhalten. Bitte später erneut versuchen.",false,id),15000)};
        reportSendBtn.disabled=true;videoReportFeedback("Meldung wird gespeichert …");
        try{ws.send(JSON.stringify({type:"report",requestId:id,matchId:reportMatchId,reason,...evidence}));}
        catch{finishVideoReport("Keine Verbindung zum Server. Meldung nicht gesendet.",false,id);}
    };
}

muteBtn.onclick = async () => {
    if (!localStream) {
        const ok = await startCamera(false);
        if (!ok) return;
    }

    const audioTrack = localStream.getAudioTracks()[0];
    if (!audioTrack) return;

    isMuted = !isMuted;
    audioTrack.enabled = !isMuted;
    updateMuteButton();
};

if (videoBtn) {
    videoBtn.onclick = async () => {
        if (!localStream) {
            const ok = await startCamera(false);
            if (!ok) return;
        }

        const videoTrack = localStream?.getVideoTracks?.()[0];
        if (!videoTrack) return;

        isVideoMuted = !isVideoMuted;
        videoTrack.enabled = !isVideoMuted;
        updateVideoButton();
    };
}

cameraBtn.onclick = async () => {
    await switchCamera();
};

if (layoutBtn) {
    layoutBtn.onclick = () => {
        mobileLayoutMode = isSplitLayout() ? "overlay" : "split";
        applyMobileLayoutMode();
    };
}

sendBtn.onclick = () => {
    const text = input.value.trim();

    if (text && dataChannel && dataChannel.readyState === "open") {
        dataChannel.send(text);
        addMessage("Ich", text);
        input.value = "";
    }
};

input?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    if (!enterToSendEnabled) return;
    event.preventDefault();
    sendBtn.click();
});

window.addEventListener("mini-chatroulette:chat-settings-updated", (event) => {
    const settings = event.detail || {};
    enterToSendEnabled = !!settings.enterToSend;
});

// --- Mobile Drag ---
(function () {
    if (!localVideoWrap || !remoteVideo) return;

    const activePointers = new Map();
    let dragging = false;
    let pinching = false;
    let startX = 0;
    let startY = 0;
    let startLeft = 0;
    let startTop = 0;
    let startDistance = 0;
    let startWidth = 92;

    function getPointerDistance() {
        const [first, second] = [...activePointers.values()];
        if (!first || !second) return 0;
        return Math.hypot(second.x - first.x, second.y - first.y);
    }

    function clampLocalVideoPosition() {
        let currentLeft = parseFloat(localVideoWrap.style.left || "0");
        let currentTop = parseFloat(localVideoWrap.style.top || "0");

        const maxLeft = window.innerWidth - localVideoWrap.offsetWidth - 8;
        const maxTop = window.innerHeight - localVideoWrap.offsetHeight - 8;

        if (currentLeft < 8) currentLeft = 8;
        if (currentTop < 8) currentTop = 8;
        if (currentLeft > maxLeft) currentLeft = maxLeft;
        if (currentTop > maxTop) currentTop = maxTop;

        localVideoWrap.style.left = currentLeft + "px";
        localVideoWrap.style.top = currentTop + "px";
    }

    function setInitialMobilePosition() {
        if (!isMobile()) {
            localVideoWrap.style.left = "";
            localVideoWrap.style.top = "";
            localVideoWrap.style.right = "";
            localVideoWrap.style.width = "";
            localVideo.classList.remove("dragging");
            setMobileControlsVisible(false);
            activePointers.clear();
            dragging = false;
            pinching = false;
            return;
        }

        if (!localVideoWrap.dataset.dragReady) {
            localVideoWrap.style.top = "112px";
            localVideoWrap.style.right = "10px";
            localVideoWrap.style.width = "118px";
            localVideoWrap.dataset.dragReady = "true";
        }

        applyMobileLayoutMode();
    }

    localVideoWrap.addEventListener("pointerdown", (e) => {
        if (!isMobile()) return;
        if (isSplitLayout()) return;

        const clickedButton = e.target.closest(".video-icon-btn");
        if (clickedButton) return;
        if (e.target.closest(".profile-form, select, option, label, button, input")) return;

        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        const rect = localVideoWrap.getBoundingClientRect();
        startLeft = rect.left;
        startTop = rect.top;

        localVideoWrap.style.left = rect.left + "px";
        localVideoWrap.style.top = rect.top + "px";
        localVideoWrap.style.right = "auto";

        if (activePointers.size === 1) {
            startX = e.clientX;
            startY = e.clientY;
            dragging = true;
            pinching = false;
        } else if (activePointers.size === 2) {
            dragging = false;
            pinching = true;
            startDistance = getPointerDistance();
            startWidth = rect.width;
        }

        localVideo.classList.add("dragging");
        setMobileControlsVisible(false);
        e.preventDefault();
    });

    window.addEventListener("pointermove", (e) => {
        if (!isMobile()) return;
        if (isSplitLayout()) return;
        if (!activePointers.has(e.pointerId)) return;

        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (pinching && activePointers.size >= 2) {
            const nextDistance = getPointerDistance();
            const scale = startDistance > 0 ? nextDistance / startDistance : 1;
            const nextWidth = Math.min(Math.max(startWidth * scale, 92), Math.min(window.innerWidth * 0.55, 220));

            localVideoWrap.style.width = nextWidth + "px";
            clampLocalVideoPosition();
            return;
        }

        if (!dragging) return;

        const deltaX = e.clientX - startX;
        const deltaY = e.clientY - startY;

        let newLeft = startLeft + deltaX;
        let newTop = startTop + deltaY;

        const maxLeft = window.innerWidth - localVideoWrap.offsetWidth - 8;
        const maxTop = window.innerHeight - localVideoWrap.offsetHeight - 8;

        if (newLeft < 8) newLeft = 8;
        if (newTop < 8) newTop = 8;
        if (newLeft > maxLeft) newLeft = maxLeft;
        if (newTop > maxTop) newTop = maxTop;

        localVideoWrap.style.left = newLeft + "px";
        localVideoWrap.style.top = newTop + "px";
    });

    function stopDrag(e) {
        activePointers.delete(e.pointerId);

        if (activePointers.size < 2) {
            pinching = false;
        }

        if (activePointers.size === 1 && !pinching) {
            const remainingPointer = [...activePointers.values()][0];
            startX = remainingPointer.x;
            startY = remainingPointer.y;
            startLeft = localVideoWrap.getBoundingClientRect().left;
            startTop = localVideoWrap.getBoundingClientRect().top;
            dragging = true;
            return;
        }

        localVideo.classList.remove("dragging");
        dragging = false;
    }

    window.addEventListener("pointerup", stopDrag);
    window.addEventListener("pointercancel", stopDrag);
    window.addEventListener("resize", setInitialMobilePosition);

remoteVideo.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".video-icon-btn")) return;

        if (isMobile()) {
            const now = Date.now();
            const lastTap = Number(remoteVideo.dataset.lastTapTs || "0");
            if (now - lastTap < 320) {
                window.dispatchEvent(new CustomEvent("mini-chatroulette:toggle-mobile-menu"));
                remoteVideo.dataset.lastTapTs = "0";
            } else {
                remoteVideo.dataset.lastTapTs = String(now);
            }
        }

        if (isMobile()) {
            const nextVisible = !localVideoWrap.classList.contains("mobile-controls-open");
            setMobileControlsVisible(nextVisible);
        }

        if (document.body.classList.contains("chatting")) {
            setRemoteButtonsVisible(true, true);
        }
    });

    window.addEventListener("pointerdown", (e) => {
        const chatting = document.body.classList.contains("chatting");
        const clickedRemoteButton = e.target.closest(".remote-buttons");
        const clickedTopbarButton = e.target.closest(".mobile-topbar");
        const clickedProfileForm = e.target.closest(".profile-form");
        const clickedLocalControls = e.target.closest(".local-video-controls");

        if (chatting && !clickedRemoteButton && !clickedTopbarButton && !clickedProfileForm && !clickedLocalControls) {
            setRemoteButtonsVisible(true, true);
            if (document.body.classList.contains("connected") && e.target.closest(".remote-wrap")) revealMatchMeta();

            if (isMobile()) {
                setMobileControlsVisible(true);
                return;
            }
        }

        if (!isMobile()) return;
        if (!localVideoWrap.classList.contains("mobile-controls-open")) return;
        if (localVideoWrap.contains(e.target)) return;
        if (remoteVideo.contains(e.target)) return;

        setMobileControlsVisible(false);
    });

    setInitialMobilePosition();
    updateMuteButton();
    updateVideoButton();
    updateCameraButton();
    updateLayoutButton();
    setRemoteButtonsVisible(true, false);
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY) || "theme-1";
    const savedBackground = localStorage.getItem(BG_STORAGE_KEY) || "bg-1";
    const savedDesktopLayout = localStorage.getItem(DESKTOP_LAYOUT_STORAGE_KEY) || "desktop-layout-1";
    const savedLayout = localStorage.getItem(LAYOUT_STORAGE_KEY);
    // Migrate the removed 70/30 option to the regular split layout.
    mobileLayoutMode = savedLayout === "split" || savedLayout === "focus" ? "split" : "overlay";
    applyTheme(savedTheme);
    applyBackground(isMobile() ? "bg-1" : savedBackground);
    applyLocalBackground("");
    applyDesktopLayout(savedDesktopLayout);
    applyMobileLayoutMode();
    updateMsnVideoLaunchers();
    initTitleDrag();

    if (themeToggleDesktop) {
        themeToggleDesktop.addEventListener("click", cycleTheme);
    }

    if (themeToggleMobile) {
        themeToggleMobile.addEventListener("click", cycleTheme);
    }

    if (bgToggleDesktop) {
        bgToggleDesktop.addEventListener("click", cycleBackground);
    }

    if (bgToggleMobile) {
        bgToggleMobile.addEventListener("click", cycleBackground);
    }

    if (desktopLayoutToggle) {
        desktopLayoutToggle.addEventListener("click", cycleDesktopLayout);
    }
})();

if (localVideo) {
    localVideo.addEventListener("loadedmetadata", syncLocalVideoAspectRatio);
    remoteVideo.addEventListener("loadedmetadata", syncRemoteVideoAspectRatio);
}


const mobileBackgroundQuery=window.matchMedia('(max-width: 800px)');
const onMobileBackgroundChange=event=>{
    if (event.matches && BACKGROUNDS.slice(5).some(name => document.body.classList.contains(name))) applyBackground('bg-1');
};
if(mobileBackgroundQuery.addEventListener)mobileBackgroundQuery.addEventListener('change',onMobileBackgroundChange);
else mobileBackgroundQuery.addListener?.(onMobileBackgroundChange);