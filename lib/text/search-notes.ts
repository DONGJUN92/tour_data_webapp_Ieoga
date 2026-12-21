/* 조회 결과에 딸려 오는 안내를 두 갈래로 나눈다.
 *
 *  - caution: 결과를 읽을 때 알아야 하는 것. "출발지 예보로 판단했다", "접근성을
 *    확인하지 못했다"처럼 여행자의 판단이 달라질 수 있는 문장이다. 늘 펼쳐 둔다.
 *  - process: 우리가 어떻게 찾았는지. 반경·호출 수·사본 사용처럼 감출 이유는
 *    없지만 갈 곳을 고르는 데는 쓰이지 않는 문장이다. 접어 둔다.
 *
 * 모르는 문장은 caution이다. 새 경고가 생겼을 때 여기 적는 것을 잊어도 접히지
 * 않게 하려는 것이다 — 접어야 할 것이 펼쳐진 것은 번거로움이지만, 반대는 사고다. */
const PROCESS_NOTES: readonly RegExp[] = [
  /^후보 탐색은 한국관광공사가 제공하는/,
  /범위인 반경 [\d.]+km 안에서 후보를 찾았습니다/,
  /^공사 API가 알린 [\d,]+건 중/,
  /^행사·공연·축제는 기간이 있는 콘텐츠라/,
  /^이 지역의 행사 [\d,]+건 중 가나다순/,
  /^고른 관광 분류에 맞지 않는 [\d,]+곳은/,
  /^후보 [\d,]+곳의 이동 경로는 같은 출발 구역에서/,
  /^후보 [\d,]+곳의 운영시간은 이미 받아 둔 공식 원문으로/,
  /허용된 외부 조회 횟수 안에서 [\d,]+곳을 조회해/,
  /^응답 시간 예산 안에서 [\d,]+곳을 조회해/,
];

export function splitSearchNotes(warnings: readonly string[] | undefined): {
  caution: string[];
  process: string[];
} {
  const caution: string[] = [];
  const process: string[] = [];
  for (const warning of warnings ?? []) {
    (PROCESS_NOTES.some((pattern) => pattern.test(warning))
      ? process
      : caution
    ).push(warning);
  }
  return { caution, process };
}
