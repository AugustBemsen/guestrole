import { createServer, type Server, type Socket } from 'node:net';

/** The EICAR anti-virus test string (harmless by design; every scanner flags it). Built at runtime. */
export const EICAR = [
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$',
  'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
].join('');

export type FakeClamdMode =
  /** Speaks INSTREAM; flags EICAR anywhere in the stream. */
  | 'normal'
  /** Accepts and never answers. */
  | 'hang'
  /** Closes every connection at once without a reply. */
  | 'close'
  /** Answers something that is not clamd. */
  | 'garbage'
  /** Answers far more than a reply line. */
  | 'flood'
  /** Answers an error, e.g. a broken signature database. */
  | 'error'
  /** Reports a find with a name that is not a signature name (must not reach logs or emails as is). */
  | 'found-weird-name';

/**
 * A minimal clamd for tests (ClamAV can't be installed in the cloud env, and CI has no clamd): it implements
 * `zINSTREAM` exactly as clamd documents it (4-byte big-endian length chunks, zero-length terminator, NUL-ended
 * reply, StreamMaxLength), and checks the framing, so a client bug shows up as a protocol error here.
 */
export class FakeClamd {
  mode: FakeClamdMode = 'normal';
  maxStreamBytes = 30 * 1024 * 1024;
  scans = 0;
  lastStreamBytes = 0;
  protocolErrors: string[] = [];
  private server!: Server;
  private sockets = new Set<Socket>();

  get port(): number {
    const addr = this.server.address();
    return typeof addr === 'object' && addr ? addr.port : 0;
  }

  async start(): Promise<this> {
    this.server = createServer((socket) => this.handle(socket));
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    return this;
  }

  async stop(): Promise<void> {
    for (const s of this.sockets) s.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private handle(socket: Socket) {
    this.sockets.add(socket);
    socket.on('close', () => this.sockets.delete(socket));
    socket.on('error', () => undefined);
    if (this.mode === 'close') return socket.destroy();
    if (this.mode === 'hang') return;
    let buf = Buffer.alloc(0);
    let commandRead = false;
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;
    socket.on('data', (data: Buffer) => {
      if (done) return;
      buf = Buffer.concat([buf, data]);
      if (!commandRead) {
        const nul = buf.indexOf(0);
        if (nul < 0) return;
        const command = buf.subarray(0, nul).toString();
        buf = buf.subarray(nul + 1);
        commandRead = true;
        if (command !== 'zINSTREAM') {
          this.protocolErrors.push(`command ${command}`);
          done = true;
          return socket.end('UNKNOWN COMMAND\0');
        }
      }
      while (buf.length >= 4) {
        const len = buf.readUInt32BE(0);
        if (len === 0) {
          done = true;
          this.scans++;
          this.lastStreamBytes = total;
          return socket.end(this.reply(Buffer.concat(chunks)));
        }
        if (buf.length < 4 + len) return;
        chunks.push(buf.subarray(4, 4 + len));
        total += len;
        buf = buf.subarray(4 + len);
        if (total > this.maxStreamBytes) {
          done = true;
          return socket.end('INSTREAM size limit exceeded. ERROR\0');
        }
      }
    });
  }

  private reply(body: Buffer): string | Buffer {
    switch (this.mode) {
      case 'garbage':
        return 'HTTP/1.1 200 OK\r\n\r\n\0';
      case 'flood':
        return Buffer.alloc(64 * 1024, 'A');
      case 'error':
        return "stream: Can't allocate memory ERROR\0";
      case 'found-weird-name':
        return 'stream: <script>alert(1)</script> FOUND\0';
      default:
        return body.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0';
    }
  }
}
