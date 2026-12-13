declare module 'imagetracerjs' {
  export interface PathPoint {
    x: number;
    y: number;
    t?: number;
    linesegment?: number;
  }
  export interface ScannedPath {
    points: PathPoint[];
    boundingbox: number[];
    holechildren: number[];
    isholepath: boolean;
  }
  export interface Segment {
    type: 'L' | 'Q';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x3?: number;
    y3?: number;
  }
  export interface TracedPath {
    segments: Segment[];
    boundingbox: number[];
    holechildren: number[];
    isholepath: boolean;
  }
  export interface ImageTracerApi {
    /** エッジノード配列を走査して輪郭を取り出す (arr は破壊的に変更される) */
    pathscan(arr: ArrayLike<number>[], pathomit: number): ScannedPath[];
    internodes(paths: ScannedPath[], options: { rightangleenhance: boolean }): ScannedPath[];
    batchtracepaths(paths: ScannedPath[], ltres: number, qtres: number): TracedPath[];
  }
  const ImageTracer: ImageTracerApi;
  export default ImageTracer;
}
