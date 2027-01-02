import type { LoggedAction } from './actions';
import type { SeatId } from './seats';

/**
 * A replay plays its log in order, each move at its time. What was hidden until the lock-in was logged
 * behind the other side's moves; here the two sides of a deployment are merged by time. The order within a
 * side never changes: allies build on each other's moves, the sides do not see each other.
 */
export function byTime(log: readonly LoggedAction[], teamOf: (seat: SeatId) => string | undefined): LoggedAction[] {
    const out: LoggedAction[] = [];
    for (let from = 0; from < log.length; ) {
        const { round } = log[from]!;
        let to = from;
        while (to < log.length && log[to]!.round === round) to++;
        const part = log.slice(from, to);
        out.push(...(round < 1 ? part : mergeSides(part, teamOf)));
        from = to;
    }
    return out;
}

function mergeSides(part: readonly LoggedAction[], teamOf: (seat: SeatId) => string | undefined): LoggedAction[] {
    const sideOf = ({ action }: LoggedAction): string => (action.seat === undefined ? undefined : teamOf(action.seat)) ?? action.team;
    const latest = new Map<string, number>();
    return part
        .map((entry) => {
            const side = sideOf(entry);
            const at = Math.max(latest.get(side) ?? 0, entry.t);
            latest.set(side, at);
            return { entry, at };
        })
        .sort((a, b) => a.at - b.at)
        .map(({ entry }) => entry);
}
