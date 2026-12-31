(function () {
  "use strict";

  var canvas = document.getElementById("gameCanvas");
  var ctx = canvas.getContext("2d");

  var turnVal = document.getElementById("turnVal");
  var winsVal = document.getElementById("winsVal");
  var statusText = document.getElementById("statusText");
  var endTurnBtn = document.getElementById("endTurnBtn");
  var newMapBtn = document.getElementById("newMapBtn");
  var muteBtn = document.getElementById("muteBtn");
  var rollBanner = document.getElementById("rollBanner");
  var factionsRow = document.getElementById("factionsRow");
  var resultOverlay = document.getElementById("resultOverlay");
  var resEyebrow = document.getElementById("resEyebrow");
  var resTitle = document.getElementById("resTitle");
  var resSub = document.getElementById("resSub");
  var playAgainBtn = document.getElementById("playAgainBtn");

  var THUMB_MODE = window.location.search.indexOf("thumb=1") !== -1;

  var FACTIONS = [
    { id: 0, name: "YOU", fill: "#0e7490", bright: "#22d3ee", border: "#67e8f9" },
    { id: 1, name: "CRIMSON", fill: "#9f1239", bright: "#fb7185", border: "#fda4af" },
    { id: 2, name: "SOLAR", fill: "#92400e", bright: "#f59e0b", border: "#fcd34d" },
    { id: 3, name: "VIOLET", fill: "#5b21b6", bright: "#a78bfa", border: "#ddd6fe" }
  ];

  var WINS_KEY = "hex_conquest_wins_v1";
  var wins = 0;
  try {
    wins = parseInt(window.localStorage.getItem(WINS_KEY) || "0", 10) || 0;
  } catch (e) { wins = 0; }
  winsVal.textContent = String(wins);

  /* Audio */
  var audioCtx = null;
  var muted = false;
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (!audioCtx) return;
    if (audioCtx.state === "suspended") audioCtx.resume().catch(function () {});
    var t = audioCtx.currentTime;
    var o = audioCtx.createOscillator();
    var g = audioCtx.createGain();
    o.type = type || "triangle";
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol || 0.1, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(audioCtx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  muteBtn.addEventListener("click", function () {
    muted = !muted;
    muteBtn.textContent = muted ? "SFX OFF" : "SFX ON";
  });

  /* Hex grid (axial coordinates q, r) */
  var DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  var hexes = [];
  var hexMap = {};
  var selected = null;
  var hovered = null;
  var activeFaction = 0;
  var turnNum = 1;
  var gameOver = false;
  var flashHex = null;
  var flashTimer = 0;
  var bannerTimer = 0;
  var gamesStarted = 0;
  var aiTimerId = null;

  var viewW = 1280;
  var viewH = 600;
  var hexSize = 42;
  var centerX = 640;
  var centerY = 300;

  function hexKey(q, r) { return q + "," + r; }

  function axialToPixel(q, r) {
    var x = hexSize * (Math.sqrt(3) * q + (Math.sqrt(3) / 2) * r);
    var y = hexSize * (1.5 * r);
    return { x: centerX + x, y: centerY + y };
  }

  function resize() {
    var rect = canvas.parentElement.getBoundingClientRect();
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = Math.max(200, rect.width);
    viewH = Math.max(200, rect.height);
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hexSize = Math.min(viewW / 14.5, viewH / 10.2);
    centerX = viewW * 0.5;
    centerY = viewH * 0.5;
  }
  window.addEventListener("resize", resize);
  resize();

  function neighbors(h) {
    var out = [];
    for (var i = 0; i < 6; i++) {
      var nb = hexMap[hexKey(h.q + DIRS[i][0], h.r + DIRS[i][1])];
      if (nb) out.push(nb);
    }
    return out;
  }

  function largestCluster(ownerId) {
    var seen = {};
    var best = 0;
    for (var i = 0; i < hexes.length; i++) {
      var h = hexes[i];
      if (h.owner !== ownerId || seen[h.key]) continue;
      var q = [h];
      seen[h.key] = true;
      var sz = 0;
      while (q.length) {
        var cur = q.shift();
        sz += 1;
        var nbs = neighbors(cur);
        for (var j = 0; j < nbs.length; j++) {
          if (nbs[j].owner === ownerId && !seen[nbs[j].key]) {
            seen[nbs[j].key] = true;
            q.push(nbs[j]);
          }
        }
      }
      if (sz > best) best = sz;
    }
    return best;
  }

  function buildMap() {
    if (aiTimerId) { clearTimeout(aiTimerId); aiTimerId = null; }
    hexes = [];
    hexMap = {};
    selected = null;
    activeFaction = 0;
    turnNum = 1;
    gameOver = false;
    resultOverlay.classList.add("hidden");
    rollBanner.classList.add("hidden");

    /* Generate connected organic 28-hex island inside radius 3 */
    var candidates = [];
    for (var q = -3; q <= 3; q++) {
      for (var r = -3; r <= 3; r++) {
        var s = -q - r;
        if (Math.abs(s) <= 3 && Math.abs(q + r * 0.5) <= 3.1) {
          candidates.push({ q: q, r: r });
        }
      }
    }
    /* Keep 28 hexes via BFS growth from center for guaranteed connectivity */
    var pool = {};
    for (var c = 0; c < candidates.length; c++) pool[hexKey(candidates[c].q, candidates[c].r)] = candidates[c];
    var chosen = [{ q: 0, r: 0 }];
    var chosenSet = { "0,0": true };
    while (chosen.length < 28) {
      var base = chosen[Math.floor(Math.random() * chosen.length)];
      var d = DIRS[Math.floor(Math.random() * 6)];
      var k = hexKey(base.q + d[0], base.r + d[1]);
      if (pool[k] && !chosenSet[k]) {
        chosenSet[k] = true;
        chosen.push(pool[k]);
      }
    }

    /* Distribute 7 hexes per faction evenly */
    var owners = [];
    for (var f = 0; f < 4; f++) {
      for (var m = 0; m < 7; m++) owners.push(f);
    }
    for (var sh = owners.length - 1; sh > 0; sh--) {
      var ri = Math.floor(Math.random() * (sh + 1));
      var tmp = owners[sh]; owners[sh] = owners[ri]; owners[ri] = tmp;
    }

    for (var i = 0; i < chosen.length; i++) {
      var h = {
        q: chosen[i].q,
        r: chosen[i].r,
        key: hexKey(chosen[i].q, chosen[i].r),
        owner: owners[i],
        dice: 2 + Math.floor(Math.random() * 3)
      };
      hexes.push(h);
      hexMap[h.key] = h;
    }

    gamesStarted += 1;
    updateUI();
  }

  function rollDice(n) {
    var total = 0;
    for (var i = 0; i < n; i++) total += 1 + Math.floor(Math.random() * 6);
    return total;
  }

  function showBanner(msg) {
    rollBanner.textContent = msg;
    rollBanner.classList.remove("hidden");
    bannerTimer = 2.2;
  }

  function attack(from, to) {
    if (from.owner === to.owner || from.dice < 2) return false;
    var atkRoll = rollDice(from.dice);
    var defRoll = rollDice(to.dice);
    var won = atkRoll > defRoll;

    showBanner(
      FACTIONS[from.owner].name + " (" + atkRoll + ") vs " +
      FACTIONS[to.owner].name + " (" + defRoll + ") — " + (won ? "CAPTURED!" : "HELD!")
    );

    flashHex = { hex: to, col: won ? FACTIONS[from.owner].bright : "#ffffff" };
    flashTimer = 0.45;

    if (won) {
      to.owner = from.owner;
      to.dice = from.dice - 1;
      from.dice = 1;
      tone(520, 0.14, "triangle", 0.12, 780);
    } else {
      from.dice = 1;
      tone(210, 0.16, "sawtooth", 0.1, 130);
    }

    checkVictory();
    updateUI();
    return won;
  }

  function reinforce(ownerId) {
    var pool = Math.max(1, largestCluster(ownerId));
    var owned = hexes.filter(function (h) { return h.owner === ownerId && h.dice < 8; });
    while (pool > 0 && owned.length > 0) {
      var pick = owned[Math.floor(Math.random() * owned.length)];
      pick.dice += 1;
      pool -= 1;
      if (pick.dice >= 8) {
        owned = owned.filter(function (h) { return h.dice < 8; });
      }
    }
  }

  function checkVictory() {
    var counts = [0, 0, 0, 0];
    for (var i = 0; i < hexes.length; i++) counts[hexes[i].owner] += 1;

    if (counts[0] === hexes.length) {
      gameOver = true;
      wins += 1;
      try { window.localStorage.setItem(WINS_KEY, String(wins)); } catch (e) {}
      winsVal.textContent = String(wins);
      resEyebrow.textContent = "TOTAL DOMINATION";
      resTitle.textContent = "VICTORY!";
      resSub.textContent = "All 28 territories conquered in " + turnNum + " turns.";
      resultOverlay.classList.remove("hidden");
      tone(523, 0.15, "sine", 0.12, 659);
      setTimeout(function () { tone(659, 0.25, "sine", 0.13, 1046); }, 130);
    } else if (counts[0] === 0) {
      gameOver = true;
      resEyebrow.textContent = "EMPIRE FALLEN";
      resTitle.textContent = "DEFEAT";
      resSub.textContent = "Your last stronghold fell on turn " + turnNum + ".";
      resultOverlay.classList.remove("hidden");
      tone(180, 0.35, "sawtooth", 0.13, 75);
    }
  }

  function updateUI() {
    turnVal.textContent = String(turnNum);
    statusText.textContent = activeFaction === 0 ? "YOUR TURN" : FACTIONS[activeFaction].name + " TURN";
    endTurnBtn.disabled = activeFaction !== 0 || gameOver;

    var counts = [0, 0, 0, 0];
    for (var i = 0; i < hexes.length; i++) counts[hexes[i].owner] += 1;

    while (factionsRow.firstChild) factionsRow.removeChild(factionsRow.firstChild);
    for (var f = 0; f < 4; f++) {
      var badge = document.createElement("div");
      badge.className = "fac-badge";
      var dot = document.createElement("span");
      dot.className = "fac-dot";
      dot.style.background = FACTIONS[f].bright;
      var txt = document.createElement("span");
      txt.textContent = FACTIONS[f].name + ": " + counts[f];
      badge.appendChild(dot);
      badge.appendChild(txt);
      factionsRow.appendChild(badge);
    }
  }

  function runAiTurn() {
    if (gameOver) return;
    var owned = hexes.filter(function (h) { return h.owner === activeFaction; });
    if (owned.length === 0) {
      advanceTurn();
      return;
    }

    /* Pick best attack (where AI has >= defender dice or max 8) */
    var bestMove = null;
    var bestAdv = -1;
    for (var i = 0; i < owned.length; i++) {
      var src = owned[i];
      if (src.dice < 2) continue;
      var nbs = neighbors(src);
      for (var j = 0; j < nbs.length; j++) {
        var dst = nbs[j];
        if (dst.owner === activeFaction) continue;
        var adv = src.dice - dst.dice + (src.dice === 8 ? 1 : 0);
        if (adv >= 0 && adv > bestAdv) {
          bestAdv = adv;
          bestMove = { from: src, to: dst };
        }
      }
    }

    if (bestMove) {
      attack(bestMove.from, bestMove.to);
      aiTimerId = setTimeout(runAiTurn, 260);
    } else {
      reinforce(activeFaction);
      advanceTurn();
    }
  }

  function advanceTurn() {
    if (gameOver) return;
    selected = null;
    activeFaction = (activeFaction + 1) % 4;
    if (activeFaction === 0) {
      turnNum += 1;
      updateUI();
    } else {
      updateUI();
      aiTimerId = setTimeout(runAiTurn, 220);
    }
  }

  endTurnBtn.addEventListener("click", function () {
    if (activeFaction !== 0 || gameOver) return;
    reinforce(0);
    tone(440, 0.12, "sine", 0.1, 620);
    advanceTurn();
  });

  newMapBtn.addEventListener("click", function () {
    if (gamesStarted > 1 && gamesStarted % 2 === 0 && window.PlayDeskAds) {
      window.PlayDeskAds.request("interstitial", "new_map", buildMap);
    } else {
      buildMap();
    }
  });
  playAgainBtn.addEventListener("click", function () {
    if (window.PlayDeskAds) {
      window.PlayDeskAds.request("interstitial", "campaign_next", buildMap);
    } else {
      buildMap();
    }
  });

  window.addEventListener("keydown", function (e) {
    if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      if (gameOver) buildMap();
      else if (activeFaction === 0) endTurnBtn.click();
    }
  });

  /* Hit-testing hexes */
  function findHexAt(mx, my) {
    var best = null;
    var bestD = hexSize * 0.92;
    for (var i = 0; i < hexes.length; i++) {
      var pt = axialToPixel(hexes[i].q, hexes[i].r);
      var d = Math.hypot(mx - pt.x, my - pt.y);
      if (d < bestD) { bestD = d; best = hexes[i]; }
    }
    return best;
  }

  canvas.addEventListener("pointermove", function (e) {
    var rect = canvas.getBoundingClientRect();
    hovered = findHexAt(e.clientX - rect.left, e.clientY - rect.top);
  });

  canvas.addEventListener("pointerdown", function (e) {
    if (activeFaction !== 0 || gameOver) return;
    var rect = canvas.getBoundingClientRect();
    var h = findHexAt(e.clientX - rect.left, e.clientY - rect.top);
    if (!h) { selected = null; return; }

    if (h.owner === 0) {
      if (h.dice >= 2) {
        selected = selected === h ? null : h;
        tone(380, 0.06, "sine", 0.08, 480);
      }
      return;
    }

    if (selected && neighbors(selected).indexOf(h) !== -1) {
      var won = attack(selected, h);
      selected = won && h.dice >= 2 ? h : null;
    }
  });

  /* Render */
  function drawHexPoly(cx, cy, rad) {
    ctx.beginPath();
    for (var i = 0; i < 6; i++) {
      var ang = (Math.PI / 180) * (60 * i - 30);
      var px = cx + rad * Math.cos(ang);
      var py = cy + rad * Math.sin(ang);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function render() {
    ctx.clearRect(0, 0, viewW, viewH);

    var validTargets = {};
    if (selected) {
      var nbs = neighbors(selected);
      for (var n = 0; n < nbs.length; n++) {
        if (nbs[n].owner !== 0) validTargets[nbs[n].key] = true;
      }
    }

    for (var i = 0; i < hexes.length; i++) {
      var h = hexes[i];
      var pt = axialToPixel(h.q, h.r);
      var fac = FACTIONS[h.owner];
      var isSel = selected === h;
      var isTarget = !!validTargets[h.key];
      var isHov = hovered === h;

      drawHexPoly(pt.x, pt.y, hexSize * 0.93);
      ctx.fillStyle = isSel ? fac.bright : fac.fill;
      ctx.fill();

      ctx.strokeStyle = isSel ? "#ffffff" : isTarget ? "#fde047" : isHov ? fac.border : "rgba(255,255,255,0.22)";
      ctx.lineWidth = isSel || isTarget ? 3.5 : 2;
      ctx.stroke();

      if (flashHex && flashHex.hex === h && flashTimer > 0) {
        ctx.fillStyle = "rgba(255,255,255," + (flashTimer * 1.1) + ")";
        ctx.fill();
      }

      /* Dice pips badge */
      ctx.fillStyle = "rgba(7, 13, 25, 0.72)";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, hexSize * 0.36, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = "900 " + Math.max(13, Math.floor(hexSize * 0.44)) + "px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(h.dice), pt.x, pt.y + 1);
    }

    /* Draw attack arrow if selected */
    if (selected) {
      var sp = axialToPixel(selected.q, selected.r);
      var nbs2 = neighbors(selected);
      for (var k = 0; k < nbs2.length; k++) {
        if (nbs2[k].owner === 0) continue;
        var tp = axialToPixel(nbs2[k].q, nbs2[k].r);
        ctx.strokeStyle = "rgba(253, 224, 71, 0.75)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y);
        ctx.lineTo(tp.x, tp.y);
        ctx.stroke();
      }
    }
  }

  var last = performance.now();
  function loop(now) {
    var dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (flashTimer > 0) flashTimer = Math.max(0, flashTimer - dt);
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) rollBanner.classList.add("hidden");
    }
    render();
    requestAnimationFrame(loop);
  }

  buildMap();
  if (THUMB_MODE) {
    /* Pick a strong player hex with adjacent enemy for action preview */
    for (var i = 0; i < hexes.length; i++) {
      if (hexes[i].owner === 0) {
        hexes[i].dice = 7;
        var nbs = neighbors(hexes[i]);
        for (var j = 0; j < nbs.length; j++) {
          if (nbs[j].owner !== 0) { selected = hexes[i]; break; }
        }
        if (selected) break;
      }
    }
    turnNum = 5;
    wins = 3;
    winsVal.textContent = "3";
    updateUI();
    showBanner("YOU (28) vs CRIMSON (19) — CAPTURED!");
    requestAnimationFrame(loop);
  } else {
    requestAnimationFrame(loop);
  }
})();
