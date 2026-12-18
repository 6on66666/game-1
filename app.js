const screens = {
  home: document.querySelector("#home-screen"),
  join: document.querySelector("#join-screen"),
  lobby: document.querySelector("#lobby-screen"),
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

const codeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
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
  : "Add your Supabase project URL and publishable key to config.js first.";

let activeRoomCode = null;
let currentChannel = null;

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

function openLobby(roomCode, players, channel) {
  activeRoomCode = roomCode;
  currentChannel = channel;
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
      },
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
          name,
          role,
          joinedAt: new Date().toISOString(),
        });
        if (status !== "ok") {
          fail(new Error("Could not join the room. Please try again."));
          return;
        }
        finish();
        resolve({ roomCode, players: readPlayers(channel), channel });
      } catch {
        fail(new Error("Could not connect to the room. Please try again."));
      }
    }

    channel.on("presence", { event: "sync" }, () => {
      initialSyncReceived = true;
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
        openLobby(result.roomCode, result.players, result.channel);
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
    openLobby(result.roomCode, result.players, result.channel);
  } catch (error) {
    showMessage(joinError, error.message);
    setConnectionStatus(error.code === "ROOM_NOT_FOUND" ? "Ready" : "Unavailable");
  } finally {
    setBusy(joinButton, false, "Join the room");
  }
}

document.querySelector("#create-room").addEventListener("click", createRoom);

document.querySelector("#show-join").addEventListener("click", () => {
  joinName.value = createName.value;
  showMessage(joinError, "");
  showScreen("join");
  roomCodeInput.focus();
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
