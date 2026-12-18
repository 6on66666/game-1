const screens = {
  home: document.querySelector("#home-screen"),
  join: document.querySelector("#join-screen"),
  lobby: document.querySelector("#lobby-screen"),
  race: document.querySelector("#race-screen"),
};

const connectionDot = document.querySelector("#connection-dot");
const connectionLabel = document.querySelector("#connection-label");
const createName = document.querySelector("#create-name");
const joinName = document.querySelector("#join-name");
const roomCodeInput = document.querySelector("#room-code");
const homeError = document.querySelector("#home-error");
const joinError = document.querySelector("#join-error");
const lobbyError = document.querySelector("#lobby-error");
const createButton = document.querySelector("#create-room");
const joinButton = document.querySelector("#join-room");
const lobbyCode = document.querySelector("#lobby-code");
const playerCount = document.querySelector("#player-count");
const playerList = document.querySelector("#player-list");
const lobbyStatus = document.querySelector("#lobby-status");
const raceCanvas = document.querySelector("#race-canvas");
const raceContext = raceCanvas.getContext("2d");
const raceOverlay = document.querySelector("#race-overlay");
const raceOverlayTitle = document.querySelector("#race-overlay-title");
const raceOverlayDescription = document.querySelector("#race-overlay-description");
const raceResult = document.querySelector("#race-result");
const raceStartButton = document.querySelector("#start-race");
const raceHomeButton = document.querySelector("#race-home");
const roomStartRaceButton = document.querySelector("#start-room-race");
const raceModeLabel = document.querySelector("#race-mode-label");
const raceTitle = document.querySelector("#race-title");
const raceExitButton = document.querySelector("#exit-race");
const raceNetworkStatus = document.querySelector("#race-network-status");
const raceTimeDisplay = document.querySelector("#race-time");
const raceSpeedDisplay = document.querySelector("#race-speed");
const raceSurfaceDisplay = document.querySelector("#race-surface");
const raceProgressFill = document.querySelector("#race-progress-fill");

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const track = {
  width: 960,
  height: 560,
  centerX: 480,
  centerY: 280,
  outerRadiusX: 410,
  outerRadiusY: 235,
  innerRadiusX: 226,
  innerRadiusY: 108,
  laneRadiusX: 318,
  laneRadiusY: 171,
};
const supabaseConfig = window.GRIDLINE_CONFIG || {};
const hasConfig =
  typeof supabaseConfig.supabaseUrl === "string" &&
  supabaseConfig.supabaseUrl.startsWith("https://") &&
  typeof supabaseConfig.supabasePublishableKey === "string" &&
  supabaseConfig.supabasePublishableKey.length > 0;
const hasSupabaseLibrary =
  window.supabase && typeof window.supabase.createClient === "function";
const supabaseClient =
  hasConfig && hasSupabaseLibrary
    ? window.supabase.createClient(
        supabaseConfig.supabaseUrl,
        supabaseConfig.supabasePublishableKey
      )
    : null;
const setupMessage = hasConfig
  ? "Could not load the Supabase client. Check your internet connection and reload."
  : "Create a Supabase project, then add its Project URL and publishable key to config.js.";

let activeRoomCode = null;
let currentChannel = null;
let activeDriverName = "Racer";
let raceReturnToLobby = false;
let sharedStartAt = 0;
let lastRaceStateAt = 0;
let raceStateSending = false;
let raceSyncWarningShown = false;
const remoteCars = new Map();
const playerId =
  window.crypto && typeof window.crypto.randomUUID === "function"
    ? window.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const controls = {
  accelerate: false,
  brake: false,
  left: false,
  right: false,
};
const car = {
  x: track.centerX,
  y: track.centerY - track.laneRadiusY,
  heading: 0,
  speed: 0,
};
let racePhase = "idle";
let raceProgress = 0;
let nextCheckpoint = 0;
let lastTrackAngle = -Math.PI / 2;
let raceStartedAt = 0;
let raceElapsed = 0;
let lastFrameAt = 0;
let animationFrame = 0;

function showScreen(name) {
  Object.entries(screens).forEach(([screenName, element]) => {
    element.hidden = screenName !== name;
  });
}

