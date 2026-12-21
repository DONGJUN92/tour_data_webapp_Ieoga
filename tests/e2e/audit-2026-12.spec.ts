import { expect, test, type Page } from "@playwright/test";

/* 2026-12-21 배포본을 여행자로 써 보며 찾은 문제들의 회귀 검사. */

const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

async function withoutSavedTrips(page: Page) {
  await page.route("**/api/v1/itineraries", (route) =>
    route.fulfill(json({ itineraries: [] })),
  );
  await page.route("**/api/v1/journey/active", (route) =>
    route.fulfill(json({ execution: null })),
  );
}

function place(title: string, latitude: number, longitude: number) {
  return {
    provider: "kto",
    title,
    address: "서울특별시 종로구",
    latitude,
    longitude,
    regionCode: "11",
    districtCode: "11110",
    sourceLabel: "한국관광공사 국문 관광정보",
    retention: "persistable",
  };
}

test("지도 타일 요청은 사이트 주소를 알리고, 그 밖의 것은 알리지 않는다", async ({
  page,
  baseURL,
}) => {
  /* 지도 서버는 출처를 알리지 않은 요청에 "Access blocked" 그림을 200으로 준다.
     그래서 그림이 왔는지가 아니라 무엇을 보냈는지를 본다. 실제 지도 서버는 부르지
     않는다. */
  const referers: (string | undefined)[] = [];
  await page.route("https://tile.openstreetmap.org/**", async (route) => {
    referers.push((await route.request().allHeaders()).referer);
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    });
  });
  await withoutSavedTrips(page);
  await page.route("**/api/v1/places/search", (route) =>
    route.fulfill(json({ places: [place("경복궁", 37.5796, 126.977)] })),
  );
  await page.route(/\/api\/v1\/recover$/, async (route) => {
    const { openWindow } = route.request().postDataJSON() as {
      openWindow: { departureAt?: string; availableUntil: string; plannedStayMinutes: number };
    };
    const start = Date.parse(openWindow.departureAt ?? new Date().toISOString());
    await route.fulfill(
      json({
        requestId: "audit-map",
        status: "verified",
        generatedAt: new Date().toISOString(),
        referenceTime: { mode: "live", at: new Date(start).toISOString() },
        rejectedCount: 0,
        rejectionSummary: [],
        warnings: [
          "후보 탐색은 한국관광공사가 제공하는 관광정보의 최대 검색 범위 20km 안에서 수행합니다.",
          "후보 1곳의 기상 예보를 따로 확인하지 못해 출발지 예보로 판단했습니다. 거리가 멀면 실제 날씨가 다를 수 있습니다.",
        ],
        sourceLedger: [],
        options: [
          {
            id: "gallery",
            contentId: "gallery",
            title: "지도 확인용 미술관",
            address: "서울특별시 종로구",
            latitude: 37.5725,
            longitude: 126.985,
            score: 90,
            distanceMeters: 1_250,
            estimatedTravelMinutes: 18,
            tourismCategory: {
              code: "CULTURE",
              labelKo: "문화",
              labelEn: "Culture",
              source: "KorService2.lclsSystm2",
            },
            availability: {
              status: "confirmed_open",
              checkedAt: new Date().toISOString(),
            },
            confirmationRequired: false,
            evidenceGaps: [],
            why: [],
            routeGeometry: [
              { latitude: 37.5796, longitude: 126.977 },
              { latitude: 37.576, longitude: 126.981 },
              { latitude: 37.5725, longitude: 126.985 },
            ],
            scheduleDiff: {
              mode: "open_window",
              replacementNode: {
                id: "gallery-visit",
                title: "지도 확인용 미술관",
                startAt: new Date(start + 18 * 60_000).toISOString(),
                endAt: new Date(start + 65 * 60_000).toISOString(),
              },
              openWindow: {
                windowStartAt: new Date(start).toISOString(),
                windowEndAt: openWindow.availableUntil,
                windowMinutes: 120,
                travelToMinutes: 18,
                plannedStayMinutes: 60,
                appliedStayMinutes: 47,
                returnMinutes: 18,
                returnBasis: "origin_return_route",
                returnProvider: "tmap_pedestrian",
                requiredBufferMinutes: 15,
                leftoverMinutes: 37,
                status: "fits",
              },
            },
            continuityProof: { routeEvidence: { provider: "tmap_pedestrian" } },
          },
        ],
      }),
    );
  });

  await page.goto("/app?view=discover", { waitUntil: "domcontentloaded" });
  /* 화면 코드가 붙기 전에 누른 클릭은 사라진다. 바뀔 때까지 다시 누른다. */
  await expect(async () => {
    await page
      .getByRole("button", { name: "위치 권한 없이 직접 입력" })
      .click({ timeout: 1_000 });
    await expect(page.getByTestId("manual-picker-keyword")).toBeVisible({
      timeout: 500,
    });
  }).toPass();
  await page.getByTestId("manual-picker-keyword").fill("경복궁");
  await page.getByTestId("manual-picker-search").click();
  await page.getByRole("button", { name: /경복궁/ }).first().click();
  await page.getByRole("button", { name: /다녀올 수 있는 곳 찾기/ }).click();

  const card = page.getByTestId("discover-option").first();
  await expect(card).toBeVisible();
  const tiles = card.locator('img[src^="https://tile.openstreetmap.org/"]');
  await expect(tiles.first()).toBeAttached();
  await expect
    .poll(async () => referers.length >= (await tiles.count()) && referers.length)
    .toBeGreaterThan(0);
  expect([...new Set(referers)]).toEqual([`${new URL(baseURL!).origin}/`]);

  /* 결과는 화면 안에서 시작한다. 단추를 눌러도 아무 일도 없는 것처럼 보이던 문제. */
  await expect(card).toBeInViewport();
  /* 체류를 줄였다는 안내가 시각 칸을 밀어 "도착"이 한 글자씩 꺾이던 문제. */
  const arrival = card.getByText(/도착$/).first();
  const box = await arrival.boundingBox();
  expect(box!.height).toBeLessThan(60);

  /* 조회 방식은 접고, 판단이 달라질 안내는 펼쳐 둔다. */
  await expect(page.getByText(/실제 날씨가 다를 수 있습니다/)).toBeVisible();
  await expect(page.getByText(/최대 검색 범위 20km/)).toBeHidden();
});

