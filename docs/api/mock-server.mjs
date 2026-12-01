import http from "node:http";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const collection = JSON.parse(readFileSync(new URL("./history-clipboard.postman_collection.json", import.meta.url), "utf8"));
const host = "127.0.0.1";
const port = Number(process.env.PORT ?? 8765);
const examples = collection.item.flatMap(folder => folder.item.flatMap(item => item.response)).map(example => {
  const request = example.originalRequest;
  const url = new URL(request.url.raw.replace("{{base_url}}", "http://mock.local"));
  url.searchParams.sort();
  const authorization = request.header.find(header => header.key.toLowerCase() === "authorization")?.value;
  return { example, method: request.method, path: url.pathname + url.search, authorization,
    body: request.body ? JSON.parse(request.body.raw) : undefined };
});

function fail(response, status, code, message) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify({ error: { code, message } }));
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://mock.local");
    url.searchParams.sort();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of request) {
      bytes += chunk.length;
      if (bytes > 2 * 1024 * 1024) {
        fail(response, 413, "REQUEST_TOO_LARGE", "Слишком большой запрос для учебного стенда.");
        return;
      }
      chunks.push(chunk);
    }
    if (bytes && request.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      fail(response, 415, "JSON_REQUIRED", "Укажите Content-Type: application/json.");
      return;
    }
    const body = bytes ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : undefined;
    const name = request.headers["x-mock-response-name"];
    const match = examples.find(sample =>
      sample.method === request.method && sample.path === url.pathname + url.search &&
      sample.authorization === request.headers.authorization && isDeepStrictEqual(sample.body, body) &&
      (!name || name === sample.example.name));
    if (!match) {
      fail(response, 404, "EXAMPLE_NOT_FOUND", "Для такого запроса нет сохранённого примера.");
      return;
    }
    const { code, header, body: content } = match.example;
    response.writeHead(code, Object.fromEntries(header.map(field => [field.key, field.value])));
    response.end(content);
  } catch (error) {
    if (!response.destroyed) {
      const invalid = error instanceof SyntaxError || error.code === "ERR_INVALID_URL";
      fail(response, invalid ? 400 : 500, invalid ? "BAD_REQUEST" : "MOCK_ERROR",
        invalid ? "Проверьте адрес и синтаксис JSON." : "Ошибка обработки запроса.");
    }
  }
});

server.on("error", error => { console.error(error.message); process.exitCode = 1; });
server.listen(port, host, () => console.log(`History Clipboard mock: http://${host}:${server.address().port}`));