function showMessage(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

function getName(input) {
  const name = input.value.trim().slice(0, 16);
  return name || "Racer";
}

function setBusy(button, busy, label) {
  button.disabled = busy;
  if (label) {
    button.querySelector("span").textContent = label;
  }
}

function setConnectionStatus(status) {
  connectionDot.classList.toggle("is-online", status === "Ready" || status === "Online");
  connectionLabel.textContent = status;
}

function makeRoomCode() {
  const randomBytes = new Uint8Array(6);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(randomBytes);
    return Array.from(randomBytes, (byte) => codeAlphabet[byte % codeAlphabet.length]).join("");
  }
  return Array.from({ length: 6 }, () =>
    codeAlphabet[Math.floor(Math.random() * codeAlphabet.length)]
  ).join("");
}

function readPlayers(channel) {
  return Object.values(channel.presenceState())
    .flat()
    .filter((presence) => typeof presence.name === "string")
    .map((presence) => ({
      id: presence.playerId,
      name: presence.name,
      role: presence.role,
    }));
}

function renderPlayers(players) {
  playerCount.textContent = String(players.length);
  playerList.replaceChildren();

  players.forEach((player) => {
    const item = document.createElement("li");
    item.className = "player-item";

    const marker = document.createElement("span");
    marker.className = "player-marker";
    marker.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.textContent = player.name;

    if (player.role === "host") {
      const hostLabel = document.createElement("span");
      hostLabel.className = "host-label";
      hostLabel.textContent = "HOST";
      item.append(marker, name, hostLabel);
    } else {
      item.append(marker, name);
    }

    playerList.append(item);
  });

  lobbyStatus.textContent =
    players.length > 1
      ? `${players.length} drivers are on the grid. Waiting for the race to start…`
      : "Waiting for your friends to join…";
}

function receiveRaceState(payload) {
  if (
    !payload ||
    typeof payload.playerId !== "string" ||
    payload.playerId === playerId
  ) {
    return;
  }

  if (payload.active === false) {
    remoteCars.delete(payload.playerId);
  } else if (
    Number.isFinite(payload.x) &&
    Number.isFinite(payload.y) &&
    Number.isFinite(payload.heading) &&
    typeof payload.name === "string"
  ) {
    remoteCars.set(payload.playerId, {
      x: Math.max(0, Math.min(track.width, payload.x)),
      y: Math.max(0, Math.min(track.height, payload.y)),
      heading: payload.heading,
      speed: Number.isFinite(payload.speed) ? payload.speed : 0,
      name: payload.name.slice(0, 16),
    });
  }

  if (!screens.race.hidden) {
    drawRaceScene();
  }
}

function showRaceSyncWarning() {
  if (raceSyncWarningShown) {
    return;
  }
  raceSyncWarningShown = true;
  raceNetworkStatus.textContent = "Connection to other drivers was interrupted.";
  raceNetworkStatus.hidden = false;
}

function broadcastRaceState(active) {
  if (!activeRoomCode || !currentChannel) {
    return;
  }

  const message = currentChannel.send({
    type: "broadcast",
    event: "race-state",
    payload: {
      playerId,
      name: activeDriverName,
      active,
      x: car.x,
      y: car.y,
      heading: car.heading,
      speed: car.speed,
    },
  });
  message.then((status) => {
    if (status !== "ok") {
      showRaceSyncWarning();
    }
  }).catch(() => {
    showRaceSyncWarning();
  });
}

function openLobby(roomCode, players, channel, name) {
  activeRoomCode = roomCode;
  currentChannel = channel;
  activeDriverName = name;
  lobbyCode.textContent = roomCode;
  renderPlayers(players);
  showMessage(lobbyError, "");
  setConnectionStatus("Online");
  showScreen("lobby");
  const url = new URL(window.location.href);
  url.searchParams.delete("room");
  window.history.replaceState({}, "", url);
}

function removeChannel(channel) {
  if (supabaseClient && channel) {
    void supabaseClient.removeChannel(channel);
  }
}

