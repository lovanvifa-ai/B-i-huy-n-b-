
const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const OpenAI = require("openai");

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(express.json({ limit: "1mb" }));
app.use(express.static("public"));
app.get("/", (req, res) => {
  res.sendFile(require("path").join(__dirname, "public", "index.html"));
});
const PORT = process.env.PORT || 3000;
const TIKTOK_USERNAME = process.env.TIKTOK_USERNAME;
const openai = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

let queue = [];
let currentGuest = null;
let nextId = 1;
let tiktokStatus = "disconnected";

function broadcast(data) {
  const message = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(message);
    }
  });
}

function updateQueue() {
  queue.sort((a, b) =>
    b.diamondValue - a.diamondValue ||
    a.createdAt - b.createdAt
  );

  broadcast({
    type: "queue",
    queue,
    currentGuest
  });
}

function addGuest(username, giftName, diamondValue) {
  const guest = {
    id: nextId++,
    username,
    giftName,
    diamondValue: Math.max(0, Number(diamondValue) || 0),
    createdAt: Date.now(),
    question: ""
  };

  queue.push(guest);
  updateQueue();
  return guest;
}

// Kiểm tra trạng thái
app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    tiktokStatus,
    queue,
    currentGuest
  });
});

// Nhận quà thử nghiệm
app.post("/api/gift", (req, res) => {
  const { username, giftName, diamondValue } = req.body;

  if (!username) {
    return res.status(400).json({
      error: "Thiếu tên người tặng"
    });
  }

  const guest = addGuest(
    username,
    giftName || "Quà thử nghiệm",
    diamondValue || 0
  );

  res.json({ success: true, guest });
});

// Gọi khách tiếp theo
app.post("/api/next", (req, res) => {
  currentGuest = queue.shift() || null;

  broadcast({
    type: "current",
    currentGuest,
    queue
  });

  res.json({ success: true, currentGuest, queue });
});

// Kết thúc lượt xem bói
app.post("/api/finish", (req, res) => {
  currentGuest = null;

  broadcast({
    type: "finished",
    currentGuest
  });

  res.json({ success: true });
});

// AI xem bói giải trí
app.post("/api/fortune", async (req, res) => {
  try {
    if (!openai) {
      return res.status(503).json({
        error: "Chưa cài OPENAI_API_KEY trên Render"
      });
    }

    const { username, question, topic } = req.body;

    if (!question || !question.trim()) {
      return res.status(400).json({
        error: "Vui lòng nhập câu hỏi"
      });
    }

    const response = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content:
            "Bạn là thầy bói huyền bí trong một trò chơi giải trí. " +
            "Nói tiếng Việt, giọng điệu nam lớn tuổi, trầm ấm, " +
            "huyền bí và thân thiện. Trả lời câu hỏi đầy đủ khoảng " +
            "120-180 từ. Nội dung chỉ mang tính giải trí, không " +
            "khẳng định chắc chắn tương lai và không đưa lời khuyên " +
            "nguy hiểm về sức khỏe, tiền bạc hoặc pháp luật."
        },
        {
          role: "user",
          content:
            "Tên khách: " + (username || "Vị khách bí ẩn") +
            "\nChủ đề: " + (topic || "Tổng quan") +
            "\nCâu hỏi: " + question
        }
      ]
    });

    res.json({
      success: true,
      answer: response.choices[0].message.content
    });
  } catch (error) {
    console.error("AI error:", error.message);
    res.status(500).json({
      error: "Thầy bói AI đang bận, vui lòng thử lại."
    });
  }
});

// Xóa hàng chờ
app.post("/api/clear", (req, res) => {
  queue = [];
  currentGuest = null;
  updateQueue();
  res.json({ success: true });
});

// Kết nối TikTok LIVE
async function connectTikTok() {
  if (!TIKTOK_USERNAME) {
    console.log("Chưa cấu hình TIKTOK_USERNAME");
    return;
  }

  try {
    const connector = require("tiktok-live-connector");

    const Connection =
      connector.TikTokLiveConnection ||
      connector.WebcastPushConnection;

    if (!Connection) {
      throw new Error("Không tìm thấy lớp kết nối TikTok");
    }

    const live = new Connection(TIKTOK_USERNAME);

    live.on("gift", data => {
      try {
        // Quà dạng streak chỉ nhận khi kết thúc chuỗi
        if (data.giftType === 1 && !data.repeatEnd) return;

        const username =
          data.user?.uniqueId ||
          data.uniqueId ||
          data.nickname ||
          "Khách TikTok";

        const giftName =
          data.giftDetails?.giftName ||
          data.giftName ||
          "Quà TikTok";

        const diamonds =
          Number(data.giftDetails?.diamondCount || 0) *
          Number(data.repeatCount || 1);

        const guest = addGuest(username, giftName, diamonds);

        console.log("TikTok gift:", guest);
      } catch (error) {
        console.error("Gift error:", error.message);
      }
    });

    live.on("connected", () => {
      tiktokStatus = "connected";
      broadcast({ type: "tiktok", status: tiktokStatus });
      console.log("TikTok LIVE connected");
    });

    live.on("disconnected", () => {
      tiktokStatus = "disconnected";
      broadcast({ type: "tiktok", status: tiktokStatus });
    });

    live.on("error", error => {
      console.error("TikTok error:", error.message || error);
    });

    await live.connect();
  } catch (error) {
  tiktokStatus = "error";
  console.error("TikTok connection failed:", error.message);
  }
}

app.get("/api/health", (req, res) => {
  res.json({ success: true, status: "online" });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("TIEM BOI HUYEN BI 3D running on port " + PORT);
  connectTikTok();
});
