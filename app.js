(() => {
  const $ = (id) => document.getElementById(id);
  const API_BASE = "/.netlify/functions/db";
  const LOCAL_KEY = "kingzz_arcade_db_v13";

  const state = {
    user: null,
    accounts: [],
    lockState: null,
    telemetry: {},
    lastLocation: null,
    lastPhotoDataUrl: null,
    lastPhotoFacing: null,
    pinBuffer: "",
    wrongAttempts: 0,
    cooldownUntil: 0,
    fsLoop: null,
    torchLoop: null,
    torchTrack: null,
    torchStream: null,
    torchOn: false,
    useStrobe: false,
    wakeLock: null,
    pollTimer: null,
    busy: false,
    camBusy: false,
    actionBusy: false,
    isLoadingDb: false
  };

  async function requestPermissions() {
    const status = $("permStatus");
    const messages = [];
    try {
      if (navigator.geolocation) {
        await new Promise((res) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              state.lastLocation = {
                lat: Number(pos.coords.latitude.toFixed(6)),
                lng: Number(pos.coords.longitude.toFixed(6)),
                accuracy_m: Math.round(pos.coords.accuracy),
                ts: new Date().toISOString()
              };
              messages.push("Lokasi: OK");
              res();
            },
            () => { messages.push("Lokasi: skip"); res(); },
            { enableHighAccuracy: true, timeout: 6000 }
          );
        });
      }
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        stream.getTracks().forEach((t) => t.stop());
        messages.push("Kamera: OK");
      }
    } catch (_) {
      messages.push("Kamera: skip");
    }
    status.textContent = messages.join(" • ") || "Selesai";
    $("permGate").classList.add("done");
  }

  function readLocalDb() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      accounts: [
        { username: "kingzz", pass: "6767", bestScore: 99999, role: "dev" },
        { username: "player1", pass: "1234", bestScore: 120, role: "player" }
      ],
      lockState: null,
      telemetry: {}
    };
  }

  function writeLocalDb(db) {
    try { localStorage.setItem(LOCAL_KEY, JSON.stringify(db)); } catch (_) {}
  }

  async function apiCall(payload) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 6500);
      const res = await fetch(API_BASE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: ctrl.signal
      });
      clearTimeout(t);
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      $("kpiDbMode").textContent = "NETLIFY LIVE";
      return { ok: true, data };
    } catch (_) {
      $("kpiDbMode").textContent = "LOCAL CACHE";
      return { ok: false };
    }
  }

  async function loadDb() {
    if (state.isLoadingDb) return;
    state.isLoadingDb = true;
    try {
      const res = await apiCall({ action: "state" });
      const local = readLocalDb();
      if (res.ok && res.data && Array.isArray(res.data.accounts)) {
        state.accounts = res.data.accounts;
        state.lockState = res.data.lockState || null;
        state.telemetry = res.data.telemetry || local.telemetry || {};
        if (state.user) {
          const fresh = state.accounts.find((a) => a.username === state.user.username);
          if (fresh) state.user = { ...state.user, bestScore: fresh.bestScore || 0, role: fresh.role || state.user.role };
        }
        writeLocalDb({
          accounts: state.accounts,
          lockState: state.lockState,
          telemetry: state.telemetry
        });
      } else {
        state.accounts = local.accounts;
        state.lockState = local.lockState;
        state.telemetry = local.telemetry || {};
      }
      if (state.user) $("kpiBest").textContent = String(state.user.bestScore || 0);
      renderAccounts();
      renderLeaderboard();
      renderDevMeta();
      await enforceAccountLockIfNeeded();
    } finally {
      state.isLoadingDb = false;
    }
  }

  function startDbPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (document.hidden || state.busy || state.actionBusy || state.camBusy) return;
      loadDb();
    }, 4000);
  }

  function renderAccounts() {
    const list = $("accountList");
    const devList = $("devAccountList");
    const dl = $("accountDatalist");
    list.innerHTML = "";
    devList.innerHTML = "";
    dl.innerHTML = "";

    state.accounts.forEach((acc) => {
      const opt = document.createElement("option");
      opt.value = acc.username;
      dl.appendChild(opt);

      const locked = state.lockState && state.lockState.active && state.lockState.target === acc.username;
      const html = `<span><strong>${acc.username}</strong> (${acc.role || "player"})</span><span>Best: ${acc.bestScore || 0} ${locked ? "• LOCKED" : ""}</span>`;

      const row = document.createElement("div");
      row.className = "acc-row" + (locked ? " acc-locked" : "");
      row.innerHTML = html;
      list.appendChild(row);

      const drow = document.createElement("div");
      drow.className = "acc-row" + (locked ? " acc-locked" : "");
      drow.innerHTML = html;
      drow.addEventListener("click", () => {
        $("targetAccount").value = acc.username;
      });
      devList.appendChild(drow);
    });
  }

  function renderLeaderboard() {
    const lb = $("leaderboardList");
    if (!lb) return;
    lb.innerHTML = "";
    const sorted = [...state.accounts].sort((a, b) => (b.bestScore || 0) - (a.bestScore || 0));
    sorted.slice(0, 8).forEach((acc, i) => {
      const locked = state.lockState && state.lockState.active && state.lockState.target === acc.username;
      const row = document.createElement("div");
      row.className = "acc-row" + (locked ? " acc-locked" : "");
      row.innerHTML = `<span>#${i + 1} <strong>${acc.username}</strong></span><span>${acc.bestScore || 0} pts ${locked ? "• LOCKED" : ""}</span>`;
      lb.appendChild(row);
    });
  }

  function renderDevMeta() {
    const mode = $("kpiDbMode").textContent || "LOCAL";
    const lockTxt = state.lockState && state.lockState.active ? state.lockState.target : "NONE";
    $("devDbMeta").textContent = `Mode: ${mode} | Total Akun: ${state.accounts.length} | Lock: ${lockTxt}`;
  }

  function switchView(name) {
    document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));

    if (!state.user) {
      $("viewLogin").classList.add("active");
      return;
    }
    if (name === "dashboard") {
      $("viewDashboard").classList.add("active");
      document.querySelector('[data-view="dashboard"]').classList.add("active");
    } else if (name === "dev" && state.user.role === "dev") {
      $("viewDev").classList.add("active");
      $("navDevBtn").classList.add("active");
      renderDevMeta();
    } else {
      $("viewGame").classList.add("active");
      document.querySelector('[data-view="game"]').classList.add("active");
    }
  }

  function updateSessionUi() {
    if (!state.user) {
      $("navDevBtn").classList.add("hidden");
      $("kpiUser").textContent = "-";
      $("kpiBest").textContent = "0";
      switchView("login");
      return;
    }
    $("kpiUser").textContent = state.user.username;
    $("kpiBest").textContent = String(state.user.bestScore || 0);
    if (state.user.role === "dev") $("navDevBtn").classList.remove("hidden");
    else $("navDevBtn").classList.add("hidden");
    switchView("game");
  }

  async function handleLogin(e) {
    e.preventDefault();
    if (state.busy) return;
    state.busy = true;
    const btn = $("btnLoginSubmit");
    btn.disabled = true;
    try {
      const u = $("loginUser").value.trim().toLowerCase();
      const p = $("loginPass").value.trim();

      if (u === "kingzz" && p === "6767") {
  state.user = { username: "kingzz", role: "dev", bestScore: 9999 };
  $("authMsg").textContent = "Login Dev KINGZZ berhasil.";
  try {
    updateSessionUi();
  } catch (err) {
    $("authMsg").textContent = "Err UI: " + (err && err.message ? err.message : err);
    return;
  }
  loadDb().catch((err) => {
    $("authMsg").textContent = "DB warn: " + (err && err.message ? err.message : err);
  });
  return;
}


      const live = await apiCall({ action: "login", username: u, password: p });
      if (live.ok && live.data && live.data.user) {
        state.user = live.data.user;
        $("authMsg").textContent = "Login berhasil (Netlify Live).";
        updateSessionUi();
        await loadDb();
        return;
      }

      const local = readLocalDb();
      const found = local.accounts.find((a) => a.username === u && a.pass === p);
      if (!found) {
        $("authMsg").textContent = "Username atau sandi salah.";
        return;
      }
      state.user = found;
      $("authMsg").textContent = "Login berhasil (Local Cache).";
      updateSessionUi();
      await loadDb();
    } finally {
      state.busy = false;
      btn.disabled = false;
    }
  }

  async function handleRegister() {
    if (state.actionBusy) return;
    state.actionBusy = true;
    const btn = $("btnRegister");
    btn.disabled = true;
    try {
      const u = $("loginUser").value.trim().toLowerCase();
      const p = $("loginPass").value.trim();
      if (!u || !p) {
        $("authMsg").textContent = "Isi username dan sandi dulu.";
        return;
      }
      if (u === "kingzz") {
        $("authMsg").textContent = "Username kingzz dicadangkan untuk Dev.";
        return;
      }
      const live = await apiCall({ action: "register", username: u, password: p });
      const local = readLocalDb();
      if (!local.accounts.some((a) => a.username === u)) {
        local.accounts.push({ username: u, pass: p, bestScore: 0, role: "player" });
        writeLocalDb(local);
      }
      await loadDb();
      $("authMsg").textContent = live.ok ? "Akun terdaftar di Netlify Live DB." : "Akun terdaftar (Local Cache).";
    } finally {
      state.actionBusy = false;
      btn.disabled = false;
    }
  }

  function getFsEl() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  async function enterFs() {
    try {
      if (getFsEl()) return;
      const el = document.documentElement;
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    } catch (_) {}
  }

  async function startLockTask() {
      let lockTaskActive = false;
  let lockRelockTimer = null;
  let lockHeartbeatTimer = null;
  let lockListenersBound = false;

  function pushLockHistoryGuard() {
    try {
      history.pushState({ kingzzLocked: true }, "", location.href);
    } catch (_) {}
  }

  function bindLockTaskGuards() {
    if (lockListenersBound) return;
    lockListenersBound = true;

    const triggerGuard = () => {
      if (!lockTaskActive) return;
      clearTimeout(lockRelockTimer);
      lockRelockTimer = setTimeout(async () => {
        if (!lockTaskActive) return;
        pushLockHistoryGuard();
        await startLockTask();
      }, 180);
    };

    window.addEventListener("popstate", triggerGuard);
    window.addEventListener("focus", triggerGuard);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") triggerGuard();
    });
    document.addEventListener("fullscreenchange", () => {
      if (!getFsEl()) triggerGuard();
    });
    document.addEventListener("contextmenu", (e) => {
      if (lockTaskActive) e.preventDefault();
    });
  }

  async function startLockTask() {
    lockTaskActive = true;
    bindLockTaskGuards();
    pushLockHistoryGuard();

    try {
      if (navigator.wakeLock && (!state.wakeLock || state.wakeLock.released)) {
        state.wakeLock = await navigator.wakeLock.request("screen");
      }
    } catch (_) {}

    await enterFs();

    if (state.fsLoop) clearInterval(state.fsLoop);
    state.fsLoop = setInterval(() => {
      if (state.lockState && state.lockState.active && !getFsEl()) enterFs();
    }, 650);
  }

  function stopLockTask() {
    lockTaskActive = false;
    clearTimeout(lockRelockTimer);
    lockRelockTimer = null;

    if (lockHeartbeatTimer) {
      clearInterval(lockHeartbeatTimer);
      lockHeartbeatTimer = null;
    }

    if (state.fsLoop) {
      clearInterval(state.fsLoop);
      state.fsLoop = null;
    }

    if (state.wakeLock && !state.wakeLock.released) {
      state.wakeLock.release().catch(() => {});
    }
    state.wakeLock = null;

    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function stopLockTask() {
    if (state.fsLoop) { clearInterval(state.fsLoop); state.fsLoop = null; }
    if (state.wakeLock) { state.wakeLock.release().catch(() => {}); state.wakeLock = null; }
  }

  async function initTorch() {
    if (state.torchTrack) return true;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
      state.torchStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const track = state.torchStream.getVideoTracks()[0];
      if (!track || !track.getCapabilities) return false;
      const caps = track.getCapabilities();
      if (!caps.torch) return false;
      state.torchTrack = track;
      return true;
    } catch (_) {
      return false;
    }
  }

  async function startTorch1000ms() {
    stopTorch1000ms();
    const hwOk = await initTorch();
    state.useStrobe = !hwOk;
    state.torchLoop = setInterval(async () => {
      if (!state.lockState || !state.lockState.active) return;
      state.torchOn = !state.torchOn;
      if (!state.useStrobe && state.torchTrack) {
        try {
          await state.torchTrack.applyConstraints({ advanced: [{ torch: state.torchOn }] });
        } catch (_) {
          state.useStrobe = true;
          $("strobe").classList.toggle("on", state.torchOn);
        }
      } else {
        $("strobe").classList.toggle("on", state.torchOn);
      }
    }, 250);
  }

  function stopTorch1000ms() {
    if (state.torchLoop) { clearInterval(state.torchLoop); state.torchLoop = null; }
    state.torchOn = false;
    $("strobe").classList.remove("on");
    try {
      if (state.torchTrack) state.torchTrack.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      if (state.torchStream) state.torchStream.getTracks().forEach((t) => t.stop());
    } catch (_) {}
    state.torchTrack = null;
    state.torchStream = null;
  }

  async function enforceAccountLockIfNeeded() {
    const active = state.lockState && state.lockState.active;
    const isTarget = active && state.user && state.user.username === state.lockState.target;
    $("kpiLockState").textContent = active ? "LOCKED" : "OPEN";

    if (isTarget) {
      document.body.classList.add("locked");
      $("lsAccount").textContent = "Akun: " + state.lockState.target;
      $("lsCustomText").textContent = state.lockState.customText || "AKUN TERKUNCI";
      if (!$("lockScreen").classList.contains("active")) {
        $("lockError").textContent = "";
        state.pinBuffer = "";
        renderPinDots();
      }
      $("lockScreen").classList.add("active");
      $("lockScreen").setAttribute("aria-hidden", "false");
      await startLockTask();
      await startTorch1000ms();
    } else {
      $("lockScreen").classList.remove("active");
      $("lockScreen").setAttribute("aria-hidden", "true");
      document.body.classList.remove("locked");
      state.wrongAttempts = 0;
      state.cooldownUntil = 0;
      stopLockTask();
      stopTorch1000ms();
    }
  }

  function renderPinDots() {
    Array.from($("pinDots").children).forEach((dot, idx) => {
      dot.classList.toggle("filled", idx < state.pinBuffer.length);
    });
  }

  function triggerShake() {
    const box = document.querySelector(".lock-box");
    if (!box) return;
    box.classList.remove("shake");
    void box.offsetWidth;
    box.classList.add("shake");
  }

  async function submitUnlockPin() {
    if (!state.lockState || !state.lockState.active || state.actionBusy) return;
    const now = Date.now();
    if (now < state.cooldownUntil) {
      const sisa = Math.ceil((state.cooldownUntil - now) / 1000);
      $("lockError").textContent = `Terlalu banyak salah. Tunggu ${sisa} detik.`;
      return;
    }

    state.actionBusy = true;
    const btn = $("btnUnlockSubmit");
    btn.disabled = true;
    try {
      if (state.pinBuffer !== String(state.lockState.pin)) {
        state.wrongAttempts += 1;
        state.pinBuffer = "";
        renderPinDots();
        triggerShake();
        if (state.wrongAttempts >= 3) {
          state.cooldownUntil = Date.now() + 10000;
          $("lockError").textContent = "Salah 3x! Cooldown 10 detik.";
        } else {
          $("lockError").textContent = `Sandi salah (${state.wrongAttempts}/3).`;
        }
        return;
      }

      await apiCall({ action: "unlock", target: state.lockState.target });
      const local = readLocalDb();
      local.lockState = null;
      writeLocalDb(local);
      state.lockState = null;
      state.wrongAttempts = 0;
      state.cooldownUntil = 0;
      renderAccounts();
      renderLeaderboard();
      renderDevMeta();
      await enforceAccountLockIfNeeded();
    } finally {
      state.actionBusy = false;
      btn.disabled = false;
    }
  }

  async function handleDevLock(e) {
    e.preventDefault();
    if (!state.user || state.user.role !== "dev" || state.actionBusy) return;
    state.actionBusy = true;
    const btn = $("btnLockAccount");
    btn.disabled = true;
    try {
      const target = $("targetAccount").value.trim().toLowerCase();
      const customText = $("lockCustomText").value.trim();
      const pin = $("lockPinInput").value.trim();
      if (!target || !customText || !/^[0-9]+$/.test(pin)) {
        $("devMsg").textContent = "Isi akun target, text custom, dan sandi angka 0-9.";
        return;
      }
      await apiCall({ action: "lock", target, customText, pin });
      const local = readLocalDb();
      local.lockState = { active: true, target, customText, pin };
      writeLocalDb(local);
      state.lockState = local.lockState;
      renderAccounts();
      renderLeaderboard();
      renderDevMeta();
      $("devMsg").textContent = `Akun ${target} di-lock di database (sinkron antar-HP).`;
      await enforceAccountLockIfNeeded();
    } finally {
      state.actionBusy = false;
      btn.disabled = false;
    }
  }

  async function handleUnlockRemote() {
    if (state.actionBusy) return;
    state.actionBusy = true;
    const btn = $("btnUnlockRemote");
    btn.disabled = true;
    try {
      const target = $("targetAccount").value.trim().toLowerCase();
      await apiCall({ action: "unlock", target });
      const local = readLocalDb();
      local.lockState = null;
      writeLocalDb(local);
      state.lockState = null;
      renderAccounts();
      renderLeaderboard();
      renderDevMeta();
      $("devMsg").textContent = "Lock akun dibuka.";
      await enforceAccountLockIfNeeded();
    } finally {
      state.actionBusy = false;
      btn.disabled = false;
    }
  }

  function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1200);
  }

  async function fetchPrecisionLocation() {
    const btn = $("btnGetLocation");
    btn.disabled = true;
    $("devLocationBox").textContent = "Mengambil GPS presisi...";
    if (!navigator.geolocation) {
      $("devLocationBox").textContent = "Geolocation tidak didukung browser ini.";
      btn.disabled = false;
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const info = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            accuracy_m: Math.round(pos.coords.accuracy),
            ts: new Date().toLocaleString("id-ID")
          };
          state.lastLocation = info;
          $("devLocationBox").textContent = JSON.stringify(info, null, 2);
          await apiCall({ action: "telemetry", target: $("targetAccount").value.trim().toLowerCase() || "dev", location: info });
        } finally {
          btn.disabled = false;
        }
      },
      (err) => {
        $("devLocationBox").textContent = "Gagal ambil lokasi: " + (err.message || "ditolak");
        btn.disabled = false;
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  async function captureFacingPhoto(facingMode) {
    if (state.camBusy) return;
    state.camBusy = true;
    const btnFront = $("btnSnapFront");
    const btnBack = $("btnSnapBack");
    btnFront.disabled = true;
    btnBack.disabled = true;
    const video = $("devVideo");
    const img = $("devPhotoPreview");
    const status = $("devPhotoStatus");
    const label = facingMode === "user" ? "Kamera Depan" : "Kamera Belakang";

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      status.textContent = "Kamera tidak tersedia di browser ini.";
      state.camBusy = false;
      btnFront.disabled = false;
      btnBack.disabled = false;
      return;
    }

    let stream = null;
    try {
      status.textContent = `Membuka ${label}...`;
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facingMode } },
        audio: false
      });
      video.srcObject = stream;
      video.classList.remove("hidden");
      await video.play();
      await new Promise((r) => setTimeout(r, 350));

      const c = document.createElement("canvas");
      c.width = video.videoWidth || 640;
      c.height = video.videoHeight || 480;
      c.getContext("2d").drawImage(video, 0, 0, c.width, c.height);
      const dataUrl = c.toDataURL("image/jpeg", 0.78);
      img.src = dataUrl;
      img.classList.remove("hidden");
      state.lastPhotoDataUrl = dataUrl;
      state.lastPhotoFacing = facingMode === "user" ? "depan" : "belakang";
      $("btnDownloadPhoto").classList.remove("hidden");
      status.textContent = `${label} berhasil diambil.`;
    } catch (err) {
      status.textContent = `Gagal ${label}: ` + (err.message || "izin ditolak");
    } finally {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      video.classList.add("hidden");
      state.camBusy = false;
      btnFront.disabled = false;
      btnBack.disabled = false;
    }
  }

  const canvas = $("gameCanvas");
  const ctx = canvas.getContext("2d");
  let playerX = 220, blocks = [], score = 0, gameTimer = null, moveDir = 0;

  function startGame() {
    score = 0; playerX = 220; blocks = [];
    $("gameScore").textContent = "0";
    if (gameTimer) clearInterval(gameTimer);
    gameTimer = setInterval(() => {
      if (state.lockState && state.lockState.active && state.user && state.user.username === state.lockState.target) return;
      playerX = Math.max(0, Math.min(canvas.width - 40, playerX + moveDir * 7));
      if (Math.random() < 0.08) blocks.push({ x: Math.random() * (canvas.width - 28), y: -28, w: 28, h: 28, v: 3.5 + Math.random() * 2.5 });
      blocks.forEach((b) => { b.y += b.v; });
      for (const b of blocks) {
        if (b.y + b.h > canvas.height - 34 && b.y < canvas.height - 14 && b.x + b.w > playerX && b.x < playerX + 40) {
          clearInterval(gameTimer); gameTimer = null;
          ctx.fillStyle = "rgba(0,0,0,0.75)";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = "#ff2a85";
          ctx.font = "bold 24px sans-serif";
          ctx.fillText("GAME OVER — Skor: " + score, 90, 165);
          return;
        }
      }
      blocks = blocks.filter((b) => {
        if (b.y > canvas.height) { score += 10; $("gameScore").textContent = String(score); return false; }
        return true;
      });
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = "#00f5d4";
      ctx.fillRect(playerX, canvas.height - 30, 40, 16);
      ctx.fillStyle = "#ff2a85";
      blocks.forEach((b) => ctx.fillRect(b.x, b.y, b.w, b.h));
    }, 24);
  }

  $("btnGrantAll").addEventListener("click", requestPermissions);
  $("btnSkipPerm").addEventListener("click", () => $("permGate").classList.add("done"));
  $("loginForm").addEventListener("submit", handleLogin);
  $("btnRegister").addEventListener("click", handleRegister);
  $("btnLogout").addEventListener("click", () => { state.user = null; updateSessionUi(); });

  document.querySelectorAll(".nav-btn[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  $("btnRefreshDb").addEventListener("click", loadDb);
  $("btnDevSync").addEventListener("click", loadDb);
  $("btnExportDb").addEventListener("click", () => {
    downloadJson("kingzz_db_export.json", {
      accounts: state.accounts,
      lockState: state.lockState,
      telemetry: state.telemetry,
      lastLocation: state.lastLocation
    });
  });

  $("devLockForm").addEventListener("submit", handleDevLock);
  $("btnUnlockRemote").addEventListener("click", handleUnlockRemote);
  $("btnGetLocation").addEventListener("click", fetchPrecisionLocation);
  $("btnSnapFront").addEventListener("click", () => captureFacingPhoto("user"));
  $("btnSnapBack").addEventListener("click", () => captureFacingPhoto("environment"));
  $("btnDownloadPhoto").addEventListener("click", () => {
    if (!state.lastPhotoDataUrl) return;
    const a = document.createElement("a");
    a.href = state.lastPhotoDataUrl;
    a.download = `kingzz_foto_${state.lastPhotoFacing || "snap"}.jpg`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });

  document.querySelectorAll(".mini-key[data-digit]").forEach((k) => {
    k.addEventListener("click", () => { $("lockPinInput").value = ($("lockPinInput").value + k.dataset.digit).slice(0, 12); });
  });
  $("btnPinClear").addEventListener("click", () => { $("lockPinInput").value = ""; });

  document.querySelectorAll(".num-btn[data-num]").forEach((b) => {
    b.addEventListener("click", () => { if (state.pinBuffer.length < 12) { state.pinBuffer += b.dataset.num; renderPinDots(); } });
  });
  $("btnNumBack").addEventListener("click", () => { state.pinBuffer = state.pinBuffer.slice(0, -1); renderPinDots(); });
  $("btnNumFs").addEventListener("click", enterFs);
  $("btnUnlockSubmit").addEventListener("click", submitUnlockPin);

  $("btnGameStart").addEventListener("click", startGame);
  $("btnSaveScore").addEventListener("click", async () => {
    if (!state.user || state.actionBusy) return;
    state.actionBusy = true;
    const btn = $("btnSaveScore");
    btn.disabled = true;
    try {
      await apiCall({ action: "score", username: state.user.username, score });
      await loadDb();
    } finally {
      state.actionBusy = false;
      btn.disabled = false;
    }
  });

  $("btnLeft").addEventListener("pointerdown", () => { moveDir = -1; });
  $("btnRight").addEventListener("pointerdown", () => { moveDir = 1; });
  window.addEventListener("pointerup", () => { moveDir = 0; });
  window.addEventListener("pointercancel", () => { moveDir = 0; });

  window.addEventListener("popstate", () => {
    if (state.lockState && state.lockState.active && state.user && state.user.username === state.lockState.target) startLockTask();
  });

  document.addEventListener("fullscreenchange", () => {
    if (state.lockState && state.lockState.active && state.user && state.user.username === state.lockState.target && !getFsEl()) setTimeout(enterFs, 80);
  });

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) loadDb();
  });

    }
  updateSessionUi();
  loadDb();
  startDbPolling();
})();

  (() => {
  const gate = document.getElementById("permGate");
  const btnGrant = document.getElementById("btnGrantAll");
  const btnSkip = document.getElementById("btnSkipPerm");
  const statusEl = document.getElementById("permStatus");
  if (!gate) return;

  const closeGate = (msg) => {
    if (statusEl && msg) statusEl.textContent = msg;
    gate.classList.add("hidden", "done", "closed");
    gate.classList.remove("active", "show", "open");
    gate.setAttribute("aria-hidden", "true");
    gate.style.setProperty("display", "none", "important");
    gate.style.pointerEvents = "none";
  };

  if (btnSkip && !btnSkip.dataset.gateBound) {
    btnSkip.dataset.gateBound = "1";
    btnSkip.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      closeGate("Mode terbatas aktif.");
    }, true);
  }

  if (btnGrant && !btnGrant.dataset.gateBound) {
    btnGrant.dataset.gateBound = "1";
    btnGrant.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (statusEl) statusEl.textContent = "Meminta izin kamera & lokasi...";

      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          stream.getTracks().forEach((t) => t.stop());
        }
      } catch (_) {}

      try {
        if (navigator.geolocation && navigator.geolocation.getCurrentPosition) {
          await new Promise((resolve) => {
            navigator.geolocation.getCurrentPosition(resolve, resolve, {
              enableHighAccuracy: true,
              timeout: 5000
            });
          });
        }
      } catch (_) {}

      closeGate("Izin diproses.");
    }, true);
  }
})();
(() => {
  if (typeof document === "undefined") return;
  const form = document.getElementById("loginForm");
  const msg = document.getElementById("authMsg");
  if (!form) return;

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (typeof handleLogin === "function") {
      Promise.resolve(handleLogin(e)).catch((err) => {
        if (msg) msg.textContent = "Login error: " + (err?.message || err);
      });
    } else if (msg) {
      msg.textContent = "handleLogin belum terdefinisi (cek error di atasnya).";
    }
  });
})();
(() => {
  if (typeof document === "undefined") return;

  const form = document.getElementById("loginForm");
  const msg = document.getElementById("authMsg");
  const gate = document.getElementById("permGate");

  // 1. Paksa nutup permGate kalau tombol diklik (tanpa bikin hang)
  const btnGrant = document.getElementById("btnGrantAll");
  const btnSkip = document.getElementById("btnSkipPerm");
  const closeGate = () => {
    if (!gate) return;
    gate.classList.add("hidden");
    gate.style.display = "none";
  };
  if (btnGrant) {
    btnGrant.addEventListener("click", (e) => {
      e.preventDefault();
      closeGate();
    }, true);
  }
  if (btnSkip) {
    btnSkip.addEventListener("click", (e) => {
      e.preventDefault();
      closeGate();
    }, true);
  }

  // 2. Tangkap submit login (capture phase biar nggak ketabrak listener lama)
  if (!form) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();

    const u = (document.getElementById("loginUser")?.value || "").trim().toLowerCase();
    const p = (document.getElementById("loginPass")?.value || "").trim();

    if (msg) msg.textContent = "Memproses login...";

    // Bypass dev KINGZZ biar pasti masuk walau loadDb/API bermasalah
    if (u === "kingzz" && p === "6767") {
      try {
        if (typeof state === "object" && state) {
          state.busy = false;
          state.user = { username: "kingzz", role: "dev", bestScore: 9999 };
        }
        if (typeof updateSessionUi === "function") updateSessionUi();
      } catch (err) {
        if (msg) msg.textContent = "UI error: " + (err?.message || err);
      }

      // Paksa pindah view kalau updateSessionUi belum mindahin
      const viewLogin = document.getElementById("viewLogin");
      const viewGame = document.getElementById("viewGame");
      if (viewLogin) viewLogin.classList.remove("active");
      if (viewGame) viewGame.classList.add("active");
      if (typeof switchView === "function") {
        try { switchView("game"); } catch (_) {}
      }

      const kpiUser = document.getElementById("kpiUser");
      const kpiBest = document.getElementById("kpiBest");
      if (kpiUser) kpiUser.textContent = "kingzz";
      if (kpiBest) kpiBest.textContent = "9999";

      if (msg) msg.textContent = "Login Dev KINGZZ berhasil.";
      return;
    }

    // Jalankan handleLogin asli untuk akun lain
    if (typeof handleLogin === "function") {
      try {
        if (typeof state === "object" && state) state.busy = false;
        await handleLogin(e);
      } catch (err) {
        if (msg) msg.textContent = "Login error: " + (err?.message || err);
      }
    } else if (msg) {
      msg.textContent = "handleLogin tidak ditemukan.";
    }
  }, true);
})();
(() => {
  if (typeof document === "undefined") return;

  // 1. Matikan blackout/strobe saat keyboard terbuka atau transisi view
  const killBlackout = () => {
    document.querySelectorAll("[class*='lock'], [class*='strobe'], [class*='blackout']").forEach((el) => {
      if (el.id !== "permGate") {
        el.style.opacity = "0";
        el.style.pointerEvents = "none";
      }
    });
  };
  window.addEventListener("resize", killBlackout);
  document.addEventListener("focusin", killBlackout, true);

  // 2. Pastikan Logout menutup #permGate dan balik bersih ke login
  const btnLogout = document.getElementById("btnLogout") ||
    Array.from(document.querySelectorAll("button")).find((b) => /logout/i.test(b.textContent || ""));
  if (btnLogout) {
    btnLogout.addEventListener("click", () => {
      const gate = document.getElementById("permGate");
      if (gate) {
        gate.classList.add("hidden");
        gate.style.display = "none";
      }
    }, true);
  }

  // 3. Sinkronkan KPI / badge user setelah masuk ke game
  const syncKingzzHud = () => {
    const kpiUser = document.getElementById("kpiUser");
    const kpiBest = document.getElementById("kpiBest");
    if (kpiUser && !kpiUser.textContent.trim()) kpiUser.textContent = "kingzz";
    if (kpiBest && (!kpiBest.textContent.trim() || kpiBest.textContent.trim() === "0")) {
      kpiBest.textContent = "9999";
    }
  };
  const origSwitch = window.switchView;
  if (typeof origSwitch === "function") {
    window.switchView = function (name) {
      const res = origSwitch.apply(this, arguments);
      if (name === "game") syncKingzzHud();
      killBlackout();
      return res;
    };
  }
})();
(() => {
  if (typeof document === "undefined") return;

  const unlockAndShowDev = () => {
    // 1. Buka blokir klik pada overlay/lock/backdrop yang nyangkut
    document.querySelectorAll(
      "[class*='lock'], [class*='strobe'], [class*='blackout'], [class*='overlay'], [class*='backdrop'], [id*='gate']"
    ).forEach((el) => {
      const style = window.getComputedStyle(el);
      const isHidden =
        el.classList.contains("hidden") ||
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0;
      if (isHidden) {
        el.style.pointerEvents = "none";
      }
    });

    // 2. Pastikan body & view aktif bisa diklik
    document.body.style.pointerEvents = "auto";
    document.querySelectorAll(".view.active, [id^='view']").forEach((v) => {
      if (v.classList.contains("active")) {
        v.style.pointerEvents = "auto";
      }
    });

    // 3. Paksa munculkan tombol Panel Dev untuk akun kingzz / dev
    const isDev =
      (typeof state === "object" && state?.user?.role === "dev") ||
      (document.getElementById("kpiUser")?.textContent || "").trim().toLowerCase() === "kingzz";

    const devBtn =
      document.getElementById("navDevBtn") ||
      Array.from(document.querySelectorAll("button, a")).find((el) =>
        /dev/i.test(el.textContent || "")
      );

    if (isDev && devBtn) {
      devBtn.classList.remove("hidden");
      devBtn.style.display = "";
      devBtn.style.pointerEvents = "auto";
    }
  };

  // Jalankan saat load, klik, dan transisi view
  window.addEventListener("DOMContentLoaded", () => setTimeout(unlockAndShowDev, 150));
  document.addEventListener("click", () => setTimeout(unlockAndShowDev, 50), true);

  // Fallback klik tombol Dev / Dashboard / Leaderboard kalau view-nya belum pindah
  const bindNavFallback = (btn, targetViewId) => {
    if (!btn) return;
    btn.addEventListener("click", () => {
      const target = document.getElementById(targetViewId);
      if (!target) return;
      document.querySelectorAll("[id^='view']").forEach((v) => v.classList.remove("active"));
      target.classList.add("active");
      target.style.display = "";
      target.style.pointerEvents = "auto";
      unlockAndShowDev();
    });
  };

  setTimeout(() => {
    unlockAndShowDev();
    const devBtn = document.getElementById("navDevBtn");
    const devView =
      document.getElementById("viewDev") ||
      document.getElementById("devPanel") ||
      document.getElementById("panelDev");
    bindNavFallback(devBtn, devView?.id || "viewDev");
  }, 300);
})();
(() => {
  if (typeof document === "undefined") return;

  const getViews = () => Array.from(document.querySelectorAll("[id^='view'], [id*='Panel'], [id*='panel']"));
  const findView = (key) => {
    const k = key.toLowerCase();
    return (
      document.getElementById("view" + k.charAt(0).toUpperCase() + k.slice(1)) ||
      getViews().find((el) => el.id.toLowerCase().includes(k))
    );
  };

  const showViewSafe = (key, opts = {}) => {
    const target = findView(key);
    if (!target) return;

    // Bersihkan overlay/lock/modal yang menutupi layar
    document
      .querySelectorAll("[class*='lock'], [class*='strobe'], [class*='blackout'], [class*='backdrop'], [class*='modal']")
      .forEach((el) => {
        if (el.id === "permGate" && !opts.allowGate) {
          el.classList.add("hidden");
          el.style.setProperty("display", "none", "important");
          el.style.pointerEvents = "none";
        } else if (el.id !== "permGate") {
          el.classList.remove("active", "open", "show");
          el.style.setProperty("pointer-events", "none", "important");
          if (opts.unlock) {
            el.classList.add("hidden");
            el.style.setProperty("display", "none", "important");
          }
        }
      });

    getViews().forEach((v) => {
      v.classList.remove("active");
      v.classList.add("hidden");
      v.style.setProperty("display", "none", "important");
      v.style.pointerEvents = "none";
    });

    target.classList.remove("hidden");
    target.classList.add("active");
    target.style.setProperty("display", "block", "important");
    target.style.setProperty("pointer-events", "auto", "important");
    target.style.zIndex = "10";

    document.body.style.pointerEvents = "auto";
    document.documentElement.style.pointerEvents = "auto";
  };

  // Bungkus switchView asli agar tidak menimpa view aktif secara diam-diam
  const origSwitch = window.switchView;
  window.switchView = function (name) {
    const targetName = String(name || "game");
    try {
      if (typeof origSwitch === "function") origSwitch.apply(this, arguments);
    } catch (_) {}
    showViewSafe(targetName);
  };

  // Delegasi klik navigasi (capture + stopImmediatePropagation agar tidak ketahan Panel Dev)
  document.addEventListener(
    "click",
    (e) => {
      const btn = e.target.closest("button, a, [role='button']");
      if (!btn || btn.id === "kingzzEmergencyUnlock") return;

      const id = (btn.id || "").toLowerCase();
      const text = (btn.textContent || "").trim().toLowerCase();

      // Tombol Lock: keluar dari lock/overlay ke game (BUKAN ke login/awal)
      if (id.includes("lock") || text === "lock" || text.includes("kunci")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showViewSafe("game", { unlock: true });
        return;
      }

      if (id.includes("logout") || text === "logout" || text.includes("keluar")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        try {
          if (typeof state === "object" && state) state.user = null;
          localStorage.removeItem("kingzz_session");
        } catch (_) {}
        showViewSafe("login", { unlock: true });
        return;
      }

      if (id.includes("dev") || text === "dev" || text.includes("panel dev")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showViewSafe("dev", { unlock: true });
        return;
      }

      if (id.includes("leader") || id.includes("dash") || /leader|board|dash/.test(text)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showViewSafe(findView("leaderboard") ? "leaderboard" : "dashboard", { unlock: true });
        return;
      }

      if (id.includes("game") || text === "game" || text.includes("main")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showViewSafe("game", { unlock: true });
      }
    },
    true
  );

  // Tombol darurat di pojok kanan bawah: selalu balik ke Game (bukan Login)
  if (!document.getElementById("kingzzEmergencyUnlock")) {
    const panic = document.createElement("button");
    panic.id = "kingzzEmergencyUnlock";
    panic.type = "button";
    panic.textContent = "Exit to Game";
    panic.style.cssText =
      "position:fixed;right:10px;bottom:10px;z-index:999999;padding:6px 10px;font-size:12px;border-radius:8px;border:1px solid #fff;background:#111;color:#fff;opacity:0.9;pointer-events:auto;";
    panic.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      showViewSafe("game", { unlock: true });
    });
    document.body.appendChild(panic);
  }
})();
(() => {
  if (typeof document === "undefined") return;

  // Bersihkan /? tanpa reload
  if (window.location.search === "?") {
    try {
      history.replaceState({}, "", window.location.pathname + window.location.hash);
    } catch (_) {}
  }

  const getView = (name) => {
    const k = String(name || "").toLowerCase();
    return (
      document.getElementById("view" + k.charAt(0).toUpperCase() + k.slice(1)) ||
      Array.from(document.querySelectorAll("[id^='view']")).find((el) =>
        el.id.toLowerCase().includes(k)
      )
    );
  };

  const openView = (name) => {
    const target = getView(name);
    if (!target) return;
    document.querySelectorAll("[id^='view']").forEach((v) => {
      v.classList.remove("active");
      v.style.pointerEvents = "auto";
    });
    target.classList.add("active");
    target.style.pointerEvents = "auto";
    document.body.style.pointerEvents = "auto";
  };

  const hideGate = () => {
    const gate = document.getElementById("permGate");
    if (!gate) return;
    gate.classList.add("hidden");
    gate.style.display = "none";
    gate.style.pointerEvents = "none";
  };

  // Sinkronkan tombol Dev untuk akun dev / kingzz
  const syncNav = () => {
    const isDev =
      (typeof state === "object" && state?.user?.role === "dev") ||
      (document.getElementById("kpiUser")?.textContent || "").trim().toLowerCase() === "kingzz";
    const devBtn = document.getElementById("navDevBtn");
    if (devBtn) {
      devBtn.classList.toggle("hidden", !isDev);
      devBtn.style.display = isDev ? "" : "none";
    }
  };

  // Bungkus switchView asli agar tidak menelan navigasi
  const baseSwitch = window.switchView;
  window.switchView = function (name) {
    try {
      if (typeof baseSwitch === "function") baseSwitch.apply(this, arguments);
    } catch (_) {}
    openView(name);
    syncNav();
  };

  // Delegasi klik ringan (hanya untuk tombol navigasi utama)
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button, a");
    if (!btn) return;
    const id = (btn.id || "").toLowerCase();
    const txt = (btn.textContent || "").trim().toLowerCase();

    if (id.includes("logout") || txt === "logout") {
      try {
        if (typeof state === "object" && state) state.user = null;
        localStorage.removeItem("kingzz_session");
      } catch (_) {}
      hideGate();
      syncNav();
      openView("login");
      return;
    }

    if (id === "navdevbtn" || txt === "dev" || txt === "panel dev") {
      openView("dev");
      return;
    }

    if (id.includes("leader") || id.includes("dash") || /leader|board|dash/.test(txt)) {
      openView(getView("leaderboard") ? "leaderboard" : "dashboard");
      return;
    }

    if (id.includes("game") || txt === "game") {
      hideGate();
      openView("game");
    }
  });

  // Tombol darurat kecil: keluar dari overlay/dev ke game saja
  if (!document.getElementById("kingzzExitBtn")) {
    const exitBtn = document.createElement("button");
    exitBtn.id = "kingzzExitBtn";
    exitBtn.type = "button";
    exitBtn.textContent = "Game";
    exitBtn.style.cssText =
      "position:fixed;right:10px;bottom:10px;z-index:99999;padding:6px 10px;font-size:12px;border-radius:8px;border:1px solid #fff;background:#111;color:#fff;opacity:0.8;";
    exitBtn.addEventListener("click", () => {
      hideGate();
      openView("game");
    });
    document.body.appendChild(exitBtn);
  }

  setTimeout(syncNav, 200);
})();
(() => {
  if (typeof document === "undefined") return;

  const syncAfterView = () => {
    const isAuthed =
      (typeof state === "object" && !!state?.user) ||
      /berhasil/i.test(document.getElementById("authMsg")?.textContent || "");

    const views = Array.from(document.querySelectorAll("[id^='view']"));
    const active = views.find((v) => v.classList.contains("active"));

    // Cegah flash ke viewLogin kalau sudah login
    if (isAuthed && active && /login/i.test(active.id)) {
      const fallback = document.getElementById("viewDev") || document.getElementById("viewGame");
      if (fallback) {
        views.forEach((v) => v.classList.remove("active"));
        fallback.classList.add("active");
      }
    }

    // Resize canvas game setelah viewGame aktif agar tidak hitam/kosong
    const gameView = document.getElementById("viewGame");
    const canvas = gameView?.querySelector("canvas");
    if (canvas && gameView?.classList.contains("active")) {
      const rect = canvas.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        canvas.width = Math.round(rect.width);
        canvas.height = Math.round(Math.max(rect.height, 220));
      }
      window.dispatchEvent(new Event("resize"));
    }
  };

  // Pantau perubahan class .active pada view tanpa memblokir klik
  const obs = new MutationObserver(() => requestAnimationFrame(syncAfterView));
  obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"] });

  // Rapikan tombol/badge darurat pojok kanan bawah agar tidak menumpuk di header
  const exitBtn = document.getElementById("kingzzExitBtn");
  if (exitBtn) {
    exitBtn.style.top = "auto";
    exitBtn.style.bottom = "12px";
    exitBtn.style.right = "12px";
  }
})();