function subscribeToRoom(roomCode, name, role) {
  return new Promise((resolve, reject) => {
    if (!supabaseClient) {
      reject(new Error(setupMessage));
      return;
    }

    const channel = supabaseClient.channel(`gridline:${roomCode}`, {
      config: {
        private: false,
        broadcast: {
          self: false,
        },
        presence: {
          key: playerId,
        },
      },
    });
    channel.on("broadcast", { event: "race-start" }, (message) => {
      const startAt = Number(message && message.payload && message.payload.startAt);
      if (Number.isFinite(startAt)) {
        beginRace(startAt, true);
      }
    });
    channel.on("broadcast", { event: "race-state" }, (message) => {
      receiveRaceState(message && message.payload);
    });
    let subscribed = false;
    let initialSyncReceived = false;
    let trackingStarted = false;
    let settled = false;

    const timeout = window.setTimeout(() => {
      fail(new Error("The realtime service did not respond. Check your Supabase settings."));
    }, 12000);

    function finish() {
      settled = true;
      window.clearTimeout(timeout);
    }

    function fail(error, code) {
      if (settled) {
        return;
      }
      finish();
      removeChannel(channel);
      const failure = new Error(error.message);
      failure.code = code;
      reject(failure);
    }

    async function tryTrack() {
      if (!subscribed || !initialSyncReceived || trackingStarted || settled) {
        return;
      }

      const players = readPlayers(channel);
      if (role === "host" && players.length > 0) {
        fail(new Error("That room code is already in use."), "ROOM_TAKEN");
        return;
      }
      if (role !== "host" && players.length === 0) {
        fail(new Error("That room code was not found. Check it and try again."), "ROOM_NOT_FOUND");
        return;
      }

      trackingStarted = true;
      try {
        const status = await channel.track({
          playerId,
          name,
          role,
          joinedAt: new Date().toISOString(),
        });
        if (status !== "ok") {
          fail(new Error("Could not join the room. Please try again."));
          return;
        }
        finish();
        resolve({ roomCode, players: readPlayers(channel), channel, name });
      } catch {
        fail(new Error("Could not connect to the room. Please try again."));
      }
    }

    channel.on("presence", { event: "sync" }, () => {
      initialSyncReceived = true;
      const onlineIds = new Set(
        readPlayers(channel).map((player) => player.id).filter(Boolean)
      );
      for (const id of remoteCars.keys()) {
        if (!onlineIds.has(id)) {
          remoteCars.delete(id);
        }
      }
      if (currentChannel === channel && activeRoomCode === roomCode) {
        renderPlayers(readPlayers(channel));
      }
      void tryTrack();
    });

    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        subscribed = true;
        setConnectionStatus("Online");
        void tryTrack();
        return;
      }

      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setConnectionStatus("Unavailable");
        if (!settled) {
          fail(new Error("Could not connect to Supabase Realtime. Check your project settings."));
        } else if (currentChannel === channel) {
          lobbyStatus.textContent = "Connection lost. Reopen the room to reconnect.";
        }
      }
    });
  });
}

async function createRoom() {
  showMessage(homeError, "");
  if (!supabaseClient) {
    showMessage(homeError, setupMessage);
    return;
  }

  setBusy(createButton, true, "Creating room…");
  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const roomCode = makeRoomCode();
      try {
        const result = await subscribeToRoom(roomCode, getName(createName), "host");
        openLobby(result.roomCode, result.players, result.channel, result.name);
        return;
      } catch (error) {
        if (error.code !== "ROOM_TAKEN") {
          throw error;
        }
      }
    }
    showMessage(homeError, "Could not find an available room code. Please try again.");
  } catch (error) {
    showMessage(homeError, error.message);
    setConnectionStatus("Unavailable");
  } finally {
    setBusy(createButton, false, "Create a room");
  }
}

async function joinRoom(roomCode, name) {
  showMessage(joinError, "");
  if (!supabaseClient) {
    showMessage(joinError, setupMessage);
    return;
  }

  setBusy(joinButton, true, "Joining room…");
  try {
    const result = await subscribeToRoom(roomCode, name, "guest");
    openLobby(result.roomCode, result.players, result.channel, result.name);
  } catch (error) {
    showMessage(joinError, error.message);
    setConnectionStatus(error.code === "ROOM_NOT_FOUND" ? "Ready" : "Unavailable");
  } finally {
    setBusy(joinButton, false, "Join the room");
  }
}

