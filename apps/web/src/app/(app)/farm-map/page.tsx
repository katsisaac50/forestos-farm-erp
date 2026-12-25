'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getData, patchData, postData } from '@/lib/api';
import type { FarmMapFeatureView } from '@/components/farm-map/FarmMapClient';

type PlantationOption = { _id: string; blockId: string; location?: string; areaAcres?: number };
type BoundaryRevision = { revision: number; geometry: any; areaAcres?: number; notes?: string; changedBy: string; changedAt: string; reason: string };

const FarmMapClient = dynamic(
  () => import('@/components/farm-map/FarmMapClient'),
  {
    ssr: false,
    loading: () => <div className="card">Loading map…</div>,
  },
);

type FeatureType = 'block' | 'hive' | 'inspection_point' | 'access_point' | 'other';
type GeometryType = 'Point' | 'Polygon';

function parseRing(text: string): number[][] {
  const points = text
    .split(/\n|;/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const values = line.split(',').map(value => Number(value.trim()));
      if (values.length !== 2 || !values.every(Number.isFinite)) {
        throw new Error('Each boundary line must contain latitude,longitude.');
      }

      const [latitude, longitude] = values;
      if (
        latitude < -90 || latitude > 90 ||
        longitude < -180 || longitude > 180
      ) {
        throw new Error('A boundary coordinate is outside the valid latitude or longitude range.');
      }

      return [longitude, latitude];
    });

  if (points.length < 3) {
    throw new Error('Enter at least three boundary vertices.');
  }

  if (
    points[0][0] !== points[points.length - 1][0] ||
    points[0][1] !== points[points.length - 1][1]
  ) {
    points.push([...points[0]]);
  }

  if (points.length > 501) {
    throw new Error('A boundary can contain a maximum of 500 vertices.');
  }

  const unique = new Set(points.slice(0, -1).map(point => point.join(',')));
  if (unique.size < 3) {
    throw new Error('A boundary needs at least three unique vertices.');
  }

  // Reject degenerate rings with zero planar area.
  let twiceArea = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    twiceArea += current[0] * next[1] - next[0] * current[1];
  }
  if (Math.abs(twiceArea) < 1e-12) {
    throw new Error('The boundary has no measurable enclosed area. Check the vertices.');
  }

  return points;
}

function extractFeatures(value: any): FarmMapFeatureView[] {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.data?.items)) return value.data.items;
  if (Array.isArray(value?.features)) return value.features;
  return [];
}

function featureTypeLabel(value: string): string {
  return value.replaceAll('_', ' ');
}