test("일정 확인 화면에서 시각을 바꾸면 순서가 맞춰지고, 뺄 수도 있다", async ({
  page,
}) => {
  const places = [
    place("경복궁", 37.5796, 126.977),
    place("국립고궁박물관", 37.5765, 126.975),
    place("덕수궁", 37.5658, 126.9752),
  ];
  let saved: Record<string, unknown> | undefined;
  await page.route("**/api/v1/places/search", (route) => {
    const { keyword } = route.request().postDataJSON() as { keyword: string };
    return route.fulfill(
      json({ places: places.filter((entry) => entry.title === keyword) }),
    );
  });
  await page.route("**/api/v1/itineraries", (route) => {
    saved = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill(
      json({ itinerary: { id: "audit-plan" }, id: "audit-plan" }, 201),
    );
  });

  const pick = async (title: string) => {
    await page.getByTestId("manual-picker-keyword").fill(title);
    await page.getByTestId("manual-picker-search").click();
    await page
      .getByRole("button", { name: new RegExp(title) })
      .first()
      .click();
  };

  await page.goto("/plan", { waitUntil: "domcontentloaded" });
  /* 언어 단추가 반응하면 화면이 준비된 것이다. 그 전에 적은 날짜는 지워진다. */
  await expect(async () => {
    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 500 });
  }).toPass();
  await page.getByRole("button", { name: "KO", exact: true }).click();
  await page.getByLabel(/여행 날짜|날짜/).first().fill("2099-01-05");
  await page.getByRole("button", { name: "다음", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "어디서 시작하세요?" }),
  ).toBeFocused();
  await pick("경복궁");
  await pick("국립고궁박물관");
  await page.getByRole("button", { name: "이 곳을 일정에 담기" }).click();
  await pick("덕수궁");
  await page.getByLabel(/몇 시/).first().selectOption("16:00");
  await page.getByRole("button", { name: "이 곳을 일정에 담기" }).click();
  await page.getByRole("button", { name: "일정 검토하기" }).click();

  const titles = () =>
    page.locator("ol > li strong").evaluateAll((nodes) =>
      nodes.map((node) => node.textContent),
    );
  expect(await titles()).toEqual(["경복궁", "국립고궁박물관", "덕수궁"]);
  await expect(page.getByLabel("경복궁 출발 시각")).toHaveValue("09:00");

  await page.getByLabel("덕수궁 시각").focus();
  await page.getByLabel("덕수궁 시각").selectOption("10:00");
  expect(await titles()).toEqual(["경복궁", "덕수궁", "국립고궁박물관"]);
  await expect(page.getByLabel("덕수궁 시각")).toBeFocused();

  /* 출발보다 이른 시각은 등록을 누르기 전에 알린다. */
  await page.getByLabel("경복궁 출발 시각").selectOption("11:00");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("경복궁 출발 시각").selectOption("08:30");
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByRole("button", { name: "국립고궁박물관 빼기" }).click();
  expect(await titles()).toEqual(["경복궁", "덕수궁"]);
  await page.getByRole("button", { name: "이 일정으로 등록" }).click();
  await expect.poll(() => JSON.stringify(saved ?? {})).toContain(
    "2099-01-05T08:30:00+09:00",
  );
  expect(JSON.stringify(saved)).toContain("2099-01-05T10:00:00+09:00");
  expect(JSON.stringify(saved)).not.toContain("국립고궁박물관");
});

