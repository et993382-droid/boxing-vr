/** 짧고 충돌 가능성이 낮은 로컬 id 생성기 (순수 모듈) */
export function createId(prefix: string, nowMs: number = Date.now(), rand: number = Math.random()): string {
  const safeRand = Number.isFinite(rand) ? Math.abs(rand) : 0;
  const r = Math.floor((safeRand % 1) * 36 ** 4)
    .toString(36)
    .padStart(4, '0')
    .slice(0, 4);
  return `${prefix}-${Math.trunc(nowMs).toString(36)}-${r}`;
}
