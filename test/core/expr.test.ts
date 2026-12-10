import { describe, expect, it } from 'vitest';
import { evaluate, ExpressionError, parseExpression } from '../../src/core/expr/expr.js';

describe('expr', () => {
  const capture = { clarity: 0.85, gaps: [], meta: { ok: true } };

  it('evaluates the feature auto_if', () => {
    expect(evaluate('clarity >= 0.8 && gaps.length == 0', capture)).toBe(true);
    expect(evaluate('clarity >= 0.8 && gaps.length == 0', { ...capture, gaps: ['x'] })).toBe(false);
  });

  it('supports ||, !, parentheses, strings and nested paths', () => {
    expect(evaluate('!(clarity < 0.5) || false', capture)).toBe(true);
    expect(evaluate("meta.ok == true && 'a' != 'b'", capture)).toBe(true);
  });

  it('treats missing fields as non-passing', () => {
    expect(evaluate('confidence >= 0.9', {})).toBe(false);
    expect(evaluate('a.b.c == null', {})).toBe(false);
  });

  it('does not reach the prototype chain', () => {
    expect(evaluate('constructor == null', {})).toBe(false);
    expect(evaluate('toString.length > 0', {})).toBe(false);
  });

  it('rejects invalid syntax and function calls', () => {
    expect(() => parseExpression('clarity >=')).toThrow(ExpressionError);
    expect(() => parseExpression('process.exit(1)')).toThrow(ExpressionError);
    expect(() => parseExpression('a = 1')).toThrow(ExpressionError);
  });
});
