'use client';

import { MapContainer, TileLayer, Marker, Polygon, Popup, useMapEvents } from 'react-leaflet';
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
};

const icon = new L.Icon({
  iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
  iconRetinaUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
  shadowUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
  iconSize: [25, 41],
  iconAnchor: [12, 41],
});

function ClickPicker({ onPick }: { onPick: (lat: number, lon: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(Number(event.latlng.lat.toFixed(6)), Number(event.latlng.lng.toFixed(6)));
    },
  });
  return null;
}

function latlngs(coords: number[][][]) {
  return coords[0].map(([lon, lat]) => [lat, lon] as [number, number]);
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
}: {
  features: FarmMapFeatureView[];
  onMapPick: (lat: number, lon: number) => void;
  initialCenter: [number, number];
}) {
  return (
    <MapContainer center={initialCenter} zoom={14} scrollWheelZoom style={{ height: 520, width: '100%', borderRadius: 12 }}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <ClickPicker onPick={onMapPick} />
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
            {typeof feature.areaAcres === 'number' ? <>Mapped/recorded acres: {feature.areaAcres}<br /></> : null}
            {feature.notes ? <>{feature.notes}<br /></> : null}
            Source: {feature.source}
          </Popup>
        </Marker>
      ) : (
        <Polygon key={feature._id} positions={latlngs(feature.geometry.coordinates)}>
          <Popup>
            <strong>{feature.label}</strong><br />
            Farm block boundary (approximate)<br />
            {linkedBlock(feature) ? <>Plantation block: {linkedBlock(feature)}<br /></> : <>Unlinked legacy boundary<br /></>}
            {typeof feature.areaAcres === 'number' ? <>Mapped/recorded acres: {feature.areaAcres}<br /></> : null}
            {feature.notes ? <>{feature.notes}<br /></> : null}
          </Popup>
        </Polygon>
      ))}
    </MapContainer>
  );
}