function drawEllipse(context, radiusX, radiusY) {
  context.beginPath();
  context.ellipse(
    track.centerX,
    track.centerY,
    radiusX,
    radiusY,
    0,
    0,
    Math.PI * 2
  );
}

function drawCurb(radiusX, radiusY, width) {
  drawEllipse(raceContext, radiusX, radiusY);
  raceContext.lineWidth = width;
  raceContext.setLineDash([18, 14]);
  raceContext.lineDashOffset = 0;
  raceContext.strokeStyle = "#d5534d";
  raceContext.stroke();
  raceContext.lineDashOffset = 16;
  raceContext.strokeStyle = "#f1eee1";
  raceContext.stroke();
  raceContext.setLineDash([]);
}

function drawTrack() {
  raceContext.fillStyle = "#24412e";
  raceContext.fillRect(0, 0, track.width, track.height);

  drawEllipse(raceContext, track.outerRadiusX, track.outerRadiusY);
  raceContext.fillStyle = "#343a3b";
  raceContext.fill();

  drawEllipse(raceContext, track.innerRadiusX, track.innerRadiusY);
  raceContext.fillStyle = "#304b36";
  raceContext.fill();

  drawCurb(track.outerRadiusX - 1, track.outerRadiusY - 1, 13);
  drawCurb(track.innerRadiusX + 1, track.innerRadiusY + 1, 11);

  drawEllipse(raceContext, track.laneRadiusX, track.laneRadiusY);
  raceContext.lineWidth = 2;
  raceContext.strokeStyle = "rgba(235, 239, 226, 0.38)";
  raceContext.setLineDash([12, 17]);
  raceContext.stroke();
  raceContext.setLineDash([]);

  raceContext.fillStyle = "rgba(220, 230, 207, 0.48)";
  raceContext.font = '500 16px "DM Mono", monospace';
  raceContext.textAlign = "center";
  raceContext.fillText("GRIDLINE", track.centerX, track.centerY - 5);
  raceContext.fillStyle = "rgba(220, 230, 207, 0.34)";
  raceContext.font = '10px "DM Mono", monospace';
  raceContext.fillText("ONE LAP CIRCUIT", track.centerX, track.centerY + 15);

  [0, Math.PI / 2, Math.PI].forEach((angle, index) => {
    const x = track.centerX + Math.cos(angle) * track.laneRadiusX;
    const y = track.centerY + Math.sin(angle) * track.laneRadiusY;
    raceContext.beginPath();
    raceContext.arc(x, y, 5, 0, Math.PI * 2);
    raceContext.fillStyle = index < nextCheckpoint ? "#c6f36b" : "#f1eee1";
    raceContext.fill();
  });

  const tileSize = 8;
  const tileRows = Math.floor(
    (track.outerRadiusY - track.innerRadiusY) / tileSize
  );
  const startY = track.centerY - track.outerRadiusY + 4;
  for (let row = 0; row < tileRows; row += 1) {
    for (let column = 0; column < 2; column += 1) {
      raceContext.fillStyle = (row + column) % 2 === 0 ? "#f4f2e8" : "#111512";
      raceContext.fillRect(
        track.centerX - tileSize + column * tileSize,
        startY + row * tileSize,
        tileSize,
        tileSize
      );
    }
  }
}

