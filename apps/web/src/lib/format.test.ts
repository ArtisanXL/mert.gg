import { describe, it, expect } from 'vitest';
import { formatDateShort, formatDateLong, formatReadingTime } from './format';

describe('formatDateShort', () => {
  it('zero-pads single-digit days and uses the short Turkish month', () => {
    expect(formatDateShort('2026-05-07')).toBe('07 May 2026');
  });

  it('formats two-digit days', () => {
    expect(formatDateShort('2026-05-17')).toBe('17 May 2026');
  });

  it('formats December correctly', () => {
    expect(formatDateShort('2026-12-25')).toBe('25 Ara 2026');
  });
});

describe('formatDateLong', () => {
  it('uses the full Turkish month name', () => {
    expect(formatDateLong('2026-05-17')).toBe('17 Mayıs 2026');
  });
});

describe('formatReadingTime', () => {
  it('appends the Turkish reading-time suffix', () => {
    expect(formatReadingTime(6)).toBe('6 dk okuma');
  });
});
