/** Shared architectural offsets in metres, +Z toward the audience. */
export const SCREEN_ASSEMBLY = {
  pictureZ: 0,
  backingZ: -0.004,
  iframeZ: 0.01,
  maskFrontZ: 0.012,
  prosceniumFaceZ: -0.06,
  maskWidth: 0.22,
} as const;

/** The apron stops before the front row's footprint, never underneath it. */
export function stageApron(screenZ:number, firstRowFrontZ:number) {
  const start=screenZ-0.03;
  const end=Math.max(start, firstRowFrontZ-0.2);
  return {start,end,depth:end-start,center:(start+end)/2};
}