function drawCar(vehicle, color, label) {
  raceContext.save();
  raceContext.translate(vehicle.x, vehicle.y);
  raceContext.rotate(vehicle.heading);

  raceContext.fillStyle = "rgba(0, 0, 0, 0.35)";
  raceContext.fillRect(-18, -7, 38, 18);

  raceContext.fillStyle = "#111311";
  raceContext.fillRect(-12, -11, 9, 4);
  raceContext.fillRect(7, -11, 9, 4);
  raceContext.fillRect(-12, 7, 9, 4);
  raceContext.fillRect(7, 7, 9, 4);

  raceContext.beginPath();
  raceContext.moveTo(-17, -8);
  raceContext.lineTo(10, -8);
  raceContext.lineTo(17, -4);
  raceContext.lineTo(17, 4);
  raceContext.lineTo(10, 8);
  raceContext.lineTo(-17, 8);
  raceContext.closePath();
  raceContext.fillStyle = color;
  raceContext.fill();

  raceContext.fillStyle = "#34423b";
  raceContext.fillRect(-3, -6, 10, 12);
  raceContext.fillStyle = "#f4f2e8";
  raceContext.fillRect(12, -5, 3, 3);
  raceContext.fillRect(12, 2, 3, 3);
  raceContext.fillStyle = "#202722";
  raceContext.font = 'bold 7px "DM Mono", monospace';
  raceContext.textAlign = "center";
  raceContext.fillText("01", -10, 2.5);

  raceContext.restore();

  raceContext.font = '10px "DM Mono", monospace';
  raceContext.textAlign = "center";
  raceContext.lineWidth = 3;
  raceContext.strokeStyle = "rgba(12, 16, 13, 0.9)";
  raceContext.strokeText(label, vehicle.x, vehicle.y - 17);
  raceContext.fillStyle = "#f2f4ee";
  raceContext.fillText(label, vehicle.x, vehicle.y - 17);
}

function drawRaceScene() {
  if (!raceContext) {
    return;
  }
  raceContext.clearRect(0, 0, track.width, track.height);
  drawTrack();
  const carColors = ["#ff887e", "#76cfff", "#ffd36f", "#c5a5ff"];
  let colorIndex = 0;
  remoteCars.forEach((remoteCar, id) => {
    if (id !== playerId) {
      drawCar(remoteCar, carColors[colorIndex % carColors.length], remoteCar.name);
      colorIndex += 1;
    }
  });
  drawCar(car, "#c6f36b", "YOU");
}

function resizeRaceCanvas() {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  raceCanvas.width = track.width * pixelRatio;
  raceCanvas.height = track.height * pixelRatio;
  raceContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  drawRaceScene();
}

function updateRaceHud(onTrack) {
  raceTimeDisplay.textContent = (raceElapsed / 1000).toFixed(2);
  raceSpeedDisplay.textContent = String(Math.round(Math.abs(car.speed) * 0.55));
  raceSurfaceDisplay.textContent =
    racePhase === "running"
      ? onTrack
        ? "ON TRACK"
        : "OFF TRACK"
      : racePhase === "finished"
        ? "FINISHED"
        : "READY";
  raceSurfaceDisplay.classList.toggle("is-off-road", racePhase === "running" && !onTrack);
  const progress = Math.max(0, Math.min(1, raceProgress / (Math.PI * 2)));
  raceProgressFill.style.width = `${progress * 100}%`;
}

function isOnTrack(x, y) {
  const offsetX = x - track.centerX;
  const offsetY = y - track.centerY;
  const outer =
    (offsetX * offsetX) / (track.outerRadiusX * track.outerRadiusX) +
    (offsetY * offsetY) / (track.outerRadiusY * track.outerRadiusY);
  const inner =
    (offsetX * offsetX) / (track.innerRadiusX * track.innerRadiusX) +
    (offsetY * offsetY) / (track.innerRadiusY * track.innerRadiusY);
  return outer <= 1 && inner >= 1;
}

function getTrackAngle() {
  return Math.atan2(
    (car.y - track.centerY) / track.laneRadiusY,
    (car.x - track.centerX) / track.laneRadiusX
  );
}

function shortestAngleDelta(current, previous) {
  let delta = current - previous;
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  } else if (delta < -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta;
}

function finishRace() {
  racePhase = "finished";
  raceResult.textContent = `${(raceElapsed / 1000).toFixed(2)} seconds`;
  raceResult.hidden = false;
  raceOverlayTitle.textContent = "Lap complete!";
  raceOverlayDescription.textContent = "Nice driving. Your one-lap time is:";
  raceStartButton.hidden = false;
  raceStartButton.querySelector("span").textContent = "Race again";
  raceHomeButton.hidden = false;
  raceHomeButton.querySelector("span").textContent =
    raceReturnToLobby ? "Back to lobby" : "Back to home";
  raceOverlay.hidden = false;
  if (raceReturnToLobby) {
    broadcastRaceState(true);
  }
}

