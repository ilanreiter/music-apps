export interface ConflictCheckItem {
  id: string;
  title: string;
  type: string;
  traveler?: string | null;
  startAt: Date | null;
  endAt: Date | null;
}

export interface Conflict {
  itemAId: string;
  itemBId: string;
  itemATitle: string;
  itemBTitle: string;
  reason: string;
}

// TRANSPORT and STAY items represent the traveler occupying one exclusive
// place at a time, so overlapping windows between them are real conflicts.
// POI/ACTIVITY items are allowed to overlap loosely (plans change), so we
// only flag those when they overlap a TRANSPORT/STAY window (you can't be
// touring a museum while mid-flight).
const EXCLUSIVE_TYPES = new Set(["TRANSPORT", "STAY"]);

// A "Gas / fuel" item is a brief pit stop that happens *during* whatever
// drive it's paired with, not a separate commitment — it's expected to
// overlap that drive (and often the day's default-time activity) by design,
// so it's excluded from conflict checking entirely rather than flagged as
// "can't be in two places at once".
const NON_CONFLICTING_TITLE = /^gas\s*\/\s*fuel/i;

// A rental car / campervan is held for the whole trip, alongside the flights and drives it is used for,
// so its pick-up-to-return window is expected to overlap them.
const HELD_VEHICLE_TITLE = /rental|car hire|rent[- ]a[- ]car|campervan|motorhome|\bRV\b/i;

// A non-exclusive item lasting more than a day (a multi-week tour package, an insurance policy, a rail pass)
// is an umbrella over the trip, not a plan for one time slot, so it never clashes with what happens inside it.
const UMBRELLA_MS = 24 * 3600_000;
const isUmbrella = (i: { type: string; startAt: Date; endAt: Date }) => !EXCLUSIVE_TYPES.has(i.type) && i.endAt.getTime() - i.startAt.getTime() > UMBRELLA_MS;

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date) {
  return aStart < bEnd && bStart < aEnd;
}

export function detectConflicts(items: ConflictCheckItem[]): Conflict[] {
  const timed = items.filter(
    (i) => i.startAt && i.endAt && !NON_CONFLICTING_TITLE.test(i.title) && !HELD_VEHICLE_TITLE.test(i.title)
  ) as (ConflictCheckItem & {
    startAt: Date;
    endAt: Date;
  })[];
  const checked = timed.filter((i) => !isUmbrella(i));

  const conflicts: Conflict[] = [];

  for (let i = 0; i < checked.length; i++) {
    for (let j = i + 1; j < checked.length; j++) {
      const a = checked[i];
      const b = checked[j];
      if (!overlaps(a.startAt, a.endAt, b.startAt, b.endAt)) continue;
      // The same flight/stay held by two travelers (one ticket each: identical window, or different named travelers) is one trip, not a clash.
      if (a.traveler && b.traveler && a.traveler.trim().toLowerCase() !== b.traveler.trim().toLowerCase()) continue;
      if (a.type === b.type && a.startAt.getTime() === b.startAt.getTime() && a.endAt.getTime() === b.endAt.getTime()) continue;

      const bothExclusive = EXCLUSIVE_TYPES.has(a.type) && EXCLUSIVE_TYPES.has(b.type);
      const oneExclusive = EXCLUSIVE_TYPES.has(a.type) || EXCLUSIVE_TYPES.has(b.type);

      if (bothExclusive) {
        conflicts.push({
          itemAId: a.id,
          itemBId: b.id,
          itemATitle: a.title,
          itemBTitle: b.title,
          reason: `"${a.title}" and "${b.title}" overlap in time — you can't be in two places at once.`,
        });
      } else if (oneExclusive) {
        conflicts.push({
          itemAId: a.id,
          itemBId: b.id,
          itemATitle: a.title,
          itemBTitle: b.title,
          reason: `"${a.title}" overlaps with "${b.title}".`,
        });
      }
    }
  }

  return conflicts;
}
