import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

register(new URL("./alias-loader.mjs", import.meta.url));

const src = (relative) => readFile(new URL(relative, import.meta.url), "utf8");
const audit = {
  service: "KorService2",
  operation: "detailIntro2",
  status: "live",
  calledAt: "2026-12-21T00:00:00.000Z",
  responseMs: 1,
  resultCount: 1,
  totalCount: 1,
};

/* 2026-12-21 배포본을 여행자로 써 보며 찾은 것들. 모두 화면에 실제로 나왔다. */

test("외부인이 들어갈 수 없는 곳을 추천하지 않는다", async () => {
  const { evaluateAvailabilityItem, visitorAccess } = await import(
    "../lib/kto/availability.ts"
  );
  /* 실측: 운영시간이 24시간이라는 이유로 `운영 확인`이 붙어 추천됐다. */
  const campus = {
    contenttypeid: "14",
    usetimeculture: "24시간 ※ 내부인만 이용 가능",
    restdateculture: "연중무휴",
  };
  assert.equal(visitorAccess(campus), "not_admitted");
  const evidence = evaluateAvailabilityItem(campus, audit);
  assert.equal(evidence.status, "confirmed_closed");
  assert.match(evidence.note, /외부 방문객은 이용할 수 없습니다/);

  /* 건물 전체가 아니라 한 부분의 제한이면 막지 않는다. */
  assert.equal(
    visitorAccess({ usetimeculture: "09:00~18:00 ※ 3층 열람실은 회원만 이용 가능" }),
    undefined,
  );
  /* 때에 따라 달라지는 제한은 "운영 확인"이라고도, "불가"라고도 하지 않는다. */
  assert.equal(
    visitorAccess({ usetimeculture: "24시간 ※ 평일은 내부인만 이용 가능" }),
    "conditional",
  );
  /* 요금 안내를 출입 제한으로 읽지 않는다. */
  assert.equal(
    visitorAccess({ usetimeculture: "09:00~18:00 ※ 회원만 이용 요금 할인" }),
    undefined,
  );
  assert.equal(visitorAccess({ usetimeculture: "09:00~18:00" }), undefined);
});

test("출입 제한 사유를 모든 화면이 사람 말로 옮긴다", async () => {
  assert.match(await src("../lib/recovery/types.ts"), /"VISITORS_NOT_ADMITTED"/);
  for (const file of [
    "../app/DiscoverWindowPanel.tsx",
    "../app/flow/FlowApp.tsx",
    "../app/policy/PolicyFlow.tsx",
    "../lib/insights/regional-gaps.ts",
  ]) {
    assert.match(
      await src(file),
      /VISITORS_NOT_ADMITTED: /,
      `${file}에 사유 문구가 없다`,
    );
  }
});

test("'가장'이라는 이름표는 화면의 다른 카드가 반례가 되지 않을 때만 붙는다", async () => {
  const { closestLabel, travelBurdenLabel, spareTimeLabel } = await import(
    "../lib/recovery/strategy-labels.ts"
  );
  const near = {
    legMinutes: 17,
    distanceMeters: 1_100,
    totalMinutes: 60,
    bufferMinutes: 20,
  };
  const far = {
    legMinutes: 30,
    distanceMeters: 2_000,
    totalMinutes: 45,
    bufferMinutes: 40,
  };
  const pool = [near, far];

  /* 실측: 17분 거리 후보가 함께 있는데 30분 거리 카드에 붙었다. */
  assert.doesNotMatch(closestLabel(far, pool, true).ko, /가장 가까운/);
  assert.match(closestLabel(near, pool, true).ko, /가장 가까운/);
  assert.match(closestLabel(far, pool, true).ko, /이동이 가장 짧은/);
  assert.doesNotMatch(travelBurdenLabel(far, pool).ko, /가장/);
  assert.match(spareTimeLabel(far, pool).ko, /여유가 가장 많은/);
  assert.doesNotMatch(spareTimeLabel(near, pool).ko, /가장/);

  /* 시간은 짧지만 거리가 더 먼 경우에도 "가장 가깝다"고 하지 않는다. */
  const quickButFar = { ...near, legMinutes: 10, distanceMeters: 5_000 };
  assert.doesNotMatch(
    closestLabel(quickButFar, [near, quickButFar], false).ko,
    /가장 가까운/,
  );
  /* 약속이 없으면 여유를 지어내지 않는다. */
  assert.doesNotMatch(
    spareTimeLabel({ ...near, bufferMinutes: undefined }, pool).ko,
    /여유/,
  );
});

