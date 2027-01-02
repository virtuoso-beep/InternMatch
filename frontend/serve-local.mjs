// Runs the built app on this computer: the pages on one address, with /api sent on to Laravel (in production
// Nginx does that). Much faster to open than "npm run dev", which sends every source file one by one.
import http from "node:http";

const port = Number(process.env.PORT ?? 8080);
const inner = port + 10;
const laravel = new URL(process.env.LARAVEL_URL ?? "http://127.0.0.1:8000");
const app = new URL(`http://127.0.0.1:${inner}`);

process.env.NODE_ENV = "production";
process.env.PORT = String(inner);
process.env.HOST = "127.0.0.1";
await import("./.output/server/index.mjs");

const agent = new http.Agent({ keepAlive: true });

http
  .createServer((request, response) => {
    const api = /^\/api(\/|\?|$)/.test(request.url ?? "");
    const target = api ? laravel : app;
    const passed = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        method: request.method,
        path: request.url,
        headers: api ? { ...request.headers, host: target.host } : request.headers,
        agent: api ? undefined : agent,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
      },
    );
    passed.on("error", () => {
      if (response.headersSent) return response.destroy();
      response.writeHead(502, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "The system is starting. Try again in a moment." }));
    });
    response.on("close", () => passed.destroy());
    request.pipe(passed);
  })
  .listen(port, "0.0.0.0", () => console.log(`InternMatch is ready on port ${port}`));
