const net = require("net");

const store = new Map();

class RESPParser {
  constructor() {
    this.buffer = "";
  }

  append(data) {
    this.buffer += data.toString("binary");
  }

  nextCommand() {
    if (this.buffer.length === 0) return null;

    let offset = 0;

    const readLine = () => {
      const idx = this.buffer.indexOf("\r\n", offset);
      if (idx === -1) return null;
      const line = this.buffer.slice(offset, idx);
      offset = idx + 2;
      return line;
    };

    const firstLine = readLine();
    if (firstLine === null) return null;

    if (firstLine[0] === "*") {
      const count = parseInt(firstLine.slice(1), 10);
      const args = [];

      for (let i = 0; i < count; i++) {
        const bulkHeader = readLine();
        if (bulkHeader === null) return null;
        if (bulkHeader[0] !== "$") {
          return null;
        }
        const len = parseInt(bulkHeader.slice(1), 10);
        if (len === -1) {
          args.push(null);
        } else {
          if (offset + len + 2 > this.buffer.length) {
            return null;
          }
          const str = this.buffer.slice(offset, offset + len);
          offset += len + 2;
          args.push(Buffer.from(str, "binary").toString("utf8"));
        }
      }

      this.buffer = this.buffer.slice(offset);
      return args;
    } else {
      this.buffer = this.buffer.slice(offset);
      return firstLine.split(" ");
    }
  }
}

const server = net.createServer((socket) => {
  const parser = new RESPParser();

  socket.on("data", (data) => {
    parser.append(data);

    while (true) {
      const args = parser.nextCommand();
      if (args === null) break;
      if (args.length === 0) continue;

      const cmd = args[0].toUpperCase();

      if (cmd === "PING") {
        socket.write("+PONG\r\n");
      } else if (cmd === "SET") {
        const key = args[1];
        const val = args[2];
        let nx = false;
        let px = null;
        let ex = null;

        for (let j = 3; j < args.length; j++) {
          const arg = args[j].toUpperCase();
          if (arg === "NX") {
            nx = true;
          } else if (arg === "PX") {
            px = parseInt(args[j + 1], 10);
            j++;
          } else if (arg === "EX") {
            ex = parseInt(args[j + 1], 10);
            j++;
          }
        }

        const now = Date.now();
        const existing = store.get(key);
        const isExpired = existing && existing.expiresAt && existing.expiresAt < now;

        if (nx && existing && !isExpired) {
          socket.write("$-1\r\n");
        } else {
          let expiresAt = null;
          if (px !== null) {
            expiresAt = now + px;
          } else if (ex !== null) {
            expiresAt = now + ex * 1000;
          }
          store.set(key, { value: val, expiresAt });
          socket.write("+OK\r\n");
        }
      } else if (cmd === "GET") {
        const key = args[1];
        const existing = store.get(key);
        const now = Date.now();

        if (existing && (!existing.expiresAt || existing.expiresAt >= now)) {
          const valStr = existing.value;
          socket.write(`$${Buffer.byteLength(valStr)}\r\n${valStr}\r\n`);
        } else {
          if (existing) store.delete(key);
          socket.write("$-1\r\n");
        }
      } else if (cmd === "DEL") {
        let deleted = 0;
        for (let j = 1; j < args.length; j++) {
          if (store.has(args[j])) {
            store.delete(args[j]);
            deleted++;
          }
        }
        socket.write(`:${deleted}\r\n`);
      } else {
        socket.write("+OK\r\n");
      }
    }
  });

  socket.on("error", () => {});
});

const PORT = 6379;
server.listen(PORT, "127.0.0.1", () => {
  console.log(`[Mock Redis] Running on 127.0.0.1:${PORT}`);
});
