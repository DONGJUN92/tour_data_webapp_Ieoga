import { getTourismIntro } from "@/lib/kto/adapters";
import type { KtoAudit, KtoItem } from "@/lib/kto/types";

/* 여행자가 그 장소에 대해 실제로 궁금해하는 것들. `detailIntro2` 한 번의 응답에
   이미 들어 있는데 예전에는 운영시간·휴무·연락처만 꺼내고 나머지를 버렸다.
   식당 카드에 대표메뉴가 없고 주차 가능 여부가 없으면, 화면은 "검증했다"는 말만
   하고 정작 갈지 말지 정하는 데 필요한 것은 주지 않는다. 추가 호출은 없다 —
   같은 응답에서 더 읽을 뿐이다. */
export type PlaceFacts = {
  /* 식당(39)의 대표메뉴·취급메뉴. */
  signatureMenu?: string;
  menu?: string;
  parking?: string;
  fee?: string;
  reservation?: string;
  creditCard?: string;
  petFriendly?: string;
  /* 숙박(32)의 입·퇴실 시각. 운영시간 대신 이 두 값이 답이다. */
  checkIn?: string;
  checkOut?: string;
  /* 행사(15) 기간. */
  eventPeriod?: string;
  /* 추천코스(25)의 공식 소요시간과 길이. 코스는 여러 지점을 잇는 경로라
     "몇 시에 여는가"가 없고, 대신 이 두 값이 갈지 말지를 정한다.
     2026-08-19 실표본 — `taketime: "7시간"`, `distance: "11.69km"`. */
  courseDuration?: string;
  courseDistance?: string;
};

export type AvailabilityEvidence = {
  status:
    | "confirmed_open"
    | "confirmed_closed"
    | "official_hours_unstructured"
    | "unknown";
  operatingHours?: string;
  restDate?: string;
  contact?: string;
  /* 운영 판정과 무관하게 늘 채운다. 문을 닫는 곳이어도 여행자는 "몇 시에 여는
     곳인지" "대표메뉴가 무엇인지"를 보고 다음 날을 고를 수 있다. */
  placeFacts?: PlaceFacts;
  checkedAt: string;
  note: string;
  /* 같은 설명의 영어 표기. 영어 화면에서 운영 판정만 한국어로 남지 않게 한다. */
  noteEn?: string;
  /* 이 판정의 **원문을 어디서 얻었는가.** 판정 자체는 어느 쪽이든 이번 요청의
     실제 체류 구간에 다시 대조해서 나온 것이지만, 원문이 이번 호출에서 온 것인지
     로컬 사본에서 온 것인지는 다른 사실이다. 여행자에게도, 원장을 읽는 사람에게도
     그 차이를 숨기지 않는다.

     사본을 쓰는 경우에도 공사가 알린 콘텐츠 수정 시각(`sourceModifiedAt`)이
     지금과 같을 때만 쓴다 — 즉 지금 다시 불러도 같은 응답이 온다는 뜻이다. */
  evidenceSource?: "live" | "snapshot";
  /* 사본을 쓴 경우, 그 원문을 받아 둔 시각과 대조에 쓴 공사의 수정 시각. */
  sourceFetchedAt?: string;
  sourceModifiedAt?: string;
  audit: KtoAudit;
};

const DAY_NAMES = [
  "일요일",
  "월요일",
  "화요일",
  "수요일",
  "목요일",
  "금요일",
  "토요일",
] as const;

function text(item: KtoItem, fields: string[]): string {
  for (const field of fields) {
    const value = String(item[field] ?? "").trim();
    if (value) return value.replace(/<br\s*\/?>/gi, " · ");
  }
  return "";
}

function koreaDate(now = new Date()): Date {
  return new Date(
    now.toLocaleString("en-US", { timeZone: "Asia/Seoul" }),
  );
}

function compactDate(value: string): number | null {
  const digits = value.replace(/\D/g, "");
  return /^\d{8}$/.test(digits) ? Number(digits) : null;
}

function currentDateNumber(now = new Date()): number {
  const date = koreaDate(now);
  return Number(
    `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`,
  );
}

/* 공사 API가 쓰는 `YYYYMMDD` 한국 날짜. 행사 전용 조회(`searchFestival2`)에
   `eventStartDate`로 넘기고, 목록에 실려 온 행사 기간과 대조할 때도 같은 값을
   쓴다 — 두 자리에서 날짜를 각자 만들면 자정 무렵에 하루가 어긋난다. */
