/**
 * Minimal, safe expression language for `auto_if` and conditions.
 * Grammar:
 *   or      := and ('||' and)*
 *   and     := unary ('&&' unary)*
 *   unary   := '!' unary | compare
 *   compare := primary (('=='|'!='|'>='|'<='|'>'|'<') primary)?
 *   primary := number | string | true | false | null | path | '(' or ')'
 *   path    := ident ('.' ident)*        // resolved against the artifact JSON; `.length` works on arrays/strings
 * No function calls, no indexing, no access to prototypes.
 */

export class ExpressionError extends Error {}

type Node =
  | { t: 'lit'; v: unknown }
  | { t: 'path'; parts: string[] }
  | { t: 'not'; e: Node }
  | { t: 'bin'; op: string; l: Node; r: Node };

type Token = { k: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; pos: number };

const OPS = ['&&', '||', '==', '!=', '>=', '<=', '>', '<', '!', '(', ')', '.'];

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+(\.[0-9]+)?/.exec(src.slice(i))!;
      out.push({ k: 'num', v: m[0], pos: i }); i += m[0].length; continue;
    }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) throw new ExpressionError(`unterminated string at ${i}`);
      out.push({ k: 'str', v: src.slice(i + 1, end), pos: i }); i = end + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], pos: i }); i += m[0].length; continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new ExpressionError(`unexpected "${c}" at ${i}`);
    out.push({ k: 'op', v: op, pos: i }); i += op.length;
  }
  out.push({ k: 'eof', v: '', pos: src.length });
  return out;
}

export function parseExpression(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p]!;
  const isOp = (v: string) => peek().k === 'op' && peek().v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new ExpressionError(`expected "${v}" at ${peek().pos} in "${src}"`);
    p++;
  };

  const or = (): Node => {
    let l = and();
    while (isOp('||')) { p++; l = { t: 'bin', op: '||', l, r: and() }; }
    return l;
  };
  const and = (): Node => {
    let l = unary();
    while (isOp('&&')) { p++; l = { t: 'bin', op: '&&', l, r: unary() }; }
    return l;
  };
  const unary = (): Node => {
    if (isOp('!')) { p++; return { t: 'not', e: unary() }; }
    return compare();
  };
  const compare = (): Node => {
    const l = primary();
    const tok = peek();
    if (tok.k === 'op' && ['==', '!=', '>=', '<=', '>', '<'].includes(tok.v)) {
      p++;
      return { t: 'bin', op: tok.v, l, r: primary() };
    }
    return l;
  };
  const primary = (): Node => {
    const tok = peek();
    if (tok.k === 'num') { p++; return { t: 'lit', v: Number(tok.v) }; }
    if (tok.k === 'str') { p++; return { t: 'lit', v: tok.v }; }
    if (isOp('(')) { p++; const e = or(); expect(')'); return e; }
    if (tok.k === 'id') {
      p++;
      if (tok.v === 'true') return { t: 'lit', v: true };
      if (tok.v === 'false') return { t: 'lit', v: false };
      if (tok.v === 'null') return { t: 'lit', v: null };
      const parts = [tok.v];
      while (isOp('.')) {
        p++;
        const next = peek();
        if (next.k !== 'id') throw new ExpressionError(`expected field name at ${next.pos} in "${src}"`);
        parts.push(next.v); p++;
      }
      return { t: 'path', parts };
    }
    throw new ExpressionError(`unexpected ${tok.k === 'eof' ? 'end' : `"${tok.v}"`} at ${tok.pos} in "${src}"`);
  };

  const node = or();
  if (peek().k !== 'eof') throw new ExpressionError(`unexpected "${peek().v}" at ${peek().pos} in "${src}"`);
  return node;
}

function resolve(scope: unknown, parts: string[]): unknown {
  let cur = scope;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (part === 'length' && (Array.isArray(cur) || typeof cur === 'string')) { cur = cur.length; continue; }
    if (typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function evalNode(n: Node, scope: unknown): unknown {
  switch (n.t) {
    case 'lit': return n.v;
    case 'path': return resolve(scope, n.parts);
    case 'not': return !evalNode(n.e, scope);
    case 'bin': {
      if (n.op === '&&') return Boolean(evalNode(n.l, scope)) && Boolean(evalNode(n.r, scope));
      if (n.op === '||') return Boolean(evalNode(n.l, scope)) || Boolean(evalNode(n.r, scope));
      const l = evalNode(n.l, scope);
      const r = evalNode(n.r, scope);
      if (n.op === '==') return l === r;
      if (n.op === '!=') return l !== r;
      // Ordering comparisons only between numbers; anything else is false (missing field never auto-passes).
      if (typeof l !== 'number' || typeof r !== 'number') return false;
      if (n.op === '>=') return l >= r;
      if (n.op === '<=') return l <= r;
      if (n.op === '>') return l > r;
      return l < r;
    }
  }
}

export function evaluate(src: string, scope: unknown): boolean {
  return Boolean(evalNode(parseExpression(src), scope));
}
