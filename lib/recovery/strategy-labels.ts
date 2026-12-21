/* 대표 카드의 이름표.
 *
 * 세 카드는 정렬 1위가 아니라 "아직 쓰지 않은 첫 후보"를 고른다. 그래서 두 번째·
 * 세 번째 카드는 그 축의 1위가 아닐 때가 많은데, 이름표는 늘 "가장 가까운 곳",
 * "이동 부담이 가장 적은 곳", "여유가 가장 많은 곳"이라고 적었다. 배포본에서 17분
 * 거리 후보가 함께 있는데도 30분 거리 카드에 "가장 가까운 곳"이 붙었다. 여행자는
 * 카드의 숫자와 이름표를 나란히 보므로, 하나가 틀리면 나머지 검증 문구까지 함께
 * 의심받는다.
 *
 * 규칙은 하나다: **같은 화면에 놓이는 후보 전부와 비교해 사실일 때만 "가장"이라고
 * 말한다.** 비교에는 카드에 실제로 적히는 값(첫 이동 시간·거리, 약속 전 여유)을
 * 쓴다. 정렬에 쓴 내부 점수로 비교하면 카드 숫자와 다시 어긋난다. */

export type StrategyLabel = { ko: string; en: string };

export type LabelMetrics = {
  /* 카드의 "이동 N분". 출발지에서 후보까지다. */
  legMinutes: number;
  /* 카드의 거리. */
  distanceMeters: number;
  /* 후보를 거쳐 다음 약속까지 가는 이동 시간의 합. 첫 카드의 정렬 기준이다. */
  totalMinutes: number;
  /* 다음 약속 전에 남는 시간. 약속이 없으면 비어 있다. */
  bufferMinutes?: number;
};

const minutes = (value: number) => Math.ceil(value);

/* 시간과 거리가 둘 다 가장 작아야 "가장 가깝다". 하나만 보면 다른 카드의 숫자가
   곧바로 반례가 된다. */
function isClosest(target: LabelMetrics, pool: LabelMetrics[]): boolean {
  return pool.every(
    (other) =>
      minutes(target.legMinutes) <= minutes(other.legMinutes) &&
      target.distanceMeters <= other.distanceMeters,
  );
}

function isShortestTotal(target: LabelMetrics, pool: LabelMetrics[]): boolean {
  return pool.every(
    (other) => minutes(target.totalMinutes) <= minutes(other.totalMinutes),
  );
}

/* 가운데 값 이하인가. "짧은 편"처럼 상대적인 말도 반례가 없을 때만 쓴다. */
function inLowerHalf(value: number, values: number[]): boolean {
  if (values.length < 3) return false;
  const sorted = [...values].sort((a, b) => a - b);
  return value <= sorted[Math.floor((sorted.length - 1) / 2)];
}

export function closestLabel(
  target: LabelMetrics,
  pool: LabelMetrics[],
  keepsBooking: boolean,
): StrategyLabel {
  if (isClosest(target, pool)) {
    return keepsBooking
      ? {
          ko: "예약을 지키는 가장 가까운 곳",
          en: "Closest place that keeps your booking",
        }
      : {
          ko: "조회 기준 시각에 갈 수 있는 가장 가까운 곳",
          en: "Closest place you can reach at the selected time",
        };
  }
  if (isShortestTotal(target, pool)) {
    return keepsBooking
      ? {
          ko: "다음 약속까지 이동이 가장 짧은 곳",
          en: "Shortest total travel to your next booking",
        }
      : {
          ko: "오가는 이동이 가장 짧은 곳",
          en: "Shortest total travel",
        };
  }
  return keepsBooking
    ? { ko: "예약을 지키며 들를 수 있는 곳", en: "Keeps your booking" }
    : {
        ko: "조회 기준 시각에 갈 수 있는 곳",
        en: "Reachable at the selected time",
      };
}

export function travelBurdenLabel(
  target: LabelMetrics,
  pool: LabelMetrics[],
): StrategyLabel {
  if (isClosest(target, pool)) {
    return {
      ko: "이동 부담이 가장 적은 곳",
      en: "Least travel burden",
    };
  }
  if (
    inLowerHalf(
      minutes(target.legMinutes),
      pool.map((entry) => minutes(entry.legMinutes)),
    )
  ) {
    return {
      ko: "이동이 짧은 편인 곳",
      en: "Shorter trip than most options",
    };
  }
  return {
    ko: "무리 없이 다녀올 수 있는 곳",
    en: "Fits your time comfortably",
  };
}

export function spareTimeLabel(
  target: LabelMetrics,
  pool: LabelMetrics[],
): StrategyLabel {
  const buffers = pool.flatMap((entry) =>
    entry.bufferMinutes === undefined ? [] : [entry.bufferMinutes],
  );
  if (target.bufferMinutes === undefined || !buffers.length) {
    return {
      ko: "조건을 통과한 다른 곳",
      en: "Another place that passed every condition",
    };
  }
  if (buffers.every((value) => target.bufferMinutes! >= value)) {
    return {
      ko: "약속까지 여유가 가장 많은 곳",
      en: "Most spare time before your booking",
    };
  }
  if (
    inLowerHalf(
      -target.bufferMinutes,
      buffers.map((value) => -value),
    )
  ) {
    return {
      ko: "약속까지 여유가 넉넉한 편인 곳",
      en: "More spare time than most options",
    };
  }
  return {
    ko: "약속 시간 안에 다녀올 수 있는 곳",
    en: "Gets you to your booking on time",
  };
}
