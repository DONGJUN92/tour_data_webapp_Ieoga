import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register(new URL("./alias-loader.mjs", import.meta.url));

const { callKto } = await import("../lib/kto/client.ts");

/* The portal queues concurrent requests per account. Measured against the live
   service, three simultaneous calls each return in about 0.2s while eight push
   most responses past 3.4s — long enough to blow the 2.5s detail-lookup budget
   and lose the opening-hours evidence entirely. The client therefore caps
   in-flight requests, and that cap is load-bearing rather than cosmetic. */

function ktoEnvelope(items) {
  return {
    response: {
      header: { resultCode: "0000", resultMsg: "OK" },
      body: {
        items: items.length ? { item: items } : "",
        totalCount: items.length,
        pageNo: 1,
        numOfRows: items.length,
      },
    },
  };
}

async function withFetch(fetchImpl, run) {
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.KTO_SERVICE_KEY;
  process.env.KTO_SERVICE_KEY = "concurrency-test-key";
  globalThis.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.KTO_SERVICE_KEY;
    else process.env.KTO_SERVICE_KEY = previousKey;
  }
}

test("KTO client caps concurrent upstream requests", async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  let completed = 0;

  await withFetch(
    async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 15));
      inFlight -= 1;
      completed += 1;
      return new Response(JSON.stringify(ktoEnvelope([{ contentid: "1" }])), {
        status: 200,
      });
    },
    async () => {
      await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          callKto("KorService2", "detailIntro2", {
            contentId: `content-${index}`,
            contentTypeId: 14,
          }),
        ),
      );
    },
  );

  assert.equal(completed, 12, "every request still runs");
  assert.ok(
    peakInFlight <= 3,
    `at most three concurrent upstream calls, saw ${peakInFlight}`,
  );
  assert.ok(peakInFlight > 1, "requests are not fully serialised");
});

/* A leaked slot would wedge the client after enough failures, so the release
   has to cover the throwing path too. */
test("failed requests release their concurrency slot", async () => {
  let peakInFlight = 0;
  let inFlight = 0;

  await withFetch(
    async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return new Response("upstream exploded", { status: 500 });
    },
    async () => {
      const settled = await Promise.allSettled(
        Array.from({ length: 8 }, () =>
          callKto(
            "KorService2",
            "detailIntro2",
            { contentId: "x", contentTypeId: 14 },
            { retry: false },
          ),
        ),
      );
      assert.ok(
        settled.every((entry) => entry.status === "rejected"),
        "all requests report the upstream failure",
      );
    },
  );

  assert.ok(peakInFlight <= 3, "cap holds while failing");

  /* If a slot had leaked, this follow-up would never reach the network. */
  let reached = false;
  await withFetch(
    async () => {
      reached = true;
      return new Response(JSON.stringify(ktoEnvelope([{ contentid: "2" }])), {
        status: 200,
      });
    },
    async () => {
      await callKto("KorService2", "detailIntro2", {
        contentId: "after-failures",
        contentTypeId: 14,
      });
    },
  );
  assert.ok(reached, "client still accepts work after a burst of failures");
});

/* Workers에서는 진행 중인 I/O 없이 다른 요청이 깨워 주기만 기다리는 요청이 "멈춘
   코드"로 끊긴다. 배포 런타임의 그 규칙을 Node에서 재현할 수는 없으므로, 규칙을
   만족시키는 조건 — 기다리는 동안 자기 타이머가 살아 있는가 — 를 확인한다. */
test("a queued request keeps its own timer instead of waiting only on another request", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const pollDelays = [];
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  let started = 0;
  globalThis.setTimeout = (callback, delay, ...args) => {
    pollDelays.push(delay);
    return originalSetTimeout(callback, delay, ...args);
  };
  try {
    await withFetch(
      async () => {
        started += 1;
        await gate;
        return new Response(
          JSON.stringify(ktoEnvelope([{ contentid: "1" }])),
          { status: 200 },
        );
      },
      async () => {
        const calls = Array.from({ length: 4 }, (_, index) =>
          callKto("KorService2", "detailIntro2", {
            contentId: `queued-${index}`,
            contentTypeId: 14,
          }),
        );
        await new Promise((resolve) => originalSetTimeout(resolve, 10));
        assert.equal(started, 3, "네 번째는 자리를 기다린다");
        assert.ok(
          pollDelays.some((delay) => delay > 0 && delay <= 100),
          "기다리는 요청이 자기 타이머를 갖고 있지 않다",
        );
        unblock();
        await Promise.all(calls);
        assert.equal(started, 4);
      },
    );
  } finally {
    globalThis.setTimeout = originalSetTimeout;
  }
});

/* 취소된 요청은 자리를 돌려주지 못할 수 있다. 그래도 만료되면 다시 쓸 수 있어야
   한다. 숫자로만 세던 때는 세 번이면 모든 조회가 멈췄다. */