function updateCar(deltaTime) {
  if (controls.accelerate) {
    car.speed += 310 * deltaTime;
  }
  if (controls.brake) {
    if (car.speed > 0) {
      car.speed = Math.max(0, car.speed - 520 * deltaTime);
    } else {
      car.speed = Math.max(-85, car.speed - 180 * deltaTime);
    }
  }
  if (!controls.accelerate && !controls.brake) {
    car.speed *= Math.exp(-1.25 * deltaTime);
  }
  car.speed = Math.max(-85, Math.min(270, car.speed));

  const steering = Number(controls.right) - Number(controls.left);
  if (steering !== 0 && Math.abs(car.speed) > 2) {
    const speedFactor = 0.3 + 0.7 * Math.min(Math.abs(car.speed) / 220, 1);
    car.heading += steering * 2.4 * speedFactor * Math.sign(car.speed) * deltaTime;
  }

  car.x += Math.cos(car.heading) * car.speed * deltaTime;
  car.y += Math.sin(car.heading) * car.speed * deltaTime;
  car.x = Math.max(12, Math.min(track.width - 12, car.x));
  car.y = Math.max(12, Math.min(track.height - 12, car.y));

  const onTrack = isOnTrack(car.x, car.y);
  if (!onTrack) {
    car.speed *= Math.exp(-2.2 * deltaTime);
  }

  const angle = getTrackAngle();
  const previousProgress = raceProgress;
  if (onTrack) {
    raceProgress += shortestAngleDelta(angle, lastTrackAngle);
    while (
      nextCheckpoint < 3 &&
      raceProgress >= ((nextCheckpoint + 1) * Math.PI) / 2
    ) {
      nextCheckpoint += 1;
    }
    while (
      nextCheckpoint > 0 &&
      raceProgress < (nextCheckpoint * Math.PI) / 2
    ) {
      nextCheckpoint -= 1;
    }
  }
  lastTrackAngle = angle;

  raceElapsed = performance.now() - raceStartedAt;
  if (
    nextCheckpoint === 3 &&
    previousProgress < Math.PI * 2 &&
    raceProgress >= Math.PI * 2
  ) {
    finishRace();
  }

  return onTrack;
}

function raceLoop(now) {
  const deltaTime = Math.min((now - lastFrameAt) / 1000, 0.05);
  lastFrameAt = now;
  let onTrack = isOnTrack(car.x, car.y);

  if (racePhase === "countdown") {
    const remaining = sharedStartAt - Date.now();
    if (remaining <= 0) {
      racePhase = "running";
      raceStartedAt = now - Math.max(0, -remaining);
      raceOverlay.hidden = true;
    } else {
      raceOverlayTitle.textContent = String(Math.max(1, Math.ceil(remaining / 1000)));
    }
  }

  if (racePhase === "running") {
    onTrack = updateCar(deltaTime);
    if (raceReturnToLobby && now - lastRaceStateAt >= 120) {
      lastRaceStateAt = now;
      broadcastRaceState(true);
    }
  }

  drawRaceScene();
  updateRaceHud(onTrack);

  if (racePhase === "countdown" || racePhase === "running") {
    animationFrame = window.requestAnimationFrame(raceLoop);
  } else {
    animationFrame = 0;
  }
}

function resetRace() {
  car.x = track.centerX;
  car.y = track.centerY - track.laneRadiusY;
  car.heading = 0;
  car.speed = 0;
  racePhase = "ready";
  raceProgress = 0;
  nextCheckpoint = 0;
  lastTrackAngle = -Math.PI / 2;
  raceElapsed = 0;
  raceStartedAt = 0;
  raceOverlayTitle.textContent = "Ready, driver?";
  raceOverlayDescription.textContent =
    "Complete one lap around the track. Stay on the road and beat the clock.";
  raceResult.hidden = true;
  raceStartButton.hidden = false;
  raceStartButton.querySelector("span").textContent = "Start race";
  raceHomeButton.hidden = true;
  raceOverlay.hidden = false;
  Object.keys(controls).forEach((control) => {
    controls[control] = false;
  });
  updateRaceHud(true);
  drawRaceScene();
}

