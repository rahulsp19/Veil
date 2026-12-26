import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createApi, validMaskedImage } from "../src/api.mjs";

// Test the relay envelope with synthetic JPEG marker bytes. The browser test
// exercises real canvas JPEG bytes and OCR separately.
const header = [255, 216, 255, 192, 0, 8, 8, 0, 12, 0, 16, 1];
const scan = [255, 218, 0, 2, 32, 255, 217];
const jpeg = bytes => "data:image/jpeg;base64," + Buffer.from(bytes).toString("base64");
const valid = jpeg([...header, ...scan]);
const withMetadata = jpeg([255, 216, 255, 225, 0, 4, 1, 2, ...header.slice(2), ...scan]);

test("relay validates the inline JPEG and rejects URLs or metadata", () => {
  assert.equal(validMaskedImage(valid), true);
  assert.equal(validMaskedImage(withMetadata), false);
  assert.equal(validMaskedImage("https://example.test/original.jpeg"), false);
  assert.equal(validMaskedImage("data:image/png;base64,AAA="), false);
  assert.equal(validMaskedImage(jpeg([...header.slice(0, 9), 9, 0, 1, ...scan])), false);
});

test("server Responses relay sends image content parts and rejects unapproved payload shapes", async (t) => {
  const observations = [];
  const client = {
    responses: {
      async *create(input) {
        observations.push(input);
        yield { type: "response.output_text.delta", delta: "[EMA" };
        yield { type: "response.output_text.delta", delta: "IL_1]" };
        yield { type: "response.completed" };
      }
    }
  };
  const app = express();
  app.use("/api", createApi({ client, model: "synthetic-vision" }));
  const server = await new Promise(resolve => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const send = (messages) => fetch("http://127.0.0.1:" + server.address().port + "/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  const response = await send([{ role: "user", content: "Explain [EMAIL_1]", image: valid }]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /\{"done":true\}/);
  assert.deepEqual(observations[0].input[0].content, [
    { type: "input_text", text: "Explain [EMAIL_1]" },
    { type: "input_image", image_url: valid, detail: "auto" },
  ]);
  for (const messages of [
    [{ role: "user", content: "Fixture", image: withMetadata }],
    [{ role: "user", content: "Fixture", image: valid }, { role: "user", content: "Later" }],
    [{ role: "user", content: "Fixture", image: "https://example.test/raw.jpg" }],
  ]) assert.equal((await send(messages)).status, 400);
  assert.equal(observations.length, 1);
});

test("server Gemini relay streams a masked message through Chat Completions", async (t) => {
  const requests = [];
  const client = {
    chat: {
      completions: {
        async *create(input) {
          requests.push(input);
          yield { choices: [{ delta: { content: "[EMAIL_1]" } }] };
          yield { choices: [{ delta: {}, finish_reason: "stop" }] };
        },
      },
    },
  };
  const app = express();
  app.use("/api", createApi({ client, model: "gemini-fixture", provider: "gemini" }));
  const server = await new Promise((resolve) => {
    const listener = app.listen(0, "127.0.0.1", () => resolve(listener));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [{ role: "user", content: "Email: [EMAIL_1]" }],
    }),
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), '{"delta":"[EMAIL_1]"}\n{"done":true}\n');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].model, "gemini-fixture");
  assert.equal(requests[0].stream, true);
  assert.deepEqual(requests[0].messages.at(-1), {
    role: "user",
    content: "Email: [EMAIL_1]",
  });
});
