import type { BufferAttribute, InstancedBufferAttribute } from 'three';

/**
 * Marks per-instance buffers for upload — their first `n` instances only. A pool is made for
 * its worst case (thousands of slots) but draws a few: three would send the whole buffer each
 * time without a range. `n` = 0 sends nothing.
 */
export function uploadFirst(n: number, ...attrs: (BufferAttribute | InstancedBufferAttribute | null | undefined)[]): void {
    if (n <= 0) return;
    for (const attr of attrs) {
        if (!attr) continue;
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, n * attr.itemSize);
        attr.needsUpdate = true;
    }
}
