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

// Each booked credit remains editable by its own ID, even in a shared month.
export function bookedCredits(
  plan,
  option,
  createId = () => crypto.randomUUID(),
) {
  const credits = monthlyCredits(plan, option);
  return credits.map(({ month, points }, i) => ({
    id: createId(),
    kind: "booked",
    month,
    points,
    name: plan.name,
    ...(credits.length === 2 ? { leg: i === 0 ? "outbound" : "inbound" } : {}),
  }));
}