test("역처럼 행정구역 코드가 없는 출발지에서도 코스를 다시 묻지 않고 찾는다", async ({
  page,
}) => {
  await page.route("**/api/v1/places/search", (route) => {
    const station: Record<string, unknown> = {
      ...place("대전역", 36.3323, 127.4342),
      provider: "kakao_local",
      sourceLabel: "카카오 로컬",
    };
    delete station.regionCode;
    delete station.districtCode;
    return route.fulfill(json({ places: [station] }));
  });
  await page.route("**/api/v1/location/resolve", (route) =>
    route.fulfill(json({ areaCode: "30", sigunguCode: "30110" })),
  );
  let courseRequest: Record<string, unknown> | undefined;
  await page.route("**/api/v1/courses", (route) => {
    courseRequest = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill(json({ status: "empty", courses: [], notes: [] }));
  });

  await page.goto("/plan", { waitUntil: "domcontentloaded" });
  await expect(async () => {
    await page
      .getByRole("button", { name: "다음", exact: true })
      .click({ timeout: 1_000 });
    await expect(page.getByTestId("manual-picker-keyword")).toBeVisible({
      timeout: 500,
    });
  }).toPass();
  await page.getByTestId("manual-picker-keyword").fill("대전역");
  await page.getByTestId("manual-picker-search").click();
  await page.getByRole("button", { name: /대전역/ }).first().click();
  const course = page.getByTestId("manual-picker-course-request");
  /* 마우스를 올리면 흰 글씨만 남아 단추 이름이 사라지던 문제. */
  await course.hover();
  await expect(course).not.toHaveCSS("color", "rgb(255, 255, 255)");
  await course.click();
  await expect.poll(() => courseRequest?.regionCode).toBe("30");
  expect(courseRequest?.districtCode).toBe("30110");
});

test("처음 온 사람의 첫 화면을 안내 창이 덮지 않는다", async ({ page }) => {
  await withoutSavedTrips(page);
  await page.goto("/app", { waitUntil: "domcontentloaded" });
  const start = page.getByTestId("plan-branch-empty");
  await expect(start).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByTestId("plan-branch-flow")).toHaveAttribute(
    "href",
    "/flow",
  );
  await page.getByTestId("plan-branch-guide").click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("바로 찾기 화면이 준비되는 순간 키보드 포커스를 빼앗지 않는다", async ({
  page,
}) => {
  /* 준비 표시가 붙는 바로 그 순간 EN에 포커스를 둔다. 제목이 다음 프레임에
     포커스를 가져가면 Enter가 아무 일도 하지 않는다. */
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (document.documentElement?.dataset.flowReady !== "true") return;
      observer.disconnect();
      [...document.querySelectorAll("button")]
        .find((button) => button.textContent?.trim() === "EN")
        ?.focus();
    }).observe(document, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-flow-ready"],
    });
  });
  await page.goto("/flow", { waitUntil: "domcontentloaded" });
  await expect(page.locator("html")).toHaveAttribute("data-flow-ready", "true");
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  const english = page.getByRole("button", { name: "EN", exact: true });
  await expect(english).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(english).toHaveAttribute("aria-pressed", "true");

  /* 단계가 바뀔 때는 여전히 새 제목으로 옮긴다. */
  await page.getByRole("button", { name: /rain/i }).first().click();
  await expect(page.locator("h1")).toBeFocused();
});

test("첫 화면의 제목이 불러오는 동안 튀지 않는다", async ({ page }) => {
  /* 확인 중 상자가 떴다 사라지면서 제목이 147px 위로 튀던 문제. */
  await withoutSavedTrips(page);
  await page.addInitScript(() => {
    const state = window as unknown as { __shift: number };
    state.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        state.__shift += (entry as unknown as { value: number }).value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  });
  await page.goto("/app", { waitUntil: "load" });
  await expect(page.getByTestId("plan-branch-empty")).toBeVisible();
  await page.waitForTimeout(500);
  expect(
    await page.evaluate(
      () => (window as unknown as { __shift: number }).__shift,
    ),
  ).toBeLessThan(0.02);
});
