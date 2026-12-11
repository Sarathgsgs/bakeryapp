import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getAvailableSlotsForDate,
  getEarliestValidSchedule,
  parseSlotStartHour,
  validateDeliverySchedule,
} from '../src/shared/orderValidation.ts';

const SLOTS = [
  '10:00 AM – 12:00 PM',
  '12:00 PM – 2:00 PM',
  '4:00 PM – 6:00 PM',
  '8:00 PM – 10:00 PM',
];

describe('orderValidation', () => {
  it('parses 12-hour slot start hours accurately', () => {
    assert.equal(parseSlotStartHour('10:00 AM – 12:00 PM'), 10);
    assert.equal(parseSlotStartHour('12:00 PM – 2:00 PM'), 12);
    assert.equal(parseSlotStartHour('4:00 PM – 6:00 PM'), 16);
    assert.equal(parseSlotStartHour('12:30 AM – 2:00 AM'), 0.5);
  });

  it('rejects past dates and insufficient lead time slots', () => {
    // 2026-12-11T10:00:00+05:30 = 2026-12-11T04:30:00Z
    const nowMs = Date.parse('2026-12-11T04:30:00.000Z');

    const pastResult = validateDeliverySchedule({
      deliveryDate: '2026-12-10',
      timeSlot: '4:00 PM – 6:00 PM',
      requiredLeadHours: 4,
      nowMs,
    });
    assert.equal(pastResult.valid, false);

    const tooSoonResult = validateDeliverySchedule({
      deliveryDate: '2026-12-11',
      timeSlot: '12:00 PM – 2:00 PM',
      requiredLeadHours: 4,
      nowMs,
    });
    assert.equal(tooSoonResult.valid, false);

    const validSameDay = validateDeliverySchedule({
      deliveryDate: '2026-12-11',
      timeSlot: '4:00 PM – 6:00 PM',
      requiredLeadHours: 4,
      nowMs,
    });
    assert.equal(validSameDay.valid, true);
  });

  it('filters available slots and advances to tomorrow when late', () => {
    // 2026-12-11T17:00:00+05:30 = 2026-12-11T11:30:00Z
    const lateNowMs = Date.parse('2026-12-11T11:30:00.000Z');
    const todaySlots = getAvailableSlotsForDate('2026-12-11', SLOTS, 4, lateNowMs);
    assert.deepEqual(todaySlots, []);

    const earliest = getEarliestValidSchedule(SLOTS, 4, lateNowMs);
    assert.equal(earliest.deliveryDate, '2026-12-12');
    assert.equal(earliest.timeSlot, '10:00 AM – 12:00 PM');
  });
});