function startSoloRace() {
  raceReturnToLobby = false;
  showScreen("race");
  resizeRaceCanvas();
  resetRace();
  raceModeLabel.innerHTML = '<span class="eyebrow-line"></span> SOLO TIME TRIAL / ONE LAP';
  raceTitle.textContent = "Gridline Circuit";
  raceExitButton.querySelector("span").textContent = "Exit race";
  raceHomeButton.querySelector("span").textContent = "Back to home";
  raceNetworkStatus.hidden = true;
}

function beginRace(startAt, multiplayer) {
  if (animationFrame) {
    window.cancelAnimationFrame(animationFrame);
  }

  raceReturnToLobby = multiplayer;
  remoteCars.clear();
  raceSyncWarningShown = false;
  showScreen("race");
  resizeRaceCanvas();
  resetRace();
  raceModeLabel.innerHTML = multiplayer
    ? '<span class="eyebrow-line"></span> MULTIPLAYER RACE / ONE LAP'
    : '<span class="eyebrow-line"></span> SOLO TIME TRIAL / ONE LAP';
  raceTitle.textContent = multiplayer ? "Room race" : "Gridline Circuit";
  raceExitButton.querySelector("span").textContent =
    multiplayer ? "Back to lobby" : "Exit race";
  raceHomeButton.querySelector("span").textContent =
    multiplayer ? "Back to lobby" : "Back to home";
  raceNetworkStatus.hidden = !multiplayer;
  if (multiplayer) {
    const driverCount = currentChannel ? readPlayers(currentChannel).length : 1;
    raceNetworkStatus.textContent = `LIVE ROOM / ${driverCount} DRIVER${driverCount === 1 ? "" : "S"}`;
  }

  sharedStartAt = startAt;
  const remaining = sharedStartAt - Date.now();
  racePhase = remaining > 0 ? "countdown" : "running";
  raceStartButton.hidden = true;
  raceHomeButton.hidden = true;
  if (racePhase === "countdown") {
    raceOverlay.hidden = false;
    raceOverlayTitle.textContent = String(Math.max(1, Math.ceil(remaining / 1000)));
    raceOverlayDescription.textContent = "Get ready…";
  } else {
    raceOverlay.hidden = true;
  }
  lastFrameAt = performance.now();
  raceStartedAt = racePhase === "running" ? lastFrameAt - Math.max(0, -remaining) : 0;
  lastRaceStateAt = 0;
  animationFrame = window.requestAnimationFrame(raceLoop);
}

async function startRoomRace() {
  if (!activeRoomCode || !currentChannel) {
    showMessage(lobbyError, "Reconnect to the room before starting a race.");
    return;
  }

  showMessage(lobbyError, "");
  setBusy(roomStartRaceButton, true, "Starting race…");
  const startAt = Date.now() + 4000;
  try {
    const status = await currentChannel.send({
      type: "broadcast",
      event: "race-start",
      payload: { startAt },
    });
    if (status !== "ok") {
      showMessage(lobbyError, "The start signal could not be sent. Please try again.");
      return;
    }
    beginRace(startAt, true);
  } catch {
    showMessage(lobbyError, "The start signal could not be sent. Check the room connection.");
  } finally {
    setBusy(roomStartRaceButton, false, "Start race");
  }
}

function startRaceFromOverlay() {
  if (raceReturnToLobby) {
    void startRoomRace();
  } else {
    beginRace(Date.now() + 3000, false);
  }
}

function exitRace() {
  if (animationFrame) {
    window.cancelAnimationFrame(animationFrame);
    animationFrame = 0;
  }
  const returnToLobby = raceReturnToLobby && currentChannel && activeRoomCode;
  if (returnToLobby) {
    broadcastRaceState(false);
  }
  racePhase = "idle";
  Object.keys(controls).forEach((control) => {
    controls[control] = false;
  });
  if (returnToLobby) {
    raceReturnToLobby = false;
    raceNetworkStatus.hidden = true;
    renderPlayers(readPlayers(currentChannel));
    showScreen("lobby");
  } else {
    raceReturnToLobby = false;
    showScreen("home");
  }
}

