// A round-trip quote is one purchase, with points credited in the month of each flight.
export function monthlyCredits(plan, option) {
  const { month, returnMonth = month } = plan;
  const { points, outboundPoints } = option;
  if (returnMonth < month) throw Error("回程月份不可早於去程。");
  if (returnMonth === month) return [{ month, points }];
  if (
    !Number.isSafeInteger(outboundPoints) ||
    outboundPoints < 0 ||
    outboundPoints > points
  )
    throw Error("請確認跨月行程的去程與回程積分。");
  return [
    { month, points: outboundPoints },
    { month: returnMonth, points: points - outboundPoints },
  ];
}
