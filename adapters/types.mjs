/** @typedef {"mobile"|"web"|"desktop"|"component"} SurfaceType
 * @typedef {{width:number,height:number,deviceScaleFactor?:number}} Viewport
 * @typedef {{surfaceType:SurfaceType,viewport?:Viewport,frame:"phone"|"browser"|"frameless",
 * routeOrUrl:string,canonicalId:string,metadata:object}} SurfaceCapture
 * @typedef {{surfaceType:SurfaceType,normalizeKey:(raw:string,context?:object)=>string,
 * detectFrame:(capture:object)=>SurfaceCapture["frame"],
 * capture:(row:object,context?:object)=>SurfaceCapture,
 * ingestRun:(inputDir:string,options?:object)=>Promise<{entries:object[],stage?:Function,sourceSha?:string}>}} SurfaceAdapter
 */
export function check(ok, message) {
  if (!ok) throw new Error(message);
}
export function viewport({ width, height, deviceScaleFactor } = {}) {
  check(
    [width, height].every((n) => Number.isSafeInteger(n) && n > 0),
    "invalid viewport",
  );
  check(
    deviceScaleFactor === undefined ||
      (Number.isFinite(deviceScaleFactor) && deviceScaleFactor > 0),
    "invalid scale",
  );
  return {
    width,
    height,
    ...(deviceScaleFactor !== undefined && { deviceScaleFactor }),
  };
}