const keyControls = {
  arrowup: "accelerate",
  w: "accelerate",
  arrowdown: "brake",
  s: "brake",
  arrowleft: "left",
  a: "left",
  arrowright: "right",
  d: "right",
};

window.addEventListener("keydown", (event) => {
  if (screens.race.hidden) {
    return;
  }
  const control = keyControls[event.key.toLowerCase()];
  if (control && (racePhase === "running" || racePhase === "countdown")) {
    event.preventDefault();
    controls[control] = true;
  }
});

window.addEventListener("keyup", (event) => {
  const control = keyControls[event.key.toLowerCase()];
  if (control) {
    controls[control] = false;
  }
});

window.addEventListener("blur", () => {
  Object.keys(controls).forEach((control) => {
    controls[control] = false;
  });
});

document.querySelectorAll("[data-control]").forEach((button) => {
  const control = button.dataset.control;
  const release = () => {
    controls[control] = false;
    button.classList.remove("is-pressed");
  };
  button.addEventListener("pointerdown", (event) => {
    if (racePhase !== "running" && racePhase !== "countdown") {
      return;
    }
    event.preventDefault();
    controls[control] = true;
    button.classList.add("is-pressed");
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener("pointerup", release);
  button.addEventListener("pointercancel", release);
  button.addEventListener("lostpointercapture", release);
});

window.addEventListener("resize", resizeRaceCanvas);

document.querySelector("#create-room").addEventListener("click", createRoom);

document.querySelector("#show-join").addEventListener("click", () => {
  joinName.value = createName.value;
  showMessage(joinError, "");
  showScreen("join");
  roomCodeInput.focus();
});

document.querySelector("#play-solo").addEventListener("click", startSoloRace);
document.querySelector("#exit-race").addEventListener("click", exitRace);
document.querySelector("#race-home").addEventListener("click", exitRace);
document.querySelector("#start-race").addEventListener("click", startRaceFromOverlay);
roomStartRaceButton.addEventListener("click", () => {
  void startRoomRace();
});

document.querySelectorAll("[data-go-home]").forEach((button) => {
  button.addEventListener("click", () => {
    showMessage(joinError, "");
    showScreen("home");
  });
});

roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 6);
});

document.querySelector("#join-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const roomCode = roomCodeInput.value.trim().toUpperCase();
  void joinRoom(roomCode, getName(joinName));
});

document.querySelector("#copy-code").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  const inviteUrl = new URL(window.location.href);
  inviteUrl.searchParams.set("room", lobbyCode.textContent);

  try {
    await navigator.clipboard.writeText(inviteUrl.toString());
    button.textContent = "COPIED";
    window.setTimeout(() => {
      button.textContent = "COPY LINK";
    }, 1400);
  } catch {
    showMessage(lobbyError, "Could not copy automatically. Share the room code shown above.");
  }
});

document.querySelector("#leave-room").addEventListener("click", async () => {
  const channel = currentChannel;
  currentChannel = null;
  activeRoomCode = null;

  if (channel) {
    try {
      await channel.untrack();
      await supabaseClient.removeChannel(channel);
    } catch {
      showMessage(homeError, "You left the room, but the connection did not close cleanly.");
    }
  }

  setConnectionStatus(supabaseClient ? "Ready" : "Setup needed");
  showMessage(lobbyError, "");
  showScreen("home");
});

createName.addEventListener("input", () => {
  joinName.value = createName.value;
});

if (supabaseClient) {
  setConnectionStatus("Ready");
} else {
  setConnectionStatus("Setup needed");
  showMessage(homeError, `${setupMessage} Online rooms are disabled until it is fixed.`);
}

const inviteCode = new URLSearchParams(window.location.search).get("room");
if (inviteCode) {
  roomCodeInput.value = inviteCode.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 6);
  joinName.value = createName.value;
  showScreen("join");
} else {
  showScreen("home");
}