test("조회 방식은 접고, 판단이 달라질 안내는 펼쳐 둔다", async () => {
  const { splitSearchNotes } = await import("../lib/text/search-notes.ts");
  const process = [
    "후보 탐색은 한국관광공사가 제공하는 관광정보의 최대 검색 범위 20km 안에서 수행합니다.",
    "도보로 남은 시간 안에 다녀올 수 있는 범위인 반경 4.2km 안에서 후보를 찾았습니다. 그보다 먼 곳은 어떤 경로로도 이 시간 안에 다녀올 수 없어 조회하지 않았습니다.",
    "공사 API가 알린 1,204건 중 중복을 제외한 300건을 응답 시간·호출량 예산 안에서 탐색했습니다.",
    "후보 12곳의 운영시간은 이미 받아 둔 공식 원문으로 판정했습니다.",
    "후보 3곳의 이동 경로는 같은 출발 구역에서 이미 측정해 둔 실제 도보 경로를 사용했습니다.",
    "한 요청에 허용된 외부 조회 횟수 안에서 20곳을 조회해 7곳이 실제 경로·운영시간을 통과했습니다.",
  ];
  const caution = [
    "후보 2곳의 기상 예보를 따로 확인하지 못해 출발지 예보로 판단했습니다. 거리가 멀면 실제 날씨가 다를 수 있습니다.",
    "무장애여행정보를 검증하지 못해 접근성 조건 후보를 자동 통과시키지 않았습니다.",
    "나중에 새로 생긴, 이 목록이 모르는 경고",
  ];
  const split = splitSearchNotes([...process, ...caution]);
  assert.deepEqual(split.process, process);
  assert.deepEqual(split.caution, caution);
  assert.deepEqual(splitSearchNotes(undefined), { caution: [], process: [] });

  /* 접는 문장은 엔진이 실제로 쓰는 문장이어야 한다. 엔진 문구가 바뀌면 접히지
     않고 펼쳐지므로 안전하지만, 바뀐 줄은 여기서 알아챈다. */
  const engine = await src("../lib/recovery/engine.ts");
  for (const fragment of [
    "후보 탐색은 한국관광공사가 제공하는",
    "km 안에서 후보를 찾았습니다",
    "공사 API가 알린 ",
    "행사·공연·축제는 기간이 있는 콘텐츠라",
    "고른 관광 분류에 맞지 않는 ",
    "곳의 이동 경로는 같은 출발 구역에서",
    "곳의 운영시간은 이미 받아 둔 공식 원문으로",
    "허용된 외부 조회 횟수 안에서 ${attemptedCandidates}곳을 조회해",
  ]) {
    assert.ok(engine.includes(fragment), `엔진 문구가 바뀌었다: ${fragment}`);
  }
});

test("일정 확인 화면에서 시각·잠금·장소를 고칠 수 있다", async () => {
  const wizard = await src("../app/plan/PlanWizard.tsx");
  /* 예전에는 코스를 담으면 "다음 화면에서 시각을 고칠 수 있어요"라고 안내한 뒤
     고칠 수 없는 목록을 보여 줬다. */
  const confirm = wizard.slice(wizard.indexOf("이렇게 등록할까요?"));
  assert.match(confirm, /changeEntry\(entryIndex, \{ time: event\.target\.value \}\)/);
  assert.match(confirm, /changeEntry\(entryIndex, \{ locked: !entry\.locked \}\)/);
  assert.match(confirm, /removeEntry\(entryIndex\)/);
  assert.match(confirm, /setPickedStartTime\(event\.target\.value\)/);
  /* 출발 시각을 상수로 저장하지 않는다. 오후 4시에 등록해도 09:00이었다. */
  assert.doesNotMatch(wizard, /START_TIME\}:00\+09:00/);
  assert.match(wizard, /startAt: `\$\{date\}T\$\{startTime\}:00\+09:00`/);
});

test("앱 첫 화면은 스스로 안내 창을 열지 않고, 저장 여부를 아는 대로 말한다", async () => {
  const app = await src("../app/ProductApp.tsx");
  assert.doesNotMatch(app, /localStorage\.getItem\([^)]*guide/i);
  assert.equal((app.match(/setGuideOpen\(true\)/g) ?? []).length, 2);
  assert.match(app, /data-testid="plan-branch-saved"/);
  assert.match(app, /data-testid="plan-branch-empty"/);
  assert.match(app, /\{!journeyPlan && \(\s*<p className="hero-promise">/);
});

test("모든 여행자 화면에 본문 표식과 건너뛰기 대상이 있다", async () => {
  for (const file of ["../app/plan/page.tsx", "../app/flow/page.tsx", "../app/page.tsx"]) {
    assert.match(await src(file), /<main[^>]*id="main-content"[^>]*tabIndex=\{-1\}/, file);
  }
  /* 지금 단계를 경고색으로 칠하지 않는다. */
  const css = await src("../app/globals.css");
  const rule = css.slice(css.indexOf(".journey-steps .is-current > b {"));
  assert.match(rule.slice(0, 120), /background: var\(--accent\);/);
});
