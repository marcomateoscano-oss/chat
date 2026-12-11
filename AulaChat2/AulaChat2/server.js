const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ["GET", "POST"] },
  pingInterval: 25000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const ROOMS = new Set(["general", "recreo", "deberes"]);
const history = new Map();
const users = new Map();

app.use(express.static("public"));
app.get("/health", (_req, res) => res.json({ ok: true, service: "AulaChat" }));

function cleanName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, 20);
}
function cleanRoom(value) {
  return String(value || "").toLowerCase().trim().replace(/[^a-z0-9_-]/g, "").slice(0, 18);
}
function roomMessages(room) {
  if (!history.has(room)) history.set(room, []);
  return history.get(room);
}
function roomUsers(room) {
  return [...users.values()]
    .filter(u => u.room === room)
    .map(u => ({ name: u.name }));
}
function emitPresence(room) {
  io.to(room).emit("presence", roomUsers(room));
}

io.on("connection", socket => {
  socket.on("join", ({ name, room } = {}, ack = () => {}) => {
    name = cleanName(name);
    room = cleanRoom(room || "general");
    if (!/^[\p{L}\p{N}_ -]{2,20}$/u.test(name)) {
      return ack({ ok: false, error: "El usuario debe tener entre 2 y 20 caracteres." });
    }
    if (!room || room.length < 2) room = "general";

    const previous = users.get(socket.id);
    if (previous) {
      socket.leave(previous.room);
      users.delete(socket.id);
      emitPresence(previous.room);
    }
    ROOMS.add(room);
    users.set(socket.id, { name, room });
    socket.join(room);
    socket.data.name = name;
    socket.data.room = room;

    ack({ ok: true, name, room, rooms: [...ROOMS] });
    socket.emit("history", roomMessages(room));
    emitPresence(room);
  });

  socket.on("switch-room", (room, ack = () => {}) => {
    const user = users.get(socket.id);
    if (!user) return ack({ ok: false, error: "Primero entra con tu usuario." });
    room = cleanRoom(room);
    if (!room || room.length < 2) return ack({ ok: false, error: "Nombre de sala no válido." });
    const oldRoom = user.room;
    socket.leave(oldRoom);
    user.room = room;
    ROOMS.add(room);
    socket.join(room);
    socket.data.room = room;
    ack({ ok: true, room, rooms: [...ROOMS] });
    socket.emit("history", roomMessages(room));
    emitPresence(oldRoom);
    emitPresence(room);
  });

  socket.on("create-room", (raw, ack = () => {}) => {
    const user = users.get(socket.id);
    if (!user) return ack({ ok: false, error: "Primero entra con tu usuario." });
    const room = cleanRoom(raw);
    if (room.length < 2) return ack({ ok: false, error: "Usa al menos 2 letras o números." });
    ROOMS.add(room);
    ack({ ok: true, room, rooms: [...ROOMS] });
  });

  socket.on("chat-message", (raw, ack = () => {}) => {
    const user = users.get(socket.id);
    if (!user) return ack({ ok: false, error: "Vuelve a entrar en el chat." });
    const text = String(raw || "").trim().slice(0, 500);
    if (!text) return ack({ ok: false, error: "Escribe un mensaje." });
    // Simple per-socket rate limit to reduce spam.
    const now = Date.now();
    const last = socket.data.lastMessage || 0;
    if (now - last < 650) return ack({ ok: false, error: "Espera un momento antes de enviar otro mensaje." });
    socket.data.lastMessage = now;

    const message = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      name: user.name,
      text,
      time: new Date(now).toISOString()
    };
    const list = roomMessages(user.room);
    list.push(message);
    if (list.length > 100) list.shift();
    io.to(user.room).emit("chat-message", message);
    ack({ ok: true });
  });

  socket.on("disconnect", () => {
    const user = users.get(socket.id);
    if (user) {
      users.delete(socket.id);
      emitPresence(user.room);
    }
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`AulaChat escuchando en el puerto ${PORT}`);
});
