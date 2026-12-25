'use client';

import {
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export type FarmMapFeatureView = {
  _id: string;
  featureType: 'block' | 'hive' | 'inspection_point' | 'access_point' | 'other';
  geometryType: 'Point' | 'Polygon';
  geometry: { type: 'Point' | 'Polygon'; coordinates: any };
  label: string;
  organizationId?: string;
  plantationId?: string | { _id: string; blockId: string; location?: string; areaAcres?: number };
  blockCode?: string;
  areaAcres?: number;
  notes?: string;
  source: 'manual' | 'gps' | 'imported';
  revision?: number;
  coverageStatus?: 'partial' | 'complete';
  boundaryHistory?: Array<{ revision: number; geometry: any; areaAcres?: number; notes?: string; changedBy: string; changedAt: string; reason: string }>;
};

const icon = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

function MapInteraction({
  onMapPick,
  drawingEnabled,
  onDrawVertex,
  onMoveDraftVertex,
}: {
  onMapPick: (lat: number, lon: number) => void;
  drawingEnabled: boolean;
  onDrawVertex: (lat: number, lon: number) => void;
  onMoveDraftVertex: (index: number, lat: number, lon: number) => void;
}) {
  useMapEvents({
    click(event) {
      const latitude = Number(event.latlng.lat.toFixed(6));
      const longitude = Number(event.latlng.lng.toFixed(6));
      if (drawingEnabled) onDrawVertex(latitude, longitude);
      else onMapPick(latitude, longitude);
    },
  });
  return null;
}

function polygonLatLngs(coordinates: number[][][]) {
  return coordinates[0].map(([longitude, latitude]) => [latitude, longitude] as [number, number]);
}

function linkedBlock(feature: FarmMapFeatureView) {
  return typeof feature.plantationId === 'object'
    ? feature.plantationId.blockId
    : feature.blockCode;
}

export default function FarmMapClient({
  features,
  onMapPick,
  initialCenter,
  drawingEnabled = false,
  draftVertices = [],
  onDrawVertex,
  onMoveDraftVertex,
}: {
  features: FarmMapFeatureView[];
  onMapPick: (lat: number, lon: number) => void;
  initialCenter: [number, number];
  drawingEnabled?: boolean;
  draftVertices?: [number, number][];
  onDrawVertex: (lat: number, lon: number) => void;
  onMoveDraftVertex: (index: number, lat: number, lon: number) => void;
}) {
  return (
    <MapContainer
      center={initialCenter}
      zoom={14}
      scrollWheelZoom
      style={{ height: 520, width: '100%', borderRadius: 12, cursor: drawingEnabled ? 'crosshair' : 'grab' }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapInteraction
        onMapPick={onMapPick}
        drawingEnabled={drawingEnabled}
        onDrawVertex={onDrawVertex}
        onMoveDraftVertex={onMoveDraftVertex}
      />

      {features.map(feature => feature.geometryType === 'Point' ? (
        <Marker
          key={feature._id}
          position={[feature.geometry.coordinates[1], feature.geometry.coordinates[0]]}
          icon={icon}
        >
          <Popup>
            <strong>{feature.label}</strong><br />
            Type: {feature.featureType.replaceAll('_', ' ')}<br />
            {linkedBlock(feature) ? <>Plantation block: {linkedBlock(feature)}<br /></> : null}
            {typeof feature.areaAcres === 'number' ? <>Mapped / recorded acres: {feature.areaAcres}<br /></> : null}
            {feature.notes ? <>{feature.notes}<br /></> : null}
            Source: {feature.source}
          </Popup>
        </Marker>
      ) : (
        <Polygon key={feature._id} positions={polygonLatLngs(feature.geometry.coordinates)}>
          <Popup>
            <strong>{feature.label}</strong><br />
            Farm block boundary (operational reference)<br />
            {linkedBlock(feature) ? <>Plantation block: {linkedBlock(feature)}<br /></> : null}
            {typeof feature.areaAcres === 'number' ? <>Mapped / recorded acres: {feature.areaAcres}<br /></> : null}
            {feature.notes ? <>{feature.notes}<br /></> : null}
          </Popup>
        </Polygon>
      ))}

      {draftVertices.length >= 2 ? (
        <Polyline
          positions={draftVertices}
          pathOptions={{ color: '#2563eb', weight: 3, dashArray: '7 6' }}
        />
      ) : null}
      {draftVertices.map(([latitude, longitude], index) => (
        <Marker
          key={`draft-${index}`}
          position={[latitude, longitude]}
          icon={icon}
          draggable
          eventHandlers={{
            dragend(event) {
              const point = event.target.getLatLng();
              onMoveDraftVertex(index, Number(point.lat.toFixed(6)), Number(point.lng.toFixed(6)));
            },
          }}
        >
          <Popup>Boundary vertex {index + 1} - drag to adjust</Popup>
        </Marker>
      ))}
      {draftVertices.length >= 3 ? (
        <Polygon
          positions={draftVertices}
          pathOptions={{ color: '#1d4ed8', weight: 2, fillColor: '#60a5fa', fillOpacity: 0.18 }}
        />
      ) : null}
    </MapContainer>
  );
}
