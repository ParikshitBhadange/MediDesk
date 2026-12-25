// Server-Sent Events: tells open screens that data changed (single server instance).
const clients = new Set();

function stream(req, res) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
  res.write(": connected\n\n");
  clients.add(res);
  const beat = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => {
    clearInterval(beat);
    clients.delete(res);
  });
}

function notifyOnChange(req, res, next) {
  if (req.method !== "GET") {
    res.on("finish", () => {
      if (res.statusCode < 400) for (const c of clients) c.write("data: change\n\n");
    });
  }
  next();
}

module.exports = { stream, notifyOnChange };