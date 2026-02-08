// ============================================================
// TIC-TAC-TOE WEBSOCKET RELAY SERVER
// Lightweight relay for 1v1 online matches
// Players connect here — no port forwarding needed
// ============================================================

const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;

// Active rooms: code -> { host: ws, guest: ws }
const rooms = new Map();

// WebSocket -> room code mapping for cleanup
const clientRooms = new Map();

function generateRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No ambiguous chars (0/O, 1/I)
  let code;
  do {
    code = "";
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
  } while (rooms.has(code));
  return code;
}

const wss = new WebSocketServer({ port: PORT });

console.log(`[Relay] Server started on port ${PORT}`);

wss.on("connection", (ws) => {
  console.log("[Relay] Client connected");

  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      ws.send(JSON.stringify({ type: "error", message: "Invalid JSON" }));
      return;
    }

    switch (msg.type) {
      case "create_room": {
        const code = generateRoomCode();
        rooms.set(code, {
          host: ws,
          guest: null,
          hostName: msg.player_name || "Host",
        });
        clientRooms.set(ws, code);
        ws.send(
          JSON.stringify({
            type: "room_created",
            code: code,
            role: "host",
          })
        );
        console.log(`[Relay] Room ${code} created`);
        break;
      }

      case "join_room": {
        const code = (msg.code || "").toUpperCase();
        const room = rooms.get(code);

        if (!room) {
          ws.send(
            JSON.stringify({ type: "error", message: "Room not found" })
          );
          return;
        }
        if (room.guest) {
          ws.send(JSON.stringify({ type: "error", message: "Room is full" }));
          return;
        }

        room.guest = ws;
        room.guestName = msg.player_name || "Guest";
        clientRooms.set(ws, code);

        // Notify guest they joined
        ws.send(
          JSON.stringify({
            type: "room_joined",
            code: code,
            role: "guest",
            host_name: room.hostName,
          })
        );

        // Notify host that guest joined
        room.host.send(
          JSON.stringify({
            type: "peer_joined",
            player_name: room.guestName,
          })
        );

        console.log(`[Relay] Player joined room ${code}`);
        break;
      }

      case "relay": {
        // Forward a game message to the other player
        const code = clientRooms.get(ws);
        if (!code) return;
        const room = rooms.get(code);
        if (!room) return;

        const target = ws === room.host ? room.guest : room.host;
        if (target && target.readyState === 1) {
          // Forward the payload as-is
          target.send(
            JSON.stringify({
              type: "relay",
              payload: msg.payload,
            })
          );
        }
        break;
      }

      case "leave_room": {
        handleDisconnect(ws);
        break;
      }

      default:
        ws.send(
          JSON.stringify({ type: "error", message: "Unknown message type" })
        );
    }
  });

  ws.on("close", () => {
    console.log("[Relay] Client disconnected");
    handleDisconnect(ws);
  });

  ws.on("error", (err) => {
    console.error("[Relay] WebSocket error:", err.message);
    handleDisconnect(ws);
  });
});

function handleDisconnect(ws) {
  const code = clientRooms.get(ws);
  if (!code) return;

  const room = rooms.get(code);
  if (!room) {
    clientRooms.delete(ws);
    return;
  }

  // Notify the other player
  const other = ws === room.host ? room.guest : room.host;
  if (other && other.readyState === 1) {
    other.send(JSON.stringify({ type: "peer_disconnected" }));
    clientRooms.delete(other);
  }

  // Clean up room
  clientRooms.delete(ws);
  rooms.delete(code);
  console.log(`[Relay] Room ${code} closed`);
}

// Health check: log stats every 60s
setInterval(() => {
  console.log(
    `[Relay] Active rooms: ${rooms.size}, Connected clients: ${wss.clients.size}`
  );
}, 60000);
