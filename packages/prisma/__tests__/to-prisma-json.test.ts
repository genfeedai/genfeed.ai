import { describe, expect, it } from 'vitest';
import { toPrismaJson } from '../src/to-prisma-json';

describe('toPrismaJson', () => {
  it('maps undefined to JSON null', () => {
    expect(toPrismaJson(undefined)).toBeNull();
  });

  it('maps null to JSON null', () => {
    expect(toPrismaJson(null)).toBeNull();
  });

  it('strips undefined keys via stringify', () => {
    expect(
      toPrismaJson({
        keep: 'yes',
        skip: undefined,
        nested: { keep: 1, skip: undefined },
      }),
    ).toEqual({
      keep: 'yes',
      nested: { keep: 1 },
    });
  });

  it('preserves JSON-safe primitives, arrays, and objects', () => {
    expect(toPrismaJson('text')).toBe('text');
    expect(toPrismaJson(3)).toBe(3);
    expect(toPrismaJson(true)).toBe(true);
    expect(toPrismaJson([1, 'a', null])).toEqual([1, 'a', null]);
    expect(toPrismaJson({ nodes: [{ id: 'n1' }], edges: [] })).toEqual({
      edges: [],
      nodes: [{ id: 'n1' }],
    });
  });

  it('serializes Date values to ISO strings', () => {
    const at = new Date('2026-08-19T12:00:00.000Z');
    expect(toPrismaJson({ lastClickAt: at })).toEqual({
      lastClickAt: '2026-08-19T12:00:00.000Z',
    });
  });

  it('strips PostgreSQL-illegal NUL bytes and unpaired surrogates while preserving valid emoji pairs', () => {
    const loneHigh = String.fromCharCode(0xd83d);
    const loneLow = String.fromCharCode(0xdd25);
    const input = {
      [`bad${'\u0000'}key${loneHigh}`]: `val${'\u0000'}ue`,
      caption: `Hot take ${'🔥'} ${loneHigh} end ${loneLow} trail${loneHigh}`,
      tags: [`ok${'\u0000'}`, `fire 🔥`],
    };

    expect(toPrismaJson(input)).toEqual({
      badkey: 'value',
      caption: 'Hot take 🔥  end  trail',
      tags: ['ok', 'fire 🔥'],
    });
  });

  it('preserves __proto__ as an own enumerable JSON property', () => {
    const parsed: unknown = JSON.parse('{"__proto__":{"kept":1},"safe":2}');
    const sanitized = toPrismaJson(parsed);

    expect(JSON.stringify(sanitized)).toBe('{"__proto__":{"kept":1},"safe":2}');
    expect(
      Object.hasOwn(sanitized as Record<string, unknown>, '__proto__'),
    ).toBe(true);
  });
});
