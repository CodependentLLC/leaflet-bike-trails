declare module 'osmtogeojson' {
const toGeoJSON: (osmJson: any) => GeoJSON.FeatureCollection
export default toGeoJSON
}