export function koreaCompactDateString(now = new Date()): string {
  return String(currentDateNumber(now));
}

/* 목록 응답에 실려 온 행사 기간만으로 "그날 열리는가"를 판정한다.
   상세조회를 쓰지 않으므로 외부 조회를 한 건도 더 쓰지 않는다.

   기간을 알 수 없으면 `undefined`를 준다 — 모른다는 것을 "열린다"로도
   "닫힌다"로도 바꿔 적지 않는다. 판정은 뒤에서 상세조회가 한다. */
export function eventRunsOnDate(
  item: KtoItem,
  visitDate: Date,
): { runs: boolean; start: number; end: number } | undefined {
  const start = compactDate(text(item, ["eventstartdate"]));
  const end = compactDate(text(item, ["eventenddate"]));
  if (start === null || end === null) return undefined;
  const day = currentDateNumber(visitDate);
  return { runs: day >= start && day <= end, start, end };
}

/* 운영시간을 사람이 읽는 한 줄로.
 *
 * 예전 문구들은 우리 판정 과정을 설명했다 — "단일 명확 구간 안에 전체 체류시간이
 * 포함됩니다". 여행자가 알고 싶은 것은 **몇 시에 여는가**이고, 그 값은 우리가
 * 이미 들고 있다. 판정 결과는 짧은 앞말로 붙이고 본문은 원문을 그대로 쓴다.
 *
 * `상시 개방`처럼 시간이 아닌 표기는 그대로만 적는다 — "운영시간 상시 개방"은
 * 군더더기다. 운영 요일·휴무가 적혀 있으면 함께 적는다. 그것이 여행자가 오늘
 * 갈 수 있는지 판단하는 재료다. */
const ALWAYS_OPEN = /(상시\s*개방|연중\s*무휴|24\s*시간|항시\s*개방)/u;

/* 계절·요일별로 시간이 다른 곳이 흔하다. 공사 원문은 `[하절기(3~10월)]
 * 09:30~17:30 [동절기(11~2월)] 10:00~17:00`처럼 구간 표시를 대괄호로 준다.
 * 이것을 한 줄에 이어 붙이면 어느 시간이 어느 기간의 것인지 세어 가며 읽어야
 * 한다. 대괄호 앞에서 줄을 나눠 **한 줄에 한 조건**만 오게 한다. */
function splitByCondition(value: string): string {
  return value
    .replace(/\s*(\[[^\]]+\])\s*/gu, "\n$1 ")
    .split("\n")
    .map((line) => line.replace(/\s+/gu, " ").replace(/^[·,/\s]+|[·,/\s]+$/gu, ""))
    .filter(Boolean)
    .join("\n");
}

function hoursLine(operatingHours: string, restDate: string): string {
  const hours = splitByCondition(operatingHours.replace(/\s+/gu, " ").trim());
  const rest = restDate.replace(/\s+/gu, " ").trim();
  const head = !hours
    ? ""
    : ALWAYS_OPEN.test(hours) && hours.length <= 12
      ? hours
      : `운영시간 ${hours.includes("\n") ? `\n${hours}` : hours}`;
  const tail = rest ? `휴무 ${rest}` : "";
  return [head, tail].filter(Boolean).join("\n");
}

