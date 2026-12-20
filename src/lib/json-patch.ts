/**
 * JSON Patch（RFC 6902）の差分を作る最小限の実装（F04 の編集記録）。
 * 依存を増やさないため自前で持つ。add / remove / replace だけを出す。
 * 配列は同じ位置どうしで比べ、長さの差は末尾の add / remove で表す（記録用なので最短である必要はない）。
 */
export type PatchOp =
  | { op: "add"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "replace"; path: string; value: unknown };

const esc = (k: string) => k.replace(/~/g, "~0").replace(/\//g, "~1");
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function diff(a: unknown, b: unknown, path = ""): PatchOp[] {
  if (Object.is(a, b)) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    const ops: PatchOp[] = [];
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) ops.push(...diff(a[i], b[i], `${path}/${i}`));
    // 末尾を消すときは後ろから（パスがずれないように）
    for (let i = a.length - 1; i >= n; i--) ops.push({ op: "remove", path: `${path}/${i}` });
    for (let i = n; i < b.length; i++) ops.push({ op: "add", path: `${path}/${i}`, value: b[i] });
    return ops;
  }
  if (isObj(a) && isObj(b)) {
    const ops: PatchOp[] = [];
    for (const k of Object.keys(a)) {
      if (!(k in b) || b[k] === undefined) {
        if (a[k] !== undefined) ops.push({ op: "remove", path: `${path}/${esc(k)}` });
      } else ops.push(...diff(a[k], b[k], `${path}/${esc(k)}`));
    }
    for (const k of Object.keys(b)) {
      if ((!(k in a) || a[k] === undefined) && b[k] !== undefined) ops.push({ op: "add", path: `${path}/${esc(k)}`, value: b[k] });
    }
    return ops;
  }
  return [{ op: "replace", path: path || "", value: b }];
}

/** パッチを当てる（記録の検証・テスト用） */
export function applyPatch<T>(doc: T, ops: PatchOp[]): T {
  let root: unknown = structuredClone(doc);
  for (const o of ops) {
    if (o.path === "") {
      root = o.op === "remove" ? undefined : structuredClone(o.value);
      continue;
    }
    const keys = o.path.slice(1).split("/").map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
    const last = keys.pop()!;
    let cur = root as Record<string, unknown> | unknown[];
    for (const k of keys) cur = (cur as Record<string, unknown>)[k] as Record<string, unknown> | unknown[];
    if (Array.isArray(cur)) {
      const i = last === "-" ? cur.length : Number(last);
      if (o.op === "add") cur.splice(i, 0, structuredClone(o.value));
      else if (o.op === "remove") cur.splice(i, 1);
      else cur[i] = structuredClone(o.value);
    } else {
      if (o.op === "remove") delete cur[last];
      else cur[last] = structuredClone(o.value);
    }
  }
  return root as T;
}

/** 記録の集計用: どの部分を何回直したか（例: captions.text 3, clips 1, look 1） */
export function summarize(ops: PatchOp[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of ops) {
    const parts = o.path.split("/").filter(Boolean);
    const top = parts[0] ?? "";
    const field = parts.find((p, i) => i > 0 && !/^\d+$/.test(p));
    const key = field ? `${top}.${field}` : top;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}
