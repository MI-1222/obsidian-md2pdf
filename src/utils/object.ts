/** オブジェクトの入れ子の各プロパティも読み取り専用にした型。 */
export type DeepReadonly<T> = T extends object
  ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
  : T;

/**
 * 値がプレーンオブジェクト (JSON オブジェクト) かどうかを判定する。
 *
 * @param value - 判定対象の値。
 * @returns プレーンオブジェクトの場合は true、それ以外は false。
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * プレーンオブジェクトと配列を入れ子も含めて複製する。
 * それ以外の値 (プリミティブ値、クラスのインスタンスなど) はそのまま返す。
 *
 * @template T - 複製する値の型。
 * @param value - 複製する値。
 * @returns 元の値と構造を共有しない複製。
 */
export function deepClone<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item as unknown)) as T;
  }
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) {
      result[key] = deepClone(child);
    }
    return result as T;
  }
  return value;
}

/**
 * オブジェクトを入れ子も含めて凍結する。
 *
 * @template T - 凍結するオブジェクトの型。
 * @param value - 凍結するオブジェクト (その場で凍結する)。
 * @returns 引数と同じオブジェクト。
 */
export function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

/**
 * 2 つのオブジェクトを再帰的にディープマージする。
 * デフォルト設定に対して保存済みデータをマージし、欠落しているキーを安全に補完する。
 * 結果の入れ子のオブジェクトは、`target` と `source` のどちらとも共有しない。
 *
 * @template T - ターゲットオブジェクトの型。
 * @param target - ベースとなるターゲットオブジェクト (通常はデフォルト設定)。
 * @param source - 上書きするソースオブジェクト (通常は読み込んだ保存データ)。
 * @returns ディープマージされた新しいオブジェクト。
 */
export function deepMerge<T>(target: T, source: unknown): T {
  if (!isPlainObject(target)) {
    return deepClone((source !== undefined ? source : target) as T);
  }

  const result = deepClone(target) as Record<string, unknown>;

  if (!isPlainObject(source)) {
    return result as T;
  }

  for (const [key, sourceValue] of Object.entries(source)) {
    if (sourceValue === undefined) {
      continue;
    }

    const targetValue = result[key];

    if (isPlainObject(targetValue) && isPlainObject(sourceValue)) {
      result[key] = deepMerge(targetValue, sourceValue);
    } else {
      result[key] = deepClone(sourceValue);
    }
  }

  return result as T;
}