function hoursLineEn(operatingHours: string, restDate: string): string {
  const hours = operatingHours.replace(/\s+/gu, " ").trim();
  const rest = restDate.replace(/\s+/gu, " ").trim();
  return [
    hours ? `Hours ${splitByCondition(hours)}` : "",
    rest ? `Closed ${rest}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/* 브레이크타임. 공사 원문은 이것을 운영시간과 **같은 줄에 같은 형식으로** 적는다
   — `11:30~21:30 · 준비시간 15:00~17:00`. 시간 구간만 뽑으면 둘이 구분되지 않아,
   문 닫는 시간이 여는 시간처럼 섞인다. 실표본에서 이 함정이 실재한다: 이태리국시
   본점의 준비시간(15:00~17:00)을 운영 구간으로 읽으면 15시 40분 방문이 "열려
   있음"으로 통과한다. 앞말을 보고 갈라 놓는다. */
const BREAK_MARKER = /(준비\s*시간|브레이크|브레이크\s*타임|휴게\s*시간|쉬는\s*시간)[^0-9]{0,6}$/u;

type HourRange = { start: number; end: number; kind: "open" | "break" };

function parseTimeRanges(value: string): HourRange[] {
  const normalized = value
    .replace(/시\s*(\d{1,2})\s*분/g, ":$1")
    .replace(/(\d{1,2})시/g, "$1:00");
  const matches = [
    ...normalized.matchAll(
      /(\d{1,2})\s*[:시]\s*(\d{2})?\s*(?:~|–|—|-|부터)\s*(\d{1,2})\s*[:시]\s*(\d{2})?/g,
    ),
  ];
  return matches.flatMap((match) => {
    const startHour = Number(match[1]);
    const startMinute = Number(match[2] ?? 0);
    const endHour = Number(match[3]);
    const endMinute = Number(match[4] ?? 0);
    if (
      startHour > 24 ||
      endHour > 24 ||
      startMinute > 59 ||
      endMinute > 59
    ) {
      return [];
    }
    /* 이 구간 바로 앞에 무엇이 적혀 있는가. `준비시간 15:00~17:00`의 15:00은
       여는 시각이 아니라 닫는 시각이다. */
    const preceding = normalized.slice(
      Math.max(0, (match.index ?? 0) - 14),
      match.index ?? 0,
    );
    return [
      {
        start: startHour * 60 + startMinute,
        end: endHour * 60 + endMinute,
        kind: BREAK_MARKER.test(preceding)
          ? ("break" as const)
          : ("open" as const),
      },
    ];
  });
}

/* 방문 구간이 이 구간 안에 통째로 들어오는가. 절반만 겹치는 것을 통과시키면
   개관 40분 전에 도착해 문 앞에서 기다리는 일정을 추천하게 된다. */
function coversWholly(
  range: HourRange,
  visitStartMinutes: number,
  visitEndMinutes: number,
): boolean {
  return range.end < range.start
    ? (visitStartMinutes >= range.start || visitStartMinutes <= range.end) &&
        (visitEndMinutes >= range.start || visitEndMinutes <= range.end)
    : visitStartMinutes >= range.start &&
        visitEndMinutes <= range.end &&
        visitEndMinutes >= visitStartMinutes;
}

function overlaps(
  range: HourRange,
  visitStartMinutes: number,
  visitEndMinutes: number,
): boolean {
  return range.end < range.start
    ? visitStartMinutes >= range.start ||
        visitStartMinutes <= range.end ||
        visitEndMinutes >= range.start ||
        visitEndMinutes <= range.end
    : visitEndMinutes >= range.start && visitStartMinutes <= range.end;
}

/* `detailIntro2`는 콘텐츠 유형마다 필드 이름이 다르다. 공통 `usetime`/`restdate`만
   읽으면 문화시설·레포츠는 값이 있는데도 "운영시간 항목이 비어 있음"으로 판정되고,
   그 상태로 `confirmationRequired: false` 후보가 되어 휴관일에도 확인 요구 없이
   제시된다. 2026-08-04 실표본으로 확인한 이름을 모두 넣는다.

   함정 하나: 행사(15)의 `usetimefestival`은 이름과 달리 **이용요금**이다(실표본
   값 `"무료"`). 운영시간으로 읽으면 요금 문자열이 운영시간 자리에 들어가므로 목록에
   두지 않고, 행사의 실제 운영시간인 `playtime`을 읽는다. */
const OPERATING_HOURS_FIELDS = [
  "usetime",
  "usetimeculture",
  "usetimeleports",
  "opentime",
  "opentimefood",
  "playtime",
] as const;

/* 함정 둘: 숙박(32)의 `checkintime`은 **입실 시각**이지 운영시간이 아니다.
   2026-08-19 실표본 — 더 플라자 호텔 서울 `checkintime: "15:00"`,
   `checkouttime: "11:00"`.

   운영시간 목록에 두었더니 세 가지가 한꺼번에 어긋났다. 카드에 "운영시간 15:00"이
   찍혔고(호텔은 15시에 문을 여는 곳이 아니다), `placeFacts`가 같은 값이라며
   입실 사실을 버려 정작 필요한 "입실 15:00 · 퇴실 11:00"이 사라졌으며,
   `"15:00"`에는 구간이 없어 체류 시간을 대조할 수 없으니 판정이 영원히
   `official_hours_unstructured`에 머물렀다.

   숙박에는 운영시간 필드가 없는 것이 맞다. 24시간 열려 있는 곳이고, 여행자가
   물은 것은 입실·퇴실 시각이다. 그 두 값은 아래 `FACT_FIELDS`에서 제자리를
   찾아간다. 운영 판정은 미확인으로 남고, 그것은 사실대로다. */

const REST_DATE_FIELDS = [
  "restdate",
  "restdateculture",
  "restdateleports",
  "restdateshopping",
  "restdatefood",
] as const;

const CONTACT_FIELDS = [
  "infocenter",
  "infocenterculture",
  "infocenterleports",
  "infocentershopping",
  "infocenterfood",
  "infocenterlodging",
] as const;

/* 유형별 필드 이름은 운영시간과 같은 사정이다 — 하나만 읽으면 값이 있는 유형에서
   빈칸이 된다. 2026-08-04 실표본에서 확인한 이름을 유형별로 모두 넣는다. */
const FACT_FIELDS = {
  signatureMenu: ["firstmenu"],
  menu: ["treatmenu"],
  parking: [
    "parking",
    "parkingculture",
    "parkingleports",
    "parkingshopping",
    "parkingfood",
    "parkinglodging",
    "parkingfee",
    "parkingfeeculture",
    "parkingleisure",
  ],
  /* `usetimefestival`은 이름과 달리 행사의 **이용요금**이다(실표본 `"무료"`).
     운영시간 목록에 두지 않는 이유가 그것이고, 요금 자리에서는 제자리다.
     `usetimeleports`는 넣지 않는다 — 그쪽은 이름대로 운영시간이라, 같은
     응답에 `usetime`이 함께 오면 요금 칸에 운영시간이 적힌다. */
  fee: ["usefee", "usetimefestival"],
  reservation: [
    "reservationurl",
    "reservationlodging",
    "reservationfood",
    "bookingplace",
  ],
  creditCard: [
    "chkcreditcard",
    "chkcreditcardculture",
    "chkcreditcardfood",
    "chkcreditcardshopping",
    "chkcreditcardleports",
  ],
  petFriendly: ["chkpet", "chkpetculture", "chkpetleports", "chkpetshopping"],
  checkIn: ["checkintime"],
  checkOut: ["checkouttime"],
} as const satisfies Record<string, readonly string[]>;

/* 공사 `contentTypeId` 25 = 추천코스. */
const COURSE_CONTENT_TYPE_ID = "25";

/* `usetimeleports`는 레포츠에서 운영시간으로도 읽는 필드다. 이용요금 자리에서는
   운영시간이 이미 그 값을 쓴 경우 중복으로 적지 않는다. */
function placeFacts(item: KtoItem, operatingHours: string): PlaceFacts {
  const facts: PlaceFacts = {};
  for (const [key, fields] of Object.entries(FACT_FIELDS)) {
    const value = text(item, [...fields]);
    if (!value) continue;
    if (value === operatingHours) continue;
    facts[key as keyof PlaceFacts] = value;
  }
  /* 코스 고유의 두 값은 유형을 확인하고 읽는다. `distance`라는 이름은 다른
     유형에서 다른 뜻으로 쓰일 수 있고, 그때 "코스 길이"라고 적으면 거짓이 된다. */
  if (text(item, ["contenttypeid"]) === COURSE_CONTENT_TYPE_ID) {
    const duration = text(item, ["taketime"]);
    const length = text(item, ["distance"]);
    if (duration) facts.courseDuration = duration;
    if (length) facts.courseDistance = length;
  }
  const eventStart = text(item, ["eventstartdate"]);
  const eventEnd = text(item, ["eventenddate"]);
  if (eventStart && eventEnd) {
    const readable = (value: string) => {
      const digits = value.replace(/\D/g, "");
      return /^\d{8}$/.test(digits)
        ? `${digits.slice(0, 4)}.${digits.slice(4, 6)}.${digits.slice(6, 8)}`
        : value;
    };
    facts.eventPeriod = `${readable(eventStart)} ~ ${readable(eventEnd)}`;
  }
  return facts;
}

/* 외부 방문객이 들어갈 수 있는가.
 *
 * 공사 원문은 이 조건을 별도 필드가 아니라 운영시간 문장 뒤에 덧붙인다. 배포본에서
 * 실제로 벌어진 일이다 — 대학 노천극장의 운영시간이 `상시 개방 ※ 내부 인원들만 이용
 * 가능`인데 앞의 `상시 개방`만 읽고 "운영 확인"으로 판정해, 여행자가 들어갈 수 없는
 * 곳이 1순위 추천이 됐다.
 *
 * 세 가지로 나눈다.
 *   not_admitted — 곳 전체가 외부인에게 닫혀 있고 조건도 붙지 않았다. 추천하지 않는다.
 *   conditional  — 요일·시간·예약에 따라 달라진다. 열려 있다고도 닫혀 있다고도
 *                  단정하지 않고, 원문을 보여 주며 확인을 받는다.
 *   undefined    — 제한이 없거나, 층·주차장처럼 일부 공간에만 걸린 제한이다. 나머지
 *                  공간은 방문할 수 있으므로 운영 판정을 바꾸지 않는다. */
const INSIDERS =
  "(?:내부\\s*(?:인원|인|관계자)|관계자|교직원|재학생|학생|임직원|직원|구성원|입주민|회원|투숙객|숙박객)";
const INSIDERS_ONLY = new RegExp(
  `${INSIDERS}(?:들)?\\s*(?:(?:만|에\\s*한(?:해서?|하여|정하여|정))[^,]{0,10}?(?:이용|입장|출입|관람|개방|사용|방문)(?!.{0,8}(?:할인|무료|유료|요금))|전용(?=\\s*(?:시설|공간|장소|이용|[)\\].]|$)))`,
  "u",
);
const OUTSIDERS_BARRED =
  /(?:외부인|일반인|일반\s*(?:방문객|관람객|관광객))[^,]{0,6}?(?:출입|이용|입장|관람|방문)[^,]{0,6}?(?:(?:불가|금지|제한|통제)(?!\s*없)|할\s*수\s*없)/u;
/* 곳 전체가 아니라 한 부분에 걸린 제한. */
const PARTIAL_SCOPE =
  /(층|일부|구역|주차|차량|객실|수영장|라운지|사우나|헬스|피트니스|열람실|강의실|연구실|연구동|기숙사|사무실|화장실|승강기|엘리베이터)/u;
/* 때나 절차에 따라 달라지는 제한. */
const CONDITIONAL_SCOPE =
  /(평일|주말|공휴일|요일|방학|학기|기간|시간|이후|이전|까지|예약|신청|단체|야간|심야|행사|공연|\d\s*시|\d{1,2}:\d{2})/u;

export function visitorAccess(
  item: KtoItem,
): "not_admitted" | "conditional" | undefined {
  const clauses = [
    text(item, [...OPERATING_HOURS_FIELDS]),
    text(item, [...REST_DATE_FIELDS]),
  ]
    .join("\n")
    .split(/[※·•\n;/]+/u);
  let conditional = false;
  for (const clause of clauses) {
    if (!INSIDERS_ONLY.test(clause) && !OUTSIDERS_BARRED.test(clause)) continue;
    if (PARTIAL_SCOPE.test(clause)) continue;
    if (!CONDITIONAL_SCOPE.test(clause)) return "not_admitted";
    conditional = true;
  }
  return conditional ? "conditional" : undefined;
}

function isRestDay(restDate: string, now = new Date()): boolean {
  if (!restDate) return false;
  const currentDay = DAY_NAMES[koreaDate(now).getDay()];
  return (
    restDate.includes(currentDay) &&
    /(매주|휴무|휴관|쉬는|정기)/u.test(restDate)
  );
}

export function evaluateAvailabilityItem(
  item: KtoItem,
  audit: KtoAudit,
  visitStart = new Date(),
  visitEnd = visitStart,
): AvailabilityEvidence {
  const checkedAt = new Date().toISOString();
  const operatingHours = text(item, [...OPERATING_HOURS_FIELDS]);
  const restDate = text(item, [...REST_DATE_FIELDS]);
  const contact = text(item, [...CONTACT_FIELDS]);
  const rawFacts = placeFacts(item, operatingHours);
  const facts = Object.keys(rawFacts).length ? rawFacts : undefined;
  const eventStart = compactDate(text(item, ["eventstartdate"]));
  const eventEnd = compactDate(text(item, ["eventenddate"]));
  const visitStartDay = currentDateNumber(visitStart);
  const visitEndDay = currentDateNumber(visitEnd);
  const beginsBeforeEvent =
    eventStart !== null && visitStartDay < eventStart;
  const endsAfterEvent = eventEnd !== null && visitEndDay > eventEnd;
  const closedDuringStay =
    isRestDay(restDate, visitStart) ||
    (visitEndDay !== visitStartDay && isRestDay(restDate, visitEnd));

  if (
    beginsBeforeEvent ||
    endsAfterEvent ||
    closedDuringStay
  ) {
    return {
      status: "confirmed_closed",
      operatingHours: operatingHours || undefined,
      restDate: restDate || undefined,
      contact: contact || undefined,
      placeFacts: facts,
      checkedAt,
      note:
        endsAfterEvent
          ? "제안한 체류가 한국관광공사 행사 종료일을 넘습니다."
          : beginsBeforeEvent
            ? "한국관광공사 행사 시작일 전입니다."
            : "한국관광공사 휴무 정보가 제안한 체류 구간과 겹칩니다.",
      noteEn:
        endsAfterEvent
          ? "The proposed stay extends beyond the official event end date."
          : beginsBeforeEvent
            ? "The official event has not started yet."
            : "The official closing days overlap the proposed stay.",
      audit,
    };
  }

  const access = visitorAccess(item);
  if (access === "not_admitted") {
    return {
      status: "confirmed_closed",
      operatingHours: operatingHours || undefined,
      restDate: restDate || undefined,
      contact: contact || undefined,
      placeFacts: facts,
      checkedAt,
      note: ["외부 방문객은 이용할 수 없습니다.", hoursLine(operatingHours, restDate)]
        .filter(Boolean)
        .join(" "),
      noteEn: `Not open to outside visitors according to the official record (${operatingHours || restDate}).`,
      audit,
    };
  }

  /* "상시 개방" is itself structured operating evidence, not an ambiguous
     prose field. When the same official record has no closing-day rule (or
     explicitly says year-round), the entire proposed stay is confirmed open.
     A non-empty closing rule still goes through the conservative parser
     below; we do not let an always-open hours label erase a holiday. */
  if (
    access === undefined &&
    ALWAYS_OPEN.test(operatingHours) &&
    (!restDate || /연중\s*무휴/u.test(restDate))
  ) {
    return {
      status: "confirmed_open",
      operatingHours,
      restDate: restDate || undefined,
      contact: contact || undefined,
      placeFacts: facts,
      checkedAt,
      note: hoursLine(operatingHours, restDate),
      noteEn: hoursLineEn(operatingHours, restDate),
      audit,
    };
  }

  const ranges = parseTimeRanges(operatingHours);
  const openRanges = ranges.filter((range) => range.kind === "open");
  const breakRanges = ranges.filter((range) => range.kind === "break");
  const start = koreaDate(visitStart);
  const end = koreaDate(visitEnd);
  const sameVisitDate =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate();
  const visitStartMinutes = start.getHours() * 60 + start.getMinutes();
  const visitEndMinutes = end.getHours() * 60 + end.getMinutes();

  /* 예전에는 표기에 `평일`·`하절기`·`문의` 같은 낱말이 하나라도 있으면 판정을
     포기했다. 그 규칙은 **정보를 더 자세히 적은 곳을 벌주었다.** 실표본 60곳
     가운데 31곳이 이 이유로 미확인이었는데, 그 대부분은 사람이 1초면 읽는
     표기였다 — `09:00~18:00 ※ 자세한 사항은 전화문의 요망`이 `문의` 한 낱말
     때문에 판정 불가가 됐고, `[3~10월] 10:00~19:00 [11~2월] 10:00~18:00`은
     어느 계절이든 오후 4시가 열려 있는데도 미확인으로 빠졌다.

     그래서 낱말이 아니라 **시간으로** 따진다. 규칙은 하나다: 적혀 있는 모든
     운영 구간이 방문 구간을 통째로 담으면, 어느 요일·계절·해석을 적용하든
     열려 있다. 그때만 열려 있다고 말한다. 이것은 아래에 이미 있던 "어느
     해석으로도 닫혀 있다"의 정확한 거울상이며, 요일표나 공휴일 달력이 없어도
     성립한다 — 우리가 갖고 있지 않은 지식에 기대지 않는다.

     구간 중 일부만 담는 경우(예: 하절기에는 열지만 동절기에는 닫는 시각)는
     여전히 판정하지 않는다. 그때는 어느 규칙이 적용되는지가 실제로 답을
     가르기 때문이다. */
  if (openRanges.length && sameVisitDate) {
    const everyRangeCovers = openRanges.every((range) =>
      coversWholly(range, visitStartMinutes, visitEndMinutes),
    );
    const breakOverlap = breakRanges.some((range) =>
      overlaps(range, visitStartMinutes, visitEndMinutes),
    );
    if (everyRangeCovers && !breakOverlap && access === undefined) {
      return {
        status: "confirmed_open",
        operatingHours,
        restDate: restDate || undefined,
        contact: contact || undefined,
        placeFacts: facts,
        checkedAt,
        note: hoursLine(operatingHours, restDate),
        noteEn: hoursLineEn(operatingHours, restDate),
        audit,
      };
    }
    /* 브레이크타임에 걸리면 운영시간 안이어도 그 시간에는 앉을 수 없다. */
    if (breakOverlap) {
      return {
        status: "confirmed_closed",
        operatingHours,
        restDate: restDate || undefined,
        contact: contact || undefined,
        placeFacts: facts,
        checkedAt,
        note: ["브레이크타임과 겹칩니다.", hoursLine(operatingHours, restDate)]
          .filter(Boolean)
          .join(" "),
        noteEn: `Your stay overlaps the stated break time (${operatingHours}).`,
        audit,
      };
    }
  }

  /* 표기가 모호해도 "어느 해석으로도 열려 있지 않다"는 판정은 안전하다.
     추출한 모든 구간 밖에 방문 시각이 있으면, 평일·주말·계절 중 무엇을 적용해도
     닫혀 있다. 이 판정이 없던 동안 역선택이 일어났다 — `[평일] 10:00~19:00
     (입장 마감 18:00)`처럼 **정보를 더 자세히 적은 곳**이 "읽을 수 없는 형식"으로
     분류되어 검사를 건너뛰고, `09:00~18:00`처럼 단순하게 적은 곳만 걸러졌다.
     가상 페르소나 조사에서 07:2x~07:3x에 호출했을 때 10:00·11:00·14:00 개관인
     곳이 7명에게 1순위로 제시됐다. 헛걸음 비용은 유아차·휠체어·고령자에게 가장
     크다.

     반대 방향(열려 있다)은 여전히 단정하지 않는다. 어느 요일 규칙이 적용되는지
     모르는 상태에서 "열려 있다"고 말하는 것은 근거를 넘어서는 주장이다. */
  if (openRanges.length && sameVisitDate) {
    if (
      !openRanges.some((range) =>
        coversWholly(range, visitStartMinutes, visitEndMinutes),
      )
    ) {
      const partial = openRanges.some((range) =>
        overlaps(range, visitStartMinutes, visitEndMinutes),
      );
      return {
        status: "confirmed_closed",
        operatingHours,
        restDate: restDate || undefined,
        contact: contact || undefined,
        placeFacts: facts,
        checkedAt,
        note: [
          partial
            ? "체류 시간의 일부만 겹칩니다."
            : "이 시간에는 닫혀 있습니다.",
          hoursLine(operatingHours, restDate),
        ]
          .filter(Boolean)
          .join(" "),
        noteEn: partial
          ? `Only part of your stay overlaps the official opening hours (${operatingHours}); no stated interval covers it end to end.`
          : `Your visit falls outside every interval stated in the official hours (${operatingHours}). It is closed under any reading.`,
        audit,
      };
    }
  }

  if (operatingHours || restDate || eventStart !== null || eventEnd !== null) {
    return {
      status: "official_hours_unstructured",
      operatingHours: operatingHours || undefined,
      restDate: restDate || undefined,
      contact: contact || undefined,
      placeFacts: facts,
      checkedAt,
      /* **원문을 그대로 보여 준다.**
         예전 문구는 "운영시간은 있지만 자동으로 읽을 수 없는 형식입니다.
         출발 전에 한 번 확인해 주세요"였다. 우리가 그 시간을 **손에 들고
         있으면서** 여행자에게 알아서 확인하라고 미룬 것이다. 기계가 못 읽는
         것과 사람이 못 읽는 것은 다르다 — `[평일] 10:00~19:00 (입장 마감
         18:00)`은 사람은 1초면 읽는다.

         우리가 판정하지 못했다는 사실은 그대로 밝히되, 판단 재료는 넘긴다.
         휴무일과 연락처가 있으면 함께 준다 — 전화 한 통이 "확인해 주세요"보다
         실행 가능한 안내다. */
      /* 원문을 앞세운다. 우리가 자동 대조를 못 했다는 사실은 뒤에 짧게 붙인다 —
         여행자가 먼저 봐야 할 것은 몇 시에 여는가이지 우리 사정이 아니다. */
      note: hoursLine(operatingHours, restDate),
      noteEn: hoursLineEn(operatingHours, restDate),
      audit,
    };
  }

  return {
    status: "unknown",
    contact: contact || undefined,
    placeFacts: facts,
    checkedAt,
    /* 여기는 정말로 값이 없는 경우다. 그때도 연락처가 있으면 함께 준다. */
    note: contact
      ? `한국관광공사 응답에 운영시간 항목이 비어 있습니다. ${contact}로 확인할 수 있습니다.`
      : "한국관광공사 응답에 운영시간 항목이 비어 있습니다.",
    noteEn:
      "The official response has no operating-hours field. Please confirm before you set out.",
    audit,
  };
}

/* 운영정보를 **한 번만 받아** 두 번 판정할 수 있게 원문을 그대로 넘긴다.
   호출부는 경로를 조회하기 전에 한 번(도착 시각과 무관한 탈락을 걸러내려고),
   경로가 확정된 뒤에 한 번(실제 도착 구간으로) 판정한다. 예전에는 두 판정이
   각각 자기 호출을 했기 때문에 그 순서를 바꿀 수 없었다. */
export type AvailabilitySource =
  | { ok: true; item: KtoItem; audit: KtoAudit }
  | { ok: false; evidence: AvailabilityEvidence };

export async function fetchAvailabilitySource(
  params: { contentId: string; contentTypeId: string },
  options: { signal?: AbortSignal } = {},
): Promise<AvailabilitySource> {
  const result = await getTourismIntro(
    params.contentId,
    params.contentTypeId,
    { signal: options.signal },
  );
  const item = result.items[0];
  if (!item) {
    return {
      ok: false,
      evidence: {
        status: "unknown",
        checkedAt: new Date().toISOString(),
        note: "한국관광공사 상세 운영정보 응답이 비어 있습니다.",
        noteEn: "The official detail response for this place was empty.",
        audit: result.audit,
      },
    };
  }
  return { ok: true, item, audit: result.audit };
}

/* 도착 시각과 **무관하게** 그날 하루가 닫혀 있는가. 정기휴무이거나 행사 기간
   밖이면 몇 시에 도착하든 결과가 같으므로, 경로를 조회하기 전에 판정할 수 있다.
   시간 구간 대조는 도착 시각에 달려 있으므로 여기서 하지 않는다. */
export function closedForWholeDate(item: KtoItem, visitDate: Date): boolean {
  const restDate = text(item, [...REST_DATE_FIELDS]);
  if (isRestDay(restDate, visitDate)) return true;
  const eventStart = compactDate(text(item, ["eventstartdate"]));
  const eventEnd = compactDate(text(item, ["eventenddate"]));
  const day = currentDateNumber(visitDate);
  return (
    (eventStart !== null && day < eventStart) ||
    (eventEnd !== null && day > eventEnd)
  );
}

export async function getAvailabilityEvidence(params: {
  contentId: string;
  contentTypeId: string;
  startAt?: Date;
  endAt?: Date;
}, options: { signal?: AbortSignal } = {}): Promise<AvailabilityEvidence> {
  const result = await getTourismIntro(
    params.contentId,
    params.contentTypeId,
    { signal: options.signal },
  );
  const item = result.items[0];
  if (!item) {
    return {
      status: "unknown",
      checkedAt: new Date().toISOString(),
      note: "한국관광공사 상세 운영정보 응답이 비어 있습니다.",
      noteEn: "The official detail response for this place was empty.",
      audit: result.audit,
    };
  }
  const startAt = params.startAt ?? new Date();
  return evaluateAvailabilityItem(
    item,
    result.audit,
    startAt,
    params.endAt ?? startAt,
  );
}
