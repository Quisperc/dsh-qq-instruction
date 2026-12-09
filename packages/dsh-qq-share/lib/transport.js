/**
 * 兼容出口 —— 实际实现已抽到 `dsh-qq-core`（ADR-018）。
 *
 * 保留这个文件是为了不破坏已有导入（share 内部、单测、外部脚本都按
 * `dsh-qq-share/lib/transport.js` 这种路径引用）。新代码请直接用
 * `dsh-qq-core/transport`。
 */
export * from 'dsh-qq-core/transport';
