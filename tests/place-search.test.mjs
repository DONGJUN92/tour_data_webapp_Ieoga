import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

register(new URL("./alias-loader.mjs", import.meta.url));

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const { searchPlaces } = await import("../lib/location/place-search.ts");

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

async function withProviderEnv(fetchImpl, run) {
  const originalFetch = globalThis.fetch;
  const previous = {
    kto: process.env.KTO_SERVICE_KEY,
    kakao: process.env.KAKAO_REST_API_KEY,
    forward: process.env.FORWARD_GEOCODE_URL,
  };
  process.env.KTO_SERVICE_KEY = "place-search-test-key";
  process.env.FORWARD_GEOCODE_URL =
    "https://managed-geocoder.test/search";
  globalThis.fetch = fetchImpl;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
    for (const [name, value] of [
      ["KTO_SERVICE_KEY", previous.kto],
      ["KAKAO_REST_API_KEY", previous.kakao],
      ["FORWARD_GEOCODE_URL", previous.forward],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("a strong KTO match remains the primary saved-stop result", async () => {
  const calls = [];
  const result = await withProviderEnv(
    async (input) => {
      calls.push(String(input));
      return new Response(
        JSON.stringify(
          ktoEnvelope([
            {
              contentid: "kto-1",
              contenttypeid: "12",
              title: "국립현대미술관 서울",
              addr1: "서울 종로구 삼청로 30",
              mapy: "37.5786",
              mapx: "126.9801",
              lDongRegnCd: "11",
              lDongSignguCd: "11010",
            },
          ]),
        ),
        { status: 200 },
      );
    },
    () =>
      searchPlaces({
        keyword: "국립현대미술관 서울",
        purpose: "saved_stop",
        fallback: "auto",
      }),
  );

  assert.equal(result.usedFallback, false);
  assert.equal(result.places[0].provider, "kto");
  assert.equal(result.places[0].retention, "persistable");
  assert.equal(calls.length, 1);
});

test("saved-stop search falls back to a persistable forward geocoder", async () => {
  const result = await withProviderEnv(
    async (input) => {
      const url = String(input);
      if (url.includes("apis.data.go.kr")) {
        return new Response(JSON.stringify(ktoEnvelope([])), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify([
          {
            place_id: 991,
            name: "광화문 D타워",
            display_name: "광화문 D타워, 종로구, 서울",
            lat: "37.5713",
            lon: "126.9788",
            address: { building: "광화문 D타워" },
          },
        ]),
        { status: 200 },
      );
    },
    () =>
      searchPlaces({
        keyword: "광화문 D타워",
        purpose: "saved_stop",
        fallback: "auto",
      }),
  );

  assert.equal(result.usedFallback, true);
  assert.equal(result.fallbackProvider, "forward_geocoder");
  assert.equal(result.places[0].retention, "persistable");
  assert.equal(result.places[0].title, "광화문 D타워");
});

/* 실측(2026-12-21): 화면이 예시로 든 `부산역`을 찾으면 역은 없고 그 이름을 딴
   식당가와 매장만 나왔다. 공사 목록에 비슷한 이름이 있다는 이유로 보조 검색을
   건너뛰었기 때문이다. */
test("a namesake shop never hides the station the traveller asked for", async () => {
  const originalKakao = process.env.KAKAO_REST_API_KEY;
  process.env.KAKAO_REST_API_KEY = "kakao-test-key";
  const kto = (contentid, contenttypeid, title, addr1, mapx, mapy) => ({
    contentid,
    contenttypeid,
    title,
    addr1,
    mapx,
    mapy,
  });
  const kakao = (id, place_name, category_name, category_group_code, x, y) => ({
    id,
    place_name,
    category_name,
    category_group_code,
    road_address_name: "부산 동구 중앙대로 206",
    x,
    y,
    place_url: `https://place.map.kakao.com/${id}`,
  });
  const search = (keyword, official, documents) =>
    withProviderEnv(
      async (input) =>
        new Response(
          JSON.stringify(
            String(input).includes("apis.data.go.kr")
              ? ktoEnvelope(official)
              : { documents },
          ),
          { status: 200 },
        ),
      () =>
        searchPlaces({ keyword, purpose: "current_origin", fallback: "auto" }),
    );
  try {
    const station = await search(
      "부산역",
      [
        kto("1", "39", "부산역 식당가", "부산광역시 동구", "129.0403", "35.1151"),
        kto("2", "38", "올리브영 부산역점", "부산광역시 동구", "129.0390", "35.1140"),
      ],
      [
        kakao("10", "부산역", "교통,수송 > 기차,철도 > 기차역", "", "129.0415", "35.1152"),
      ],
    );
    assert.equal(station.places[0].title, "부산역");
    assert.ok(
      station.places.every((place) => !("kind" in place)),
      "순위에만 쓰는 값이 응답에 새어 나간다",
    );

    /* 등록명이 검색어와 다른 공항도 같은 이름을 딴 가게보다 앞선다. */
    const airport = await search(
      "김포공항",
      [kto("3", "38", "김포공항 면세점", "서울특별시 강서구", "126.8020", "37.5580")],
      [
        kakao("11", "김포국제공항", "교통,수송 > 교통시설 > 공항", "", "126.7942", "37.5586"),
      ],
    );
    assert.equal(airport.places[0].title, "김포국제공항");

    /* 앞에 지역명이 붙은 공식 명소는 바로 그곳이다. 이름을 딴 숙소가 아니다. */
    const pavilion = await search(
      "경포대",
      [
        kto("4", "32", "경포대별장", "강원특별자치도 강릉시", "128.9000", "37.8000"),
        kto("5", "12", "강릉 경포대", "강원특별자치도 강릉시 경포로 365", "128.8960", "37.7950"),
      ],
      [],
    );
    assert.equal(pavilion.places[0].title, "강릉 경포대");
  } finally {
    if (originalKakao === undefined) delete process.env.KAKAO_REST_API_KEY;
    else process.env.KAKAO_REST_API_KEY = originalKakao;
  }
});

test("current-origin search uses Kakao only as an ephemeral fallback", async () => {
  const originalKakao = process.env.KAKAO_REST_API_KEY;
  process.env.KAKAO_REST_API_KEY = "kakao-test-key";
  try {
    const result = await withProviderEnv(
      async (input, init) => {
        const url = String(input);
        if (url.includes("apis.data.go.kr")) {
          return new Response(JSON.stringify(ktoEnvelope([])), {
            status: 200,
          });
        }
        assert.match(init?.headers?.Authorization ?? "", /^KakaoAK /);
        return new Response(
          JSON.stringify({
            documents: [
              {
                id: "kakao-1",
                place_name: "서울역",
                road_address_name: "서울 용산구 한강대로 405",
                x: "126.9707",
                y: "37.5547",
                place_url: "https://place.map.kakao.com/1",
              },
            ],
          }),
          { status: 200 },
        );
      },
      () =>
        searchPlaces({
          keyword: "서울역",
          purpose: "current_origin",
          fallback: "force",
        }),
    );

    assert.equal(result.fallbackProvider, "kakao_local");
    const kakao = result.places.find(
      (place) => place.provider === "kakao_local",
    );
    assert.ok(kakao);
    assert.equal(kakao.retention, "ephemeral");
  } finally {
    if (originalKakao === undefined) {
      delete process.env.KAKAO_REST_API_KEY;
    } else {
      process.env.KAKAO_REST_API_KEY = originalKakao;
    }
  }
});

test("blank, null and out-of-domain official coordinates are rejected", async () => {
  const result = await withProviderEnv(
    async () =>
      new Response(
        JSON.stringify(
          ktoEnvelope([
            {
              contentid: "blank-coordinate",
              contenttypeid: "12",
              title: "빈 좌표 장소",
              mapy: null,
              mapx: "",
            },
            {
              contentid: "zero-coordinate",
              contenttypeid: "12",
              title: "영점 좌표 장소",
              mapy: "0",
              mapx: "0",
            },
            {
              contentid: "valid-coordinate",
              contenttypeid: "14",
              title: "검증 좌표 문화관",
              addr1: "서울특별시",
              mapy: "37.57",
              mapx: "126.98",
            },
          ]),
        ),
        { status: 200 },
      ),
    () =>
      searchPlaces({
        keyword: "검증 좌표 문화관",
        purpose: "saved_stop",
        fallback: "auto",
      }),
  );

  assert.deepEqual(
    result.places.map((place) => place.providerId),
    ["valid-coordinate"],
  );
});

test("place query never coerces blank coordinates to zero", async () => {
  const { placeSearchQuerySchema } = await import(
    "../lib/location/place-query.ts"
  );
  assert.equal(
    placeSearchQuerySchema.safeParse({
      keyword: "광화문",
      purpose: "current_origin",
      fallback: "auto",
      latitude: "",
      longitude: "",
    }).success,
    false,
  );
  assert.equal(
    placeSearchQuerySchema.safeParse({
      keyword: "광화문",
      purpose: "current_origin",
      fallback: "auto",
      latitude: undefined,
      longitude: undefined,
    }).success,
    true,
  );
  assert.equal(
    placeSearchQuerySchema.safeParse({
      keyword: "광화문",
      purpose: "current_origin",
      fallback: "auto",
      areaCode: "11",
      sigunguCode: "26110",
    }).success,
    false,
  );
  assert.equal(
    placeSearchQuerySchema.safeParse({
      keyword: "광화문",
      purpose: "saved_stop",
      fallback: "auto",
      areaCode: "99",
    }).success,
    false,
  );
  assert.equal(
    placeSearchQuerySchema.safeParse({
      keyword: "광화문",
      purpose: "saved_stop",
      fallback: "auto",
      sigunguCode: "11110",
    }).success,
    false,
  );
});

test("all place keywords and current-origin coordinates are accepted only in JSON POST and costly searches fail closed", async () => {
  const [placeRoute, recoverRoute, limiter, discover, product, picker] = await Promise.all([
    readFile(
      path.join(ROOT, "app/api/v1/places/search/route.ts"),
      "utf8",
    ),
    readFile(path.join(ROOT, "app/api/v1/recover/route.ts"), "utf8"),
    readFile(path.join(ROOT, "lib/durable-rate-limit.ts"), "utf8"),
    readFile(path.join(ROOT, "app/DiscoverWindowPanel.tsx"), "utf8"),
    readFile(path.join(ROOT, "app/ProductApp.tsx"), "utf8"),
    readFile(path.join(ROOT, "app/ManualLocationPicker.tsx"), "utf8"),
  ]);
  assert.match(placeRoute, /SENSITIVE_QUERY_PARAMETERS_FORBIDDEN/);
  assert.match(placeRoute, /status: 405/);
  assert.match(placeRoute, /Allow", "POST"/);
  assert.match(placeRoute, /JSON_CONTENT_TYPE_REQUIRED/);
  assert.match(placeRoute, /export async function POST[\s\S]*request\.json\(\)/);
  assert.match(placeRoute, /allowDurableRequest\(/);
  assert.match(placeRoute, /isKnownAdministrativeScope\(/);
  assert.match(placeRoute, /UNKNOWN_REGION_SCOPE/);
  assert.match(placeRoute, /REGION_REFERENCE_UNAVAILABLE/);
  assert.match(recoverRoute, /allowDurableRequest\(/);
  assert.match(limiter, /unavailable:\s*true/);
  assert.match(limiter, /allowed:\s*false/);
  for (const source of [discover, product, picker]) {
    assert.doesNotMatch(source, /\/api\/v1\/places\/search\?/);
  }
  assert.match(
    discover,
    /fetchJson\("\/api\/v1\/places\/search",\s*\{[\s\S]*method: "POST"/,
  );
  assert.match(
    product,
    /fetchJson\("\/api\/v1\/places\/search",\s*\{[\s\S]*method: "POST"/,
  );
});

test("normal UI has one purpose-aware POST place picker and no coordinate fields", async () => {
  const [product, picker, wizard] = await Promise.all([
    readFile(path.join(ROOT, "app/ProductApp.tsx"), "utf8"),
    readFile(path.join(ROOT, "app/ManualLocationPicker.tsx"), "utf8"),
    readFile(path.join(ROOT, "app/plan/PlanWizard.tsx"), "utf8"),
  ]);
  assert.doesNotMatch(product, /좌표 직접 입력|placeholder="37\.5665"|placeholder="126\.9780"/);
  assert.match(picker, /purpose\?: "current_origin" \| "saved_stop"/);
  assert.match(picker, /purpose = "current_origin"/);
  assert.match(picker, /postJson\("\/api\/v1\/places\/search"/);
  assert.doesNotMatch(picker, /\/api\/v1\/places\/search\?/);
  assert.equal((wizard.match(/purpose="saved_stop"/g) ?? []).length, 2);
  assert.equal((product.match(/<ManualLocationPicker/g) ?? []).length, 1);
});