test("a slot abandoned by a cancelled request is reclaimed after its lease", async () => {
  const originalNow = Date.now;
  let offset = 0;
  Date.now = () => originalNow() + offset;
  try {
    let abandoned = 0;
    await withFetch(
      () => {
        abandoned += 1;
        return new Promise(() => {});
      },
      async () => {
        for (let index = 0; index < 3; index += 1) {
          void callKto(
            "KorService2",
            "detailIntro2",
            { contentId: `abandoned-${index}`, contentTypeId: 14 },
            { retry: false, timeoutMs: 1_000 },
          );
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(abandoned, 3);
      },
    );
    offset = 60_000;
    let reached = false;
    await withFetch(
      async () => {
        reached = true;
        return new Response(
          JSON.stringify(ktoEnvelope([{ contentid: "2" }])),
          { status: 200 },
        );
      },
      () =>
        callKto("KorService2", "detailIntro2", {
          contentId: "after-abandoned",
          contentTypeId: 14,
        }),
    );
    assert.ok(reached);
  } finally {
    Date.now = originalNow;
  }
});

/* 월 단위 데이터셋은 지난달이 아직 발행되지 않을 수 있다. 실측에서 8월 초의
   최신 기준월은 202606이었고 202607은 모든 지표가 0건이었다. 점검이 기준월
   하나만 보고 끝내면 발행 지연이 데이터 공백으로 보고되어, 화면에는 공사
   8종 중 5종이 `데이터 없음`으로 남는다. */
test("the health check looks past a base month the portal has not published yet", async () => {
  const { checkAllKtoServices } = await import("../lib/kto/health.ts");
  const requestedMonths = new Set();
  /* 지난달은 아직 발행되지 않았고 그 전달까지만 있는 상황. 달을 숫자로 박아 두면
     점검이 되돌아보는 범위를 벗어나는 순간 코드가 멀쩡해도 실패한다. 실제로
     `202606`으로 적어 둔 것이 2026년 가을부터 깨져 있었다. */
  const [koreaYear, koreaMonth] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .split("-")
    .map(Number);
  const published = new Date(Date.UTC(koreaYear, koreaMonth - 1 - 2, 1));
  const publishedMonth = `${published.getUTCFullYear()}${String(published.getUTCMonth() + 1).padStart(2, "0")}`;

  await withFetch(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const baseYm = url.searchParams.get("baseYm");
    if (baseYm) requestedMonths.add(baseYm);

    if (url.pathname.includes("ldongCode2")) {
      return new Response(
        JSON.stringify(ktoEnvelope([{ code: "110", name: "종로구" }])),
        { status: 200 },
      );
    }
    if (url.pathname.includes("tatsCnctrRatedList")) {
      return new Response(
        JSON.stringify(ktoEnvelope([{ tAtsCd: "x", baseYmd: "20260804" }])),
        { status: 200 },
      );
    }
    /* 발행된 달에만 행이 있다. 그 이후 달은 정상 응답에 0건이다. */
    return new Response(
      JSON.stringify(
        baseYm === publishedMonth
          ? ktoEnvelope([{ baseYm, areaCd: "11", signguCd: "11110" }])
          : ktoEnvelope([]),
      ),
      { status: 200 },
    );
  }, async () => {
    const result = await checkAllKtoServices();

    assert.equal(result.sources.length, 8);
    const notLive = result.sources.filter((source) => source.status !== "live");
    assert.deepEqual(
      notLive.map((source) => `${source.apiName}:${source.status}`),
      [],
      "발행된 달에 데이터가 있으면 8종이 모두 live여야 한다",
    );
    assert.equal(result.overall, "ready");
    /* 지난달을 먼저 묻고, 비어 있을 때만 이전 달로 물러난다. */
    assert.ok(requestedMonths.size > 1, "기준월 하나만 조회하고 끝내면 안 된다");
    assert.ok(requestedMonths.has(publishedMonth));
  });
});

test("a genuinely empty dataset is still reported as empty, not retried forever", async () => {
  const { checkAllKtoServices } = await import("../lib/kto/health.ts");
  const monthsPerService = new Map();

  await withFetch(async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const baseYm = url.searchParams.get("baseYm");
    if (baseYm) {
      const key = url.pathname.split("/")[2];
      monthsPerService.set(key, (monthsPerService.get(key) ?? 0) + 1);
    }
    if (url.pathname.includes("ldongCode2")) {
      return new Response(
        JSON.stringify(ktoEnvelope([{ code: "110", name: "종로구" }])),
        { status: 200 },
      );
    }
    if (url.pathname.includes("tatsCnctrRatedList")) {
      return new Response(JSON.stringify(ktoEnvelope([{ tAtsCd: "x" }])), {
        status: 200,
      });
    }
    return new Response(JSON.stringify(ktoEnvelope([])), { status: 200 });
  }, async () => {
    const result = await checkAllKtoServices();
    const empties = result.sources.filter((source) => source.status === "empty");
    assert.ok(empties.length > 0, "데이터가 정말 없으면 empty로 남아야 한다");
    /* 창은 유한하다. 무한히 과거로 내려가며 쿼터를 태우지 않는다. */
    for (const [service, calls] of monthsPerService) {
      assert.ok(calls <= 3, `${service}가 기준월을 ${calls}번 조회했다`);
    }
  });
});