export default function FarmMapPage() {
  const [features, setFeatures] = useState<FarmMapFeatureView[]>([]);
  const [plantations, setPlantations] = useState<PlantationOption[]>([]);
  const [plantationsLoading, setPlantationsLoading] = useState(false);
  const [plantationId, setPlantationId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [editingFeature, setEditingFeature] = useState<FarmMapFeatureView | null>(null);
  const [editReason, setEditReason] = useState('');
  const [completeBoundary, setCompleteBoundary] = useState(false);
  const [historyFeature, setHistoryFeature] = useState<FarmMapFeatureView | null>(null);
  const [restoringRevision, setRestoringRevision] = useState<number | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'success' | 'error' | 'info'>('info');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | FeatureType>('all');

  const [featureType, setFeatureType] = useState<FeatureType>('block');
  const [label, setLabel] = useState('');
  const [areaAcres, setAreaAcres] = useState('');
  const [notes, setNotes] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [ringText, setRingText] = useState('');
  const [drawingEnabled, setDrawingEnabled] = useState(false);
  const [draftVertices, setDraftVertices] = useState<[number, number][]>([]);
  const [source, setSource] = useState<'manual' | 'gps'>('manual');

  const center = useMemo<[number, number]>(() => {
    const point = features.find(feature =>
      feature.geometryType === 'Point' &&
      Array.isArray(feature.geometry?.coordinates) &&
      feature.geometry.coordinates.length >= 2
    );

    return point
      ? [point.geometry.coordinates[1], point.geometry.coordinates[0]]
      : [0.3476, 32.5825];
  }, [features]);

  const load = useCallback(async () => {
    setLoading(true);
    setMessage('');
    try {
      const response = await getData<any>('/farm-map');
      setFeatures(extractFeatures(response));
      setPlantationsLoading(true);
      try {
        const plantationResponse = await getData<any>('/plantations');
        const plantationRows = Array.isArray(plantationResponse)
          ? plantationResponse
          : Array.isArray(plantationResponse?.items)
            ? plantationResponse.items
            : Array.isArray(plantationResponse?.data)
              ? plantationResponse.data : [];
        setPlantations(plantationRows.filter((row: any) => row?._id && row?.blockId));
      } catch {
        setPlantations([]);
        setMessage('Map features loaded, but Plantation Register records could not be loaded. Check your organisation selection and permissions.');
        setMessageTone('error');
      } finally {
        setPlantationsLoading(false);
      }
    } catch (error: any) {
      setMessage(error?.message || 'Could not load map features. Check your connection and sign-in status.');
      setMessageTone('error');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function addBoundaryVertex(latitude: number, longitude: number) {
    setDraftVertices(current => {
      const next = [...current, [latitude, longitude] as [number, number]];
      setRingText(next.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\\n'));
      if (next.length >= 3) setAreaAcres(calculateAreaAcres(next).toFixed(2));
      return next;
    });
  }

  function calculateAreaAcres(vertices: [number, number][]): number {
    // Spherical polygon area estimate; operational reference only, not a survey.
    const earthRadiusMetres = 6378137;
    let sum = 0;
    for (let index = 0; index < vertices.length; index += 1) {
      const current = vertices[index];
      const next = vertices[(index + 1) % vertices.length];
      const latitude1 = current[0] * Math.PI / 180;
      const latitude2 = next[0] * Math.PI / 180;
      const longitudeDelta = (next[1] - current[1]) * Math.PI / 180;
      sum += longitudeDelta * (2 + Math.sin(latitude1) + Math.sin(latitude2));
    }
    const squareMetres = Math.abs(sum * earthRadiusMetres * earthRadiusMetres / 2);
    return squareMetres / 4046.8564224;
  }

  function finishBoundaryDrawing() {
    try {
      if (draftVertices.length < 3) {
        throw new Error('Add at least three boundary points before finishing the polygon.');
      }
      const text = draftVertices.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n');
      const ring = parseRing(text);
      const acres = calculateAreaAcres(draftVertices);
      if (!Number.isFinite(acres) || acres <= 0) {
        throw new Error('The drawn boundary has no measurable area. Add points around the actual perimeter.');
      }
      setRingText(ring.slice(0, -1).map(([lon, lat]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\n'));
      setAreaAcres(acres.toFixed(2));
      setDrawingEnabled(false);
      setMessage(`Boundary captured with ${draftVertices.length} vertices. Approximate mapped area: ${acres.toFixed(2)} acres. Review before saving.`);
      setMessageTone('info');
    } catch (error: any) {
      setMessage(error?.message || 'Could not finish the boundary.');
      setMessageTone('error');
    }
  }

  function moveBoundaryVertex(index: number, lat: number, lon: number) {
    setDraftVertices(current => {
      const next = current.map((point, pointIndex) => pointIndex === index ? [lat, lon] as [number, number] : point);
      setRingText(next.map(([y, x]) => `${y.toFixed(6)},${x.toFixed(6)}`).join('\\n'));
      if (next.length >= 3) setAreaAcres(calculateAreaAcres(next).toFixed(2));
      return next;
    });
  }

  function removeBoundaryVertex(index: number) {
    setDraftVertices(current => {
      const next = current.filter((_, pointIndex) => pointIndex !== index);
      setRingText(next.map(([y, x]) => `${y.toFixed(6)},${x.toFixed(6)}`).join('\\n'));
      setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
      return next;
    });
  }

  function undoBoundaryVertex() {
    setDraftVertices(current => {
      const next = current.slice(0, -1);
      setRingText(next.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\\n'));
      setAreaAcres(next.length >= 3 ? calculateAreaAcres(next).toFixed(2) : '');
      return next;
    });
  }

  function openEditBoundary(feature: FarmMapFeatureView) {
    if (feature.featureType !== 'block' || feature.geometryType !== 'Polygon') return;
    const ring = feature.geometry?.coordinates?.[0];
    if (!Array.isArray(ring) || ring.length < 4) {
      setMessage('This boundary geometry cannot be edited because its polygon ring is invalid.');
      setMessageTone('error');
      return;
    }
    const vertices = ring.slice(0, -1).map(([lon, lat]: number[]) => [lat, lon] as [number, number]);
    setEditingFeature(feature);
    setFeatureType('block');
    setPlantationId(typeof feature.plantationId === 'object' ? feature.plantationId._id : '');
    setLabel(feature.label);
    setNotes(feature.notes || '');
    setDraftVertices(vertices);
    setRingText(vertices.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`).join('\\n'));
    setAreaAcres(typeof feature.areaAcres === 'number' ? String(feature.areaAcres) : '');
    setCompleteBoundary(feature.coverageStatus === 'complete');
    setEditReason('');
    setDrawingEnabled(false);
    setFormOpen(true);
    setMessage(`Editing ${feature.blockCode || feature.label}. Drag map markers to move vertices, add points, or remove vertices below.`);
    setMessageTone('info');
  }

  async function restoreBoundary(feature: FarmMapFeatureView, revision: number) {
    const currentRevision = Number(feature.revision || 1);
    const reason = window.prompt(`Restore boundary revision ${revision}. Enter a reason:`);
    if (!reason?.trim()) return;
    setRestoringRevision(revision);
    try {
      await postData(`/farm-map/${encodeURIComponent(feature._id)}/boundary/restore/${revision}`, {
        reason: reason.trim(),
        expectedRevision: currentRevision,
      });
      setMessage(`Boundary revision ${revision} restored as a new revision.`);
      setMessageTone('success');
      await load();
      setHistoryFeature(null);
    } catch (error: any) {
      setMessage(error?.message || 'Could not restore the selected boundary revision.');
      setMessageTone('error');
    } finally {
      setRestoringRevision(null);
    }
  }

  function selectFeatureType(nextType: FeatureType) {
    setFeatureType(nextType);
    setPlantationId('');
    setLabel('');
    setAreaAcres('');
    setRingText('');
    setLatitude('');
    setLongitude('');
    setDraftVertices([]);
    setDrawingEnabled(false);
    setSource('manual');
    setMessage('');
  }

  function openCreateForm() {
    setEditingFeature(null);
    setEditReason('');
    setCompleteBoundary(false);
    // Start every new feature with a clean form; never reuse browser-restored sample values.
    setFeatureType('block');
    setPlantationId('');
    setLabel('');
    setAreaAcres('');
    setNotes('');
    setLatitude('');
    setLongitude('');
    setRingText('');
    setDrawingEnabled(false);
    setDraftVertices([]);
    setSource('manual');
    setFormOpen(true);
    setMessage('');
  }

  function pickMapPoint(lat: number, lon: number) {
    if (editingFeature) return;
    setLatitude(String(lat));
    setLongitude(String(lon));
    setSource('manual');
    setFeatureType(current => current === 'block' ? 'hive' : current);
    setFormOpen(true);
    setMessage('Map point selected. Complete the feature details and save to record it.');
    setMessageTone('info');
  }

  function useGps() {
    if (!navigator.geolocation) {
      setMessage('This browser does not provide device geolocation.');
      setMessageTone('error');
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      position => {
        setLatitude(position.coords.latitude.toFixed(6));
        setLongitude(position.coords.longitude.toFixed(6));
        setSource('gps');
        setGpsBusy(false);
        setMessage(
          `GPS captured. Device-reported accuracy: approximately ${Math.round(position.coords.accuracy)} m. This is not independently surveyed.`
        );
        setMessageTone('info');
      },
      error => {
        setGpsBusy(false);
        setMessage(`GPS could not be read: ${error.message}`);
        setMessageTone('error');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function resetForm() {
    setFeatureType('block');
    setLabel('');
    setPlantationId('');
    setAreaAcres('');
    setNotes('');
    setLatitude('');
    setLongitude('');
    setRingText('');
    setDrawingEnabled(false);
    setDraftVertices([]);
    setSource('manual');
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    setMessage('');
    try {
      if (!label.trim()) throw new Error('Enter a feature label.');

      let geometryType: GeometryType;
      let geometry: any;

      if (featureType === 'block') {
        if (!plantationId) throw new Error('Select a Plantation Register block before saving its boundary.');
        geometryType = 'Polygon';
        geometry = {
          type: 'Polygon',
          coordinates: [parseRing(editingFeature && draftVertices.length >= 3
            ? draftVertices.map(([lat, lon]) => `${lat},${lon}`).join('\\n')
            : ringText)],
        };
      } else {
        geometryType = 'Point';
        const lat = Number(latitude);
        const lon = Number(longitude);

        if (
          !latitude.trim() || !longitude.trim() ||
          !Number.isFinite(lat) || !Number.isFinite(lon) ||
          lat < -90 || lat > 90 || lon < -180 || lon > 180
        ) {
          throw new Error('Select a point on the map, capture GPS, or enter valid coordinates.');
        }

        geometry = { type: 'Point', coordinates: [lon, lat] };
      }

      const payload: any = {
        featureType,
        geometryType,
        geometry,
        label: label.trim(),
        source,
      };

      if (featureType === 'block') payload.plantationId = plantationId;

      if (areaAcres.trim()) {
        const acres = Number(areaAcres);
        if (!Number.isFinite(acres) || acres < 0 || acres > 100000) {
          throw new Error('Recorded acres must be between 0 and 100,000.');
        }
        payload.areaAcres = acres;
      }

      if (notes.trim()) payload.notes = notes.trim();

      setSaving(true);
      if (editingFeature) {
        if (!editReason.trim()) throw new Error('Enter a reason for this boundary adjustment.');
        await patchData(`/farm-map/${encodeURIComponent(editingFeature._id)}/boundary`, {
          geometry,
          areaAcres: areaAcres.trim() ? Number(areaAcres) : undefined,
          notes: notes.trim() || undefined,
          reason: editReason.trim(),
          expectedRevision: Number(editingFeature.revision || 1),
          completeBoundary,
        });
      } else {
        await postData('/farm-map', payload);
      }
      setMessage(editingFeature ? 'Plantation boundary updated. Previous geometry retained in version history.' : 'Map feature saved successfully.');
      setMessageTone('success');
      resetForm();
      setEditingFeature(null);
      setFormOpen(false);
      await load();
    } catch (error: any) {
      setMessage(error?.message || 'Could not save the map feature.');
      setMessageTone('error');
    } finally {
      setSaving(false);
    }
  }

  async function archive(id: string) {
    if (!id || archivingId) return;
    if (!window.confirm('Archive this map feature? It will be removed from the active register.')) return;

    setArchivingId(id);
    setMessage('');
    try {
      await postData(`/farm-map/${encodeURIComponent(id)}/archive`, {});
      setMessage('Feature archived successfully.');
      setMessageTone('success');
      await load();
    } catch (error: any) {
      setMessage(error?.message || 'Could not archive this feature. Check your permissions.');
      setMessageTone('error');
    } finally {
      setArchivingId(null);
    }
  }

  const pointCount = features.filter(feature => feature.geometryType === 'Point').length;
  const blockCount = features.filter(feature => feature.featureType === 'block').length;
  const mappedPlantationIds = new Set(features
    .filter(feature => feature.featureType === 'block')
    .map(feature => typeof feature.plantationId === 'object' ? feature.plantationId?._id : feature.plantationId)
    .filter(Boolean));
  const unmappedPlantations = plantations.filter(plantation => !mappedPlantationIds.has(plantation._id));

  const filteredFeatures = useMemo(() => {
    const query = search.trim().toLowerCase();
    return features.filter(feature => {
      const matchesType = typeFilter === 'all' || feature.featureType === typeFilter;
      const matchesSearch = !query || [
        feature.label,
        feature.blockCode,
        (typeof feature.plantationId === 'object' ? feature.plantationId?.blockId : feature.blockCode),
        feature.source,
        feature.notes,
      ].some(value => String(value || '').toLowerCase().includes(query));
      return matchesType && matchesSearch;
    });
  }, [features, search, typeFilter]);

  return (
    <main className="farm-map-page" style={{ maxWidth: 1280, margin: '0 auto', display: 'grid', gap: 20 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <p style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', opacity: 0.65 }}>
            FORESTOS / LAND & SPATIAL DATA
          </p>
          <h1 style={{ marginBottom: 8 }}>Farm Mapping &amp; Geospatial Intelligence</h1>
          <p style={{ marginTop: 0 }}>
            Map farm blocks, eucalyptus areas, apiary sites, inspections and access points.
          </p>
          <p style={{ fontSize: 13, marginBottom: 0 }}>
            <strong>Data note:</strong> GPS and mapped geometry are operational references, not surveyed or legal boundaries and not proof of acreage.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="fm-btn fm-btn--secondary" type="button" onClick={() => void load()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh map'}
          </button>
          <button className="fm-btn fm-btn--primary" type="button" onClick={openCreateForm}>
            + Add feature
          </button>
        </div>
      </header>

      {message ? (
        <div
          className="card"
          role="status"
          aria-live="polite"
          style={{
            borderLeft: `4px solid ${messageTone === 'error' ? '#b42318' : messageTone === 'success' ? '#16803c' : '#64748b'}`,
          }}
        >
          {message}
        </div>
      ) : null}

      <section className="card" style={{ display: 'grid', gap: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>Map overview</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, opacity: 0.7 }}>Select a location on the map to start recording a point feature.</p>
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <span>Active features: <strong>{features.length.toLocaleString()}</strong></span>
            <span>Block polygons: <strong>{blockCount.toLocaleString()}</strong></span>
            <span>Point features: <strong>{pointCount.toLocaleString()}</strong></span>
            <span>Not mapped blocks: <strong>{unmappedPlantations.length.toLocaleString()}</strong></span>
          </div>
        </div>

        {loading && features.length === 0 ? (
          <p>Loading mapped features…</p>
        ) : (
          <FarmMapClient
            features={features}
            onMapPick={pickMapPoint}
            initialCenter={center}
            drawingEnabled={drawingEnabled}
            draftVertices={draftVertices}
            onDrawVertex={addBoundaryVertex}
            onMoveDraftVertex={moveBoundaryVertex}
          />
        )}

        {drawingEnabled ? (
          <div className="card" role="status" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', borderLeft: '4px solid #2563eb' }}>
            <div>
              <strong>DRAWING MODE · {label || 'selected block'}</strong>
              <div style={{ fontSize: 13, opacity: 0.75 }}>Click the map to add perimeter points. Use at least three points and trace the actual block edge.</div>
              <div style={{ fontSize: 13, marginTop: 4 }}>Vertices added: <strong>{draftVertices.length}</strong></div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="fm-btn fm-btn--secondary" type="button" onClick={undoBoundaryVertex} disabled={draftVertices.length === 0}>Undo last point</button>
              <button className="fm-btn fm-btn--success" type="button" onClick={finishBoundaryDrawing} disabled={draftVertices.length < 3}>Finish drawing</button>
              <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); }} >Cancel drawing</button>
            </div>
          </div>
        ) : null}

        <p style={{ fontSize: 12, margin: 0, opacity: 0.7 }}>
          OpenStreetMap tiles require an internet connection. Offline map tiles are not included.
        </p>
      </section>

      {formOpen ? (
        <section className="card" aria-labelledby="farm-map-form-title">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
            <div>
              <h2 id="farm-map-form-title" style={{ marginBottom: 6 }}>{editingFeature ? `Edit boundary - ${editingFeature.blockCode || editingFeature.label}` : "Add a map feature"}</h2>
              <p className="fm-form-hint">{editingFeature ? 'Adjust the saved boundary. Drag existing map vertices, add points by clicking the map, or remove vertices. The previous geometry will be retained in version history.' : 'Start with a registered plantation block. Select its record, then draw the real perimeter directly on the map. The mapped area is an operational estimate and will not change registered acreage.'}</p>
              <p style={{ marginTop: 0, fontSize: 13, opacity: 0.75 }}>
                Record a point or link a new block boundary to an existing Plantation Register record.
              </p>
            </div>
            <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); setFormOpen(false); setEditingFeature(null); }} disabled={saving}>Close</button>
          </div>

          <form onSubmit={save} style={{ display: 'grid', gap: 12, maxWidth: 820 }}>
            {!editingFeature ? <fieldset className="fm-type-fieldset">
              <legend>What would you like to map?</legend>
              <div className="fm-type-grid" role="group" aria-label="Choose a map feature type">
                <button type="button" className={`fm-type-option ${featureType === 'block' ? 'is-selected' : ''}`} aria-pressed={featureType === 'block'} onClick={() => selectFeatureType('block')}>
                  <span className="fm-type-icon" aria-hidden="true">▱</span>
                  <span className="fm-type-copy"><strong>Farm block boundary</strong><small>Draw a registered plantation perimeter</small></span>
                  <span className="fm-type-check" aria-hidden="true">{featureType === 'block' ? '✓' : ''}</span>
                </button>
                <button type="button" className={`fm-type-option ${featureType === 'hive' ? 'is-selected' : ''}`} aria-pressed={featureType === 'hive'} onClick={() => selectFeatureType('hive')}>
                  <span className="fm-type-icon" aria-hidden="true">♧</span>
                  <span className="fm-type-copy"><strong>Hive / apiary</strong><small>Record a hive or apiary location</small></span>
                  <span className="fm-type-check" aria-hidden="true">{featureType === 'hive' ? '✓' : ''}</span>
                </button>
                <button type="button" className={`fm-type-option ${featureType === 'inspection_point' ? 'is-selected' : ''}`} aria-pressed={featureType === 'inspection_point'} onClick={() => selectFeatureType('inspection_point')}>
                  <span className="fm-type-icon" aria-hidden="true">⌖</span>
                  <span className="fm-type-copy"><strong>Inspection point</strong><small>Mark a monitoring or inspection site</small></span>
                  <span className="fm-type-check" aria-hidden="true">{featureType === 'inspection_point' ? '✓' : ''}</span>
                </button>
                <button type="button" className={`fm-type-option ${featureType === 'access_point' ? 'is-selected' : ''}`} aria-pressed={featureType === 'access_point'} onClick={() => selectFeatureType('access_point')}>
                  <span className="fm-type-icon" aria-hidden="true">↗</span>
                  <span className="fm-type-copy"><strong>Access point / gate</strong><small>Mark an entrance or track access</small></span>
                  <span className="fm-type-check" aria-hidden="true">{featureType === 'access_point' ? '✓' : ''}</span>
                </button>
                <button type="button" className={`fm-type-option ${featureType === 'other' ? 'is-selected' : ''}`} aria-pressed={featureType === 'other'} onClick={() => selectFeatureType('other')}>
                  <span className="fm-type-icon" aria-hidden="true">＋</span>
                  <span className="fm-type-copy"><strong>Other point</strong><small>Record another operational location</small></span>
                  <span className="fm-type-check" aria-hidden="true">{featureType === 'other' ? '✓' : ''}</span>
                </button>
              </div>
            </fieldset> : null}

            <label>
              Feature label
              <input value={label} onChange={event => setLabel(event.target.value)} maxLength={100} required disabled={!!editingFeature} placeholder="e.g. Block A or Hive 01" />
            </label>

            {featureType === 'block' ? (
              <label>
                Plantation Register block <span aria-hidden="true">*</span>
                <select
                  value={plantationId}
                  onChange={event => {
                    const selected = plantations.find(row => row._id === event.target.value);
                    setPlantationId(event.target.value);
                    setLabel(selected ? selected.blockId : '');
                    setRingText('');
                    setAreaAcres('');
                    setDraftVertices([]);
                    setDrawingEnabled(false);
                  }}
                  required
                  disabled={!!editingFeature || plantationsLoading || plantations.length === 0}
                >
                  <option value="">Select a registered block…</option>
                  {plantations.map(row => (
                    <option key={row._id} value={row._id}>
                      {row.blockId} — {row.location || 'Location not set'} ({Number(row.areaAcres || 0).toLocaleString()} registered acres)
                    </option>
                  ))}
                </select>
                <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>
                  The block code is derived from Plantation Register; it cannot be entered independently.
                </span>
                {plantations.length === 0 && !plantationsLoading ? (
                  <span style={{ display: 'block', fontSize: 12 }}>
                    No plantation blocks are available in the active organisation. Create the block in Plantation Register first.
                  </span>
                ) : null}
              </label>
            ) : null}

            <label>
              Calculated / field-recorded mapped acres (approximate; does not change registered acreage)
              <input type="number" min="0" max="100000" step="0.01" value={areaAcres} onChange={event => setAreaAcres(event.target.value)} placeholder="Draw a boundary or enter a verified measurement" />
            </label>

            {featureType === 'block' ? (
              <div className="fm-boundary-panel" style={{ display: 'grid', gap: 10 }}>
                <div className="fm-boundary-intro">
                  <strong>Boundary drawing</strong>
                  <span>Select a registered block above. Then start drawing and click around its actual perimeter on the map.</span>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    className="fm-btn fm-btn--draw"
                    type="button"
                    onClick={() => {
                      if (!plantationId) {
                        setMessage('Select a Plantation Register block before drawing its boundary.');
                        setMessageTone('error');
                        return;
                      }
                      if (!editingFeature) setDraftVertices([]);
                      setRingText('');
                      setAreaAcres('');
                      setDrawingEnabled(true);
                      setMessage('Boundary drawing is active. Click the map above to add perimeter points.');
                      setMessageTone('info');
                    }}
                    disabled={!plantationId || drawingEnabled || saving}
                  >
                    {editingFeature ? 'ADD POINTS ON MAP' : 'DRAW BOUNDARY ON MAP'}
                  </button>
                  {ringText.trim() ? <span style={{ fontSize: 13, opacity: 0.75 }}>Boundary captured — review vertices below.</span> : null}
                </div>
                <label>
                  Boundary vertices (latitude,longitude)
                <textarea
                  rows={6}
                  value={ringText}
                  onChange={event => setRingText(event.target.value)}
                  placeholder={'Enter one real boundary vertex per line, for example: latitude,longitude'}
                  required
                />
                <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>
                  Enter one vertex per line. The first point will be repeated automatically to close the polygon.
                </span>
                </label>
                {editingFeature ? (
                  <div style={{ display: 'grid', gap: 8, padding: 12, border: '1px solid #93c5fd', borderRadius: 10, background: '#eff6ff' }}>
                    <strong>Adjust existing vertices</strong>
                    <span style={{ fontSize: 12 }}>Drag numbered markers on the map to move them. Remove individual points here. Add points by activating Add points on map.</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {draftVertices.map((point, index) => (
                        <button key={`vertex-${index}`} type="button" className="fm-btn fm-btn--quiet fm-btn--small" onClick={() => removeBoundaryVertex(index)} disabled={draftVertices.length <= 3}>
                          Remove point {index + 1}
                        </button>
                      ))}
                    </div>
                    <label>
                      Change reason (required for audit history)
                      <input value={editReason} onChange={event => setEditReason(event.target.value)} maxLength={500} required placeholder="e.g. Corrected western edge after field verification" />
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input type="checkbox" checked={completeBoundary} onChange={event => setCompleteBoundary(event.target.checked)} />
                      I confirm this polygon represents the complete intended plantation boundary.
                    </label>
                    <span style={{ fontSize: 12 }}>Revision {editingFeature.revision || 1} will be preserved before this change is saved.</span>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <button className="fm-btn fm-btn--secondary" type="button" onClick={useGps} disabled={gpsBusy}>
                    {gpsBusy ? 'Reading GPS…' : 'Capture device GPS'}
                  </button>
                  <span style={{ fontSize: 13, opacity: 0.75 }}>
                    Coordinate source: {source === 'gps' ? 'Device GPS' : 'Manual / map selection'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))', gap: 12 }}>
                  <label>
                    Latitude
                    <input value={latitude} onChange={event => { setLatitude(event.target.value); setSource('manual'); }} inputMode="decimal" />
                  </label>
                  <label>
                    Longitude
                    <input value={longitude} onChange={event => { setLongitude(event.target.value); setSource('manual'); }} inputMode="decimal" />
                  </label>
                </div>
              </>
            )}

            <label>
              Notes (optional)
              <textarea rows={3} value={notes} onChange={event => setNotes(event.target.value)} maxLength={500} />
            </label>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button className="fm-btn fm-btn--primary" type="submit" disabled={saving || gpsBusy}>
                {saving ? 'Saving feature…' : 'Save map feature'}
              </button>
              <button className="fm-btn fm-btn--secondary" type="button" onClick={() => { resetForm(); setMessage('Form cleared.'); setMessageTone('info'); }} disabled={saving}>
                Clear form
              </button>
              <button className="fm-btn fm-btn--danger" type="button" onClick={() => { setDrawingEnabled(false); setDraftVertices([]); setFormOpen(false); setEditingFeature(null); }} disabled={saving}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      ) : (
        <section className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ margin: 0 }}>Feature entry</h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, opacity: 0.7 }}>The data-entry form is closed. Open it when you are ready to add a feature.</p>
          </div>
          <button className="fm-btn fm-btn--primary" type="button" onClick={openCreateForm}>+ Add feature</button>
        </section>
      )}

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>Feature register</h2>
            <p style={{ margin: 0, fontSize: 13, opacity: 0.7 }}>
              {filteredFeatures.length.toLocaleString()} of {features.length.toLocaleString()} active features
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Search label or block…"
              aria-label="Search map features"
            />
            <select value={typeFilter} onChange={event => setTypeFilter(event.target.value as 'all' | FeatureType)} aria-label="Filter by feature type">
              <option value="all">All feature types</option>
              <option value="block">Blocks</option>
              <option value="hive">Hives / apiaries</option>
              <option value="inspection_point">Inspection points</option>
              <option value="access_point">Access points</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>

        {loading && features.length === 0 ? (
          <p>Loading feature register…</p>
        ) : filteredFeatures.length === 0 ? (
          <p>{features.length === 0 ? 'No active map features recorded yet. Add a hive point or farm block boundary to begin.' : 'No features match the current search and filter.'}</p>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Feature</th>
                  <th>Type</th>
                  <th>Plantation link</th>
                  <th>Coverage</th>
                  <th>Mapped acres</th>
                  <th>Source</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredFeatures.map((feature, index) => (
                  <tr key={feature._id || `${feature.label}-${index}`}>
                    <td>
                      <strong>{feature.label}</strong>
                      {feature.notes ? <span style={{ display: 'block', fontSize: 12, opacity: 0.7 }}>{feature.notes}</span> : null}
                    </td>
                    <td>{featureTypeLabel(feature.featureType)}</td>
                    <td>{(typeof feature.plantationId === 'object' ? feature.plantationId.blockId : feature.blockCode) || 'Unlinked legacy feature'}</td>
                    <td>{feature.featureType === 'block' ? (feature.coverageStatus === 'complete' ? 'Fully mapped' : 'Partially mapped') : '—'}</td>
                    <td>{typeof feature.areaAcres === 'number' ? feature.areaAcres.toLocaleString() : '—'}</td>
                    <td>{feature.source || '—'}</td>
                    <td>
                      {feature.featureType === 'block' ? (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button className="fm-btn fm-btn--secondary fm-btn--small" type="button" onClick={() => openEditBoundary(feature)}>Edit boundary</button>
                          <button className="fm-btn fm-btn--quiet fm-btn--small" type="button" onClick={() => setHistoryFeature(feature)}>History ({feature.boundaryHistory?.length || 0})</button>
                        </div>
                      ) : null}
                      <button
                        className="fm-btn fm-btn--danger fm-btn--small"
                        type="button"
                        onClick={() => void archive(feature._id)}
                        disabled={!feature._id || archivingId !== null}
                      >
                        {archivingId === feature._id ? 'Archiving…' : 'Archive'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {historyFeature ? (
        <section className="card" aria-labelledby="boundary-history-title" style={{ display: 'grid', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
            <div>
              <h2 id="boundary-history-title" style={{ margin: 0 }}>Boundary version history - {historyFeature.blockCode || historyFeature.label}</h2>
              <p style={{ margin: '4px 0 0', fontSize: 13 }}>Current revision: {historyFeature.revision || 1}. Earlier geometries are retained for recovery.</p>
            </div>
            <button type="button" className="fm-btn fm-btn--secondary" onClick={() => setHistoryFeature(null)}>Close history</button>
          </div>
          {historyFeature.boundaryHistory?.length ? (
            <ol style={{ display: 'grid', gap: 10, paddingLeft: 22 }}>
              {[...historyFeature.boundaryHistory].sort((a, b) => b.revision - a.revision).map((revision: BoundaryRevision) => (
                <li key={revision.revision} style={{ padding: 10, border: '1px solid #cbd5e1', borderRadius: 8 }}>
                  <strong>Revision {revision.revision}</strong>
                  <div style={{ fontSize: 13 }}>Area: {typeof revision.areaAcres === 'number' ? `${revision.areaAcres.toFixed(2)} acres` : 'Not recorded'} · {new Date(revision.changedAt).toLocaleString()}</div>
                  <div style={{ fontSize: 13 }}>Changed by: {revision.changedBy} · {revision.reason}</div>
                  <button type="button" className="fm-btn fm-btn--secondary fm-btn--small" onClick={() => void restoreBoundary(historyFeature, revision.revision)} disabled={restoringRevision !== null}>
                    {restoringRevision === revision.revision ? 'Restoring…' : 'Restore this revision'}
                  </button>
                </li>
              ))}
            </ol>
          ) : <p>No previous boundary revisions are recorded yet.</p>}
        </section>
      ) : null}

      <footer style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', fontSize: 12, opacity: 0.65 }}>
        <span>FORESTOS · FARM MAPPING</span>
        <span>Geospatial records are subject to field verification.</span>
      </footer>

      <style jsx global>{`
        .farm-map-page .fm-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 42px;
          padding: 10px 16px;
          border: 2px solid transparent;
          border-radius: 9px;
          font: inherit;
          font-size: 14px;
          font-weight: 750;
          letter-spacing: 0.01em;
          line-height: 1.2;
          cursor: pointer;
          box-shadow: 0 2px 4px rgba(15, 23, 42, 0.14);
          transition: transform 120ms ease, box-shadow 120ms ease, background 120ms ease;
        }
        .farm-map-page .fm-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          box-shadow: 0 4px 10px rgba(15, 23, 42, 0.2);
        }
        .farm-map-page .fm-btn:focus-visible {
          outline: 3px solid #f59e0b;
          outline-offset: 3px;
        }
        .farm-map-page .fm-btn:disabled {
          cursor: not-allowed;
          opacity: 0.48;
          box-shadow: none;
        }
        .farm-map-page .fm-btn--primary {
          color: #fff;
          background: #14532d;
          border-color: #14532d;
        }
        .farm-map-page .fm-btn--secondary {
          color: #172554;
          background: #fff;
          border-color: #64748b;
        }
        .farm-map-page .fm-btn--success {
          color: #fff;
          background: #166534;
          border-color: #14532d;
        }
        .farm-map-page .fm-btn--danger {
          color: #991b1b;
          background: #fff;
          border-color: #b91c1c;
        }
        .farm-map-page .fm-btn--quiet {
          color: #334155;
          background: #f1f5f9;
          border-color: #94a3b8;
        }
        .farm-map-page .fm-btn--draw {
          min-height: 50px;
          padding: 13px 20px;
          color: #fff;
          background: #1d4ed8;
          border: 3px solid #1e3a8a;
          border-radius: 11px;
          font-size: 15px;
          font-weight: 850;
          letter-spacing: 0.035em;
          box-shadow: 0 4px 0 #1e3a8a, 0 7px 14px rgba(30, 58, 138, 0.22);
        }
        .farm-map-page .fm-btn--draw:hover:not(:disabled) {
          background: #1e40af;
          transform: translateY(-2px);
        }
        .farm-map-page .fm-btn--small {
          min-height: 34px;
          padding: 6px 11px;
          font-size: 12px;
        }
        .farm-map-page .fm-boundary-panel {
          padding: 14px;
          border: 1px solid #93c5fd;
          border-radius: 12px;
          background: linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%);
        }
        .farm-map-page .fm-boundary-intro {
          display: grid;
          gap: 4px;
          color: #1e3a8a;
          font-size: 13px;
        }
        .farm-map-page .fm-boundary-intro strong {
          font-size: 15px;
          font-weight: 850;
        }
        .farm-map-page .fm-type-fieldset {
          min-width: 0;
          margin: 0;
          padding: 14px;
          border: 1px solid #cbd5e1;
          border-radius: 12px;
          background: #f8fafc;
        }
        .farm-map-page .fm-type-fieldset legend {
          padding: 0 6px;
          color: #0f172a;
          font-size: 14px;
          font-weight: 800;
        }
        .farm-map-page .fm-type-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
          gap: 10px;
        }
        .farm-map-page .fm-type-option {
          display: grid;
          grid-template-columns: 38px minmax(0, 1fr) 20px;
          align-items: center;
          gap: 10px;
          min-height: 76px;
          padding: 12px;
          text-align: left;
          color: #1e293b;
          background: #fff;
          border: 2px solid #cbd5e1;
          border-radius: 10px;
          cursor: pointer;
          transition: border-color 120ms ease, background 120ms ease, box-shadow 120ms ease;
        }
        .farm-map-page .fm-type-option:hover {
          border-color: #64748b;
          background: #f8fafc;
        }
        .farm-map-page .fm-type-option:focus-visible {
          outline: 3px solid #f59e0b;
          outline-offset: 2px;
        }
        .farm-map-page .fm-type-option.is-selected {
          border-color: #1d4ed8;
          background: #eff6ff;
          box-shadow: inset 0 0 0 1px #1d4ed8, 0 2px 6px rgba(30, 64, 175, 0.1);
        }
        .farm-map-page .fm-type-icon {
          display: grid;
          place-items: center;
          width: 38px;
          height: 38px;
          border-radius: 9px;
          color: #1e40af;
          background: #dbeafe;
          font-size: 22px;
          font-weight: 800;
        }
        .farm-map-page .fm-type-copy {
          display: grid;
          gap: 4px;
          min-width: 0;
        }
        .farm-map-page .fm-type-copy strong {
          color: #0f172a;
          font-size: 13px;
          line-height: 1.25;
        }
        .farm-map-page .fm-type-copy small {
          color: #475569;
          font-size: 11px;
          line-height: 1.35;
        }
        .farm-map-page .fm-type-check {
          display: grid;
          place-items: center;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          color: #fff;
          background: #1d4ed8;
          font-size: 12px;
          font-weight: 900;
        }
        .farm-map-page .fm-form-hint {
          margin: 8px 0 0;
          padding: 10px 12px;
          border-left: 4px solid #2563eb;
          border-radius: 6px;
          background: #eff6ff;
          color: #1e3a8a;
          font-size: 13px;
        }
        .farm-map-page select,
        .farm-map-page input,
        .farm-map-page textarea {
          border: 1px solid #64748b;
          border-radius: 7px;
        }
        .farm-map-page select:focus,
        .farm-map-page input:focus,
        .farm-map-page textarea:focus {
          outline: 3px solid rgba(37, 99, 235, 0.25);
          border-color: #1d4ed8;
        }
        @media (max-width: 640px) {
          .farm-map-page .fm-btn { min-height: 46px; }
          .farm-map-page .fm-btn--draw { width: 100%; }
          .farm-map-page .fm-type-grid { grid-template-columns: 1fr; }
        }
      `}</style>
    </main>
  );
}
