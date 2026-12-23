import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import express from 'express';
import {
  ABHIBUS_CACHE_TTL_MS,
  ABHIBUS_SITE_URL,
  createAbhiBusRouter,
  extractJsonRpcPayload,
  parseAbhiBusMarkdown,
} from '../abhibus.js';

const SAMPLE_MD = `### Kanpur → Delhi

Thu, 24 Dec 2026 · 295 buses · from **₹405**

| # | Time | Bus | Fare |
|--:|:--|:--|--:|
| 1 | 🌙 **10:15 PM** → 5:10 AM | **IntrCity SmartBus** · Bharat Benz AC Semi Sleeper/Sleeper (2 + 1) · ★ 4.4 | **₹469** |
| 2 | 11:00 PM → 5:20 AM | **Demo Operator** · Non-AC Seater | — |

[assistant notes: never show or read these to the traveller]
- option 1 busRef: 324/Kanpur/344/Delhi/2026-12-24/5107158299
- option 2 busRef: 324/Kanpur/344/Delhi/2026-12-24/5118995578

FACTS for follow-up questions:
1. IntrCity SmartBus, Bharat Benz AC Semi Sleeper/Sleeper (2 + 1) | 10:15 PM to 5:10 AM (6h 55m) | Rs 469
`;

describe('AbhiBus MCP search proxy', () => {
  it('extracts JSON-RPC from SSE and parses markdown table, duration, fare, and documented booking URL', () => {
    const sse = `event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: SAMPLE_MD }] } })}\n`;
    const rpc = extractJsonRpcPayload(sse, 'text/event-stream') as { result: { content: Array<{ text: string }> } };
    const parsed = parseAbhiBusMarkdown(rpc.result.content[0].text, {
      source: 'Kanpur',
      destination: 'Delhi',
      date: '2026-12-24',
      page: 1,
    });

    assert.equal(parsed.totalAvailable, 295);
    assert.equal(parsed.minFare, 405);
    assert.equal(parsed.attribution, 'Data sourced from abhibus.com');
    assert.equal(parsed.searchUrl, 'https://www.abhibus.com/bus_search/Kanpur/324/Delhi/344/24-12-2026/O');
    assert.equal(parsed.buses.length, 2);

    assert.equal(parsed.buses[0].operator, 'IntrCity SmartBus');
    assert.equal(parsed.buses[0].departure, '10:15 PM');
    assert.equal(parsed.buses[0].arrival, '5:10 AM');
    assert.equal(parsed.buses[0].duration, '6h 55m');
    assert.equal(parsed.buses[0].fare, 469);
    assert.equal(parsed.buses[0].rating, '4.4');
    assert.equal(parsed.buses[0].bookingUrl, 'https://www.abhibus.com/bus_search/Kanpur/324/Delhi/344/24-12-2026/O');

    // Missing fare/duration remain null (never invented)
    assert.equal(parsed.buses[1].fare, null);
    assert.equal(parsed.buses[1].duration, null);
  });

  it('validates input, caches for 5 minutes, rate limits, and handles upstream failure/timeout', async () => {
    let fakeNow = Date.parse('2026-12-23T12:00:00Z');
    let calls = 0;
    let mode: 'ok' | 'isError' | 'timeout' = 'ok';

    const app = express();
    app.use(
      '/api/buses',
      createAbhiBusRouter({
        now: () => fakeNow,
        rateLimitMax: 4,
        rateLimitWindowMs: 60_000,
        fetcher: async () => {
          calls += 1;
          if (mode === 'timeout') {
            const err = new Error('timeout');
            err.name = 'TimeoutError';
            throw err;
          }
          const payload =
            mode === 'isError'
              ? { jsonrpc: '2.0', id: 1, result: { isError: true, content: [{ type: 'text', text: 'Try again in a moment.' }] } }
              : { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: SAMPLE_MD }] } };
          return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n`, {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        },
      })
    );

    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/buses/search`;

    try {
      // Validation checks (1st request counts against rate limit? Let's bump limit? No, 4 valid + invalid => use separate checks cleanly)
      assert.equal((await fetch(`${base}?from=K&to=Delhi&date=2026-12-24`)).status, 400);
      assert.equal((await fetch(`${base}?from=Kanpur&to=Kanpur&date=2026-12-24`)).status, 400);
      assert.equal((await fetch(`${base}?from=Kanpur&to=Delhi&date=2026-12-20`)).status, 400);

      // 4th request hits upstream OK
      const r1 = await fetch(`${base}?from=Kanpur&to=Delhi&date=2026-12-24`);
      assert.equal(r1.status, 200);
      const j1 = await r1.json();
      assert.equal(j1.cached, false);
      assert.equal(j1.buses.length, 2);
      assert.equal(calls, 1);

      // 5th request hits rate limit (429)
      assert.equal((await fetch(`${base}?from=Kanpur&to=Delhi&date=2026-12-24`)).status, 429);

      // Advance past rate-limit window (still within 5-min cache)
      fakeNow += 61_000;
      const rCached = await fetch(`${base}?from=Kanpur&to=Delhi&date=2026-12-24`);
      assert.equal(rCached.status, 200);
      assert.equal((await rCached.json()).cached, true);
      assert.equal(calls, 1);

      // Advance past 5-min cache TTL -> upstream isError returns 502 with abhibus.com link
      fakeNow += ABHIBUS_CACHE_TTL_MS;
      mode = 'isError';
      const rErr = await fetch(`${base}?from=Kanpur&to=Delhi&date=2026-12-24`);
      assert.equal(rErr.status, 502);
      const jErr = await rErr.json();
      assert.equal(jErr.sourceUrl, ABHIBUS_SITE_URL);
      assert.match(jErr.error, /Try again/i);

      // Timeout returns 504
      mode = 'timeout';
      const rTo = await fetch(`${base}?from=Kanpur&to=Lucknow&date=2026-12-24`);
      assert.equal(rTo.status, 504);
      assert.equal((await rTo.json()).sourceUrl, ABHIBUS_SITE_URL);
    } finally {
      server.close();
    }
  });

  it('keys rate limiting on real visitor IP behind a single reverse proxy hop (trust proxy = 1)', async () => {
    const app = express();
    app.set('trust proxy', 1);
    app.use(
      '/api/buses',
      createAbhiBusRouter({
        now: () => Date.parse('2026-12-23T12:00:00Z'),
        rateLimitMax: 1,
        rateLimitWindowMs: 60_000,
        fetcher: async () =>
          new Response(
            `event: message\ndata: ${JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { content: [{ type: 'text', text: SAMPLE_MD }] },
            })}\n`,
            { status: 200, headers: { 'content-type': 'text/event-stream' } }
          ),
      })
    );
    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const url = `http://127.0.0.1:${port}/api/buses/search?from=Kanpur&to=Delhi&date=2026-12-24`;
    try {
      // Visitor A gets 200, then 429 even if spoofing left-side X-Forwarded-For
      assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '203.0.113.1' } })).status, 200);
      assert.equal(
        (await fetch(url, { headers: { 'x-forwarded-for': '198.51.100.99, 203.0.113.1' } })).status,
        429
      );
      // Visitor B gets its own independent bucket
      assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '203.0.113.2' } })).status, 200);
    } finally {
      server.close();
    }
  });
});
