declare module "polygon-clipping" {
  export type Pair = [number, number];
  export type Ring = Pair[];
  export type Polygon = Ring[];
  export type MultiPolygon = Polygon[];
  export type Geom = Polygon | MultiPolygon;

  interface PolygonClippingAPI {
    intersection(geom: Geom, ...geoms: Geom[]): MultiPolygon;
    difference(subjectGeom: Geom, ...clipGeoms: Geom[]): MultiPolygon;
    union(geom: Geom, ...geoms: Geom[]): MultiPolygon;
    xor(geom: Geom, ...geoms: Geom[]): MultiPolygon;
  }

  const polygonClipping: PolygonClippingAPI;
  export default polygonClipping;
}
