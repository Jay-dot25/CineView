// Local invalidation token only. Server sessions remain the authorization boundary.
let epoch = 0;
export function currentAuthEpoch(): number { return epoch; }
export function advanceAuthEpoch(): number { return ++epoch; }
