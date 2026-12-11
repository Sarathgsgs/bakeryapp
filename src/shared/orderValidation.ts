const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function getStoreNow(nowMs: number = Date.now()): Date {
  return new Date(nowMs + IST_OFFSET_MS);
}

export function getStoreDateString(nowMs: number = Date.now()): string {
  return getStoreNow(nowMs).toISOString().slice(0, 10);
}

export function parseSlotStartHour(slotLabel: string): number | null {
  const match = slotLabel.trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minutes = Number(match[2] ?? '0');
  const period = match[3].toUpperCase();
  if (period === 'PM' && hour !== 12) hour += 12;
  if (period === 'AM' && hour === 12) hour = 0;
  return hour + minutes / 60;
}

export function getSlotStartTimestampMs(deliveryDate: string, slotLabel: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) return null;
  const [y, m, d] = deliveryDate.split('-').map(Number);
  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }

  const startHour = parseSlotStartHour(slotLabel);
  if (startHour === null) {
    // Fallback to end of day if custom slot format doesn't start with HH:MM AM/PM
    return Date.UTC(y, m - 1, d, 18, 0, 0) - IST_OFFSET_MS;
  }

  const wholeHours = Math.floor(startHour);
  const mins = Math.round((startHour - wholeHours) * 60);
  return Date.UTC(y, m - 1, d, wholeHours, mins, 0) - IST_OFFSET_MS;
}

export function validateDeliverySchedule(params: {
  deliveryDate: string;
  timeSlot: string;
  requiredLeadHours: number;
  nowMs?: number;
}): { valid: true } | { valid: false; error: string } {
  const nowMs = params.nowMs ?? Date.now();
  const todayStr = getStoreDateString(nowMs);
  if (params.deliveryDate < todayStr) {
    return { valid: false, error: 'Selected delivery date is in the past. Please choose today or a future date.' };
  }

  const slotTimestampMs = getSlotStartTimestampMs(params.deliveryDate, params.timeSlot);
  if (slotTimestampMs === null) {
    return { valid: false, error: 'Please select a valid delivery date and time slot.' };
  }

  const minReadyMs = nowMs + Math.max(1, params.requiredLeadHours) * 3600 * 1000;
  if (slotTimestampMs < minReadyMs) {
    return {
      valid: false,
      error: `This cake requires at least ${params.requiredLeadHours} hours notice. Please pick a later slot or date.`,
    };
  }

  return { valid: true };
}

export function getAvailableSlotsForDate(
  deliveryDate: string,
  slots: string[],
  requiredLeadHours: number,
  nowMs: number = Date.now(),
): string[] {
  return slots.filter((slot) =>
    validateDeliverySchedule({ deliveryDate, timeSlot: slot, requiredLeadHours, nowMs }).valid,
  );
}

export function getEarliestValidSchedule(
  slots: string[],
  requiredLeadHours: number,
  nowMs: number = Date.now(),
): { deliveryDate: string; timeSlot: string } {
  const fallbackSlot = slots[0] ?? '4:00 PM – 6:00 PM';
  for (let offsetDays = 0; offsetDays <= 7; offsetDays += 1) {
    const dateStr = getStoreDateString(nowMs + offsetDays * 86400 * 1000);
    const available = getAvailableSlotsForDate(dateStr, slots, requiredLeadHours, nowMs);
    if (available.length > 0) {
      return { deliveryDate: dateStr, timeSlot: available[0] };
    }
  }
  return {
    deliveryDate: getStoreDateString(nowMs + 86400 * 1000),
    timeSlot: fallbackSlot,
  };
}

