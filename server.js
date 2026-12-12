const express = require("express");
const http = require("http");
const WebSocket = require("ws");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json());
app.use(express.static("public"));

let queue = [];
let currentGuest = null;

function broadcast(data) {
  const message = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    queue,
    currentGuest
  });
});

app.post("/api/gift", (req, res) => {
  const { username, giftName } = req.body;

  if (!username) {
    return res.status(400).json({
      error: "Thiếu tên người tặng"
    });
  }

  const guest = {
    id: Date.now(),
    username,
    giftName: giftName || "Quà TikTok",
    time: new Date().toISOString()
  };

  queue.push(guest);
  broadcast({ type: "queue", queue });

  res.json({
    success: true,
    guest
  });
});

app.post("/api/next", (req, res) => {
  currentGuest = queue.shift() || null;

  broadcast({
    type: "current",
    currentGuest,
    queue
  });

  res.json({
    success: true,
    currentGuest,
    queue
  });
});

app.post("/api/clear", (req, res) => {
  queue = [];
  currentGuest = null;

  broadcast({
    type: "queue",
    queue
  });

  res.json({ success: true });
});

app.get("/", (req, res) => {
  res.send("TIEM BOI HUYEN BI SERVER ONLINE");
});

const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log("Server running on port " + PORT);
});